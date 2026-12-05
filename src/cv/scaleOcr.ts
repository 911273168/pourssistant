import { PolarityMode, ScaleOcrResult } from '../types/coffee';

export interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

interface BlobBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  pixelCount: number;
}

interface SegmentPattern {
  digit: string;
  mask: [number, number, number, number, number, number, number];
}

const SEGMENT_PATTERNS: SegmentPattern[] = [
  { digit: '0', mask: [1, 1, 1, 1, 1, 1, 0] },
  { digit: '1', mask: [0, 1, 1, 0, 0, 0, 0] },
  { digit: '2', mask: [1, 1, 0, 1, 1, 0, 1] },
  { digit: '3', mask: [1, 1, 1, 1, 0, 0, 1] },
  { digit: '4', mask: [0, 1, 1, 0, 0, 1, 1] },
  { digit: '5', mask: [1, 0, 1, 1, 0, 1, 1] },
  { digit: '6', mask: [1, 0, 1, 1, 1, 1, 1] },
  { digit: '6', mask: [0, 0, 1, 1, 1, 1, 1] },
  { digit: '7', mask: [1, 1, 1, 0, 0, 0, 0] },
  { digit: '7', mask: [1, 1, 1, 0, 0, 1, 0] },
  { digit: '8', mask: [1, 1, 1, 1, 1, 1, 1] },
  { digit: '9', mask: [1, 1, 1, 1, 0, 1, 1] },
  { digit: '9', mask: [1, 1, 1, 0, 0, 1, 1] },
];

// Normalized [x0, y0, x1, y1] zones for segments a, b, c, d, e, f, g.
const SEGMENT_ZONES: Array<[number, number, number, number]> = [
  [0.2, 0.0, 0.8, 0.2],   // a: top
  [0.68, 0.1, 1.0, 0.47], // b: top-right
  [0.68, 0.53, 1.0, 0.9], // c: bottom-right
  [0.2, 0.8, 0.8, 1.0],   // d: bottom
  [0.0, 0.53, 0.32, 0.9], // e: bottom-left
  [0.0, 0.1, 0.32, 0.47], // f: top-left
  [0.2, 0.41, 0.8, 0.59], // g: middle
];

function computeOtsuThreshold(gray: Uint8Array): { threshold: number; contrast: number } {
  const hist = new Uint32Array(256);
  let minVal = 255;
  let maxVal = 0;
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i];
    hist[v]++;
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  const total = gray.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let maxBetween = -1;
  let thresholdSum = 0;
  let thresholdCount = 0;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;

    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxBetween + 1e-6) {
      maxBetween = between;
      thresholdSum = t;
      thresholdCount = 1;
    } else if (Math.abs(between - maxBetween) <= 1e-6) {
      thresholdSum += t;
      thresholdCount++;
    }
  }

  const threshold =
    thresholdCount > 0
      ? Math.round(thresholdSum / thresholdCount)
      : Math.round((minVal + maxVal) / 2);

  return { threshold, contrast: maxVal - minVal };
}

function detectPolarity(
  gray: Uint8Array,
  width: number,
  height: number,
  threshold: number,
  mode: PolarityMode
): 'light-on-dark' | 'dark-on-light' {
  if (mode !== 'auto') return mode;

  let borderSum = 0;
  let borderCount = 0;
  const lastRowOffset = (height - 1) * width;
  for (let x = 0; x < width; x++) {
    borderSum += gray[x] + gray[lastRowOffset + x];
    borderCount += 2;
  }
  for (let y = 1; y < height - 1; y++) {
    const rowOffset = y * width;
    borderSum += gray[rowOffset] + gray[rowOffset + width - 1];
    borderCount += 2;
  }
  const borderMean = borderCount > 0 ? borderSum / borderCount : 128;
  return borderMean < threshold ? 'light-on-dark' : 'dark-on-light';
}

function findColumnBlobs(
  binary: Uint8Array,
  width: number,
  height: number
): BlobBox[] {
  const colCounts = new Uint16Array(width);
  for (let x = 0; x < width; x++) {
    let c = 0;
    for (let y = 0; y < height; y++) {
      if (binary[y * width + x]) c++;
    }
    colCounts[x] = c;
  }

  const minColInk = Math.max(1, Math.floor(height * 0.03));
  const rawSegments: Array<{ x0: number; x1: number }> = [];
  let inBlob = false;
  let startX = 0;

  for (let x = 0; x < width; x++) {
    if (colCounts[x] >= minColInk && !inBlob) {
      inBlob = true;
      startX = x;
    } else if (colCounts[x] < minColInk && inBlob) {
      inBlob = false;
      rawSegments.push({ x0: startX, x1: x - 1 });
    }
  }
  if (inBlob) {
    rawSegments.push({ x0: startX, x1: width - 1 });
  }

  const boxes: BlobBox[] = [];
  for (const seg of rawSegments) {
    let y0 = height;
    let y1 = -1;
    let pixelCount = 0;
    for (let y = 0; y < height; y++) {
      for (let x = seg.x0; x <= seg.x1; x++) {
        if (binary[y * width + x]) {
          pixelCount++;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (y1 >= y0 && pixelCount >= 3) {
      boxes.push({ x0: seg.x0, y0, x1: seg.x1, y1, pixelCount });
    }
  }
  return boxes;
}

function sampleSegmentVector(
  binary: Uint8Array,
  width: number,
  box: BlobBox,
  skewFactor: number
): number[] {
  const bw = Math.max(1, box.x1 - box.x0 + 1);
  const bh = Math.max(1, box.y1 - box.y0 + 1);

  return SEGMENT_ZONES.map(([nx0, ny0, nx1, ny1]) => {
    const sy0 = Math.floor(box.y0 + ny0 * bh);
    const sy1 = Math.min(box.y1, Math.ceil(box.y0 + ny1 * bh));
    let filled = 0;
    let total = 0;

    for (let y = sy0; y <= sy1; y++) {
      const ny = (y - box.y0) / bh;
      const skewShift = (ny - 0.5) * skewFactor * bw;
      const sx0 = Math.max(box.x0, Math.floor(box.x0 + nx0 * bw + skewShift));
      const sx1 = Math.min(box.x1, Math.ceil(box.x0 + nx1 * bw + skewShift));
      for (let x = sx0; x <= sx1; x++) {
        total++;
        if (binary[y * width + x]) filled++;
      }
    }
    return total > 0 ? filled / total : 0;
  });
}

function classifyDigitBox(
  binary: Uint8Array,
  width: number,
  box: BlobBox
): { char: string; confidence: number } {
  const bw = box.x1 - box.x0 + 1;
  const bh = box.y1 - box.y0 + 1;
  const aspect = bw / Math.max(1, bh);

  // Narrow tall vertical stroke is almost always '1' on 7-segment scales.
  if (aspect < 0.36 && bh >= 8) {
    const fill = box.pixelCount / (bw * bh);
    return { char: '1', confidence: Math.min(0.95, 0.65 + fill * 0.3) };
  }

  let bestDigit = '?';
  let bestScore = -Infinity;

  for (const skew of [0, 0.14]) {
    const segs = sampleSegmentVector(binary, width, box, skew);
    const maxSeg = Math.max(...segs, 0.01);
    const normSegs = segs.map((v) => Math.min(1, v / Math.max(0.35, maxSeg * 0.72)));

    for (const pattern of SEGMENT_PATTERNS) {
      let score = 0;
      for (let i = 0; i < 7; i++) {
        const expected = pattern.mask[i];
        const actual = normSegs[i];
        if (expected === 1) {
          score += actual >= 0.42 ? 1 : actual - 0.65;
        } else {
          score += actual <= 0.32 ? 1 : 0.4 - actual * 1.4;
        }
      }
      // Penalize wide box matching '1'
      if (pattern.digit === '1' && aspect > 0.5) {
        score -= 2.2;
      }
      if (score > bestScore) {
        bestScore = score;
        bestDigit = pattern.digit;
      }
    }
  }

  const confidence = Math.max(0, Math.min(1, bestScore / 7));
  return { char: bestDigit, confidence };
}

export interface OcrOutput {
  result: ScaleOcrResult;
  binaryRgba?: Uint8ClampedArray;
}

/**
 * Recognizes digital scale weight readings from an RGBA ROI pixel buffer.
 * Supports 7-segment LCD (dark-on-light) and LED (light-on-dark) displays.
 */
export function recognizeScaleDigits(
  buffer: PixelBuffer,
  polarityMode: PolarityMode = 'auto',
  includePreview = false
): OcrOutput {
  const { width, height, data } = buffer;
  if (width < 8 || height < 8) {
    return {
      result: {
        weightG: null,
        rawText: '',
        confidence: 0,
        detectedPolarity: 'light-on-dark',
        digitCount: 0,
      },
    };
  }

  const pixelTotal = width * height;
  const gray = new Uint8Array(pixelTotal);
  for (let i = 0, p = 0; i < pixelTotal; i++, p += 4) {
    gray[i] = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8;
  }

  const { threshold, contrast } = computeOtsuThreshold(gray);
  const detectedPolarity = detectPolarity(gray, width, height, threshold, polarityMode);

  if (contrast < 24) {
    return {
      result: {
        weightG: null,
        rawText: '',
        confidence: 0,
        detectedPolarity,
        digitCount: 0,
      },
    };
  }

  const binary = new Uint8Array(width * height);
  const isLight = detectedPolarity === 'light-on-dark';
  for (let i = 0; i < gray.length; i++) {
    binary[i] = isLight ? (gray[i] > threshold ? 1 : 0) : gray[i] < threshold ? 1 : 0;
  }

  let binaryRgba: Uint8ClampedArray | undefined;
  if (includePreview) {
    binaryRgba = new Uint8ClampedArray(pixelTotal * 4);
    for (let i = 0, p = 0; i < pixelTotal; i++, p += 4) {
      const on = binary[i] === 1;
      binaryRgba[p] = on ? 251 : 18;
      binaryRgba[p + 1] = on ? 191 : 20;
      binaryRgba[p + 2] = on ? 88 : 26;
      binaryRgba[p + 3] = 255;
    }
  }

  const boxes = findColumnBlobs(binary, width, height);
  if (boxes.length === 0) {
    return {
      result: {
        weightG: null,
        rawText: '',
        confidence: 0,
        detectedPolarity,
        digitCount: 0,
      },
      binaryRgba,
    };
  }

  let mainDigitHeight = 0;
  for (const b of boxes) {
    const h = b.y1 - b.y0 + 1;
    if (h > mainDigitHeight) mainDigitHeight = h;
  }
  if (mainDigitHeight < 8) {
    return {
      result: {
        weightG: null,
        rawText: '',
        confidence: 0,
        detectedPolarity,
        digitCount: 0,
      },
      binaryRgba,
    };
  }

  let baselineBottom = 0;
  for (const b of boxes) {
    if (b.y1 - b.y0 + 1 >= mainDigitHeight * 0.6 && b.y1 > baselineBottom) {
      baselineBottom = b.y1;
    }
  }

  const tokens: string[] = [];
  const confidences: number[] = [];
  let hasDigit = false;

  for (let idx = 0; idx < boxes.length; idx++) {
    const box = boxes[idx];
    const bw = box.x1 - box.x0 + 1;
    const bh = box.y1 - box.y0 + 1;

    // Decimal point: small blob near baseline after at least one digit.
    if (
      bh <= mainDigitHeight * 0.34 &&
      bw <= mainDigitHeight * 0.34 &&
      box.y0 >= baselineBottom - mainDigitHeight * 0.36
    ) {
      if (hasDigit && !tokens.includes('.')) {
        tokens.push('.');
      }
      continue;
    }

    // Minus sign at the beginning.
    if (
      tokens.length === 0 &&
      bh <= mainDigitHeight * 0.28 &&
      bw >= bh * 1.4 &&
      box.y0 > mainDigitHeight * 0.25 &&
      box.y1 < baselineBottom - mainDigitHeight * 0.25
    ) {
      tokens.push('-');
      continue;
    }

    // Ignore stray specks.
    if (bh < mainDigitHeight * 0.5) {
      continue;
    }

    const { char, confidence } = classifyDigitBox(binary, width, box);
    if (confidence >= 0.42 && char !== '?') {
      tokens.push(char);
      confidences.push(confidence);
      hasDigit = true;
    } else if (idx === boxes.length - 1 && hasDigit) {
      // Ignore trailing unit glyph like 'g' if inside ROI.
      continue;
    }
  }

  const rawText = tokens.join('');
  const parsed = Number.parseFloat(rawText);
  const digitCount = tokens.filter((t) => /\d/.test(t)).length;
  const avgConfidence =
    confidences.length > 0
      ? confidences.reduce((sum, c) => sum + c, 0) / confidences.length
      : 0;

  if (!Number.isFinite(parsed) || digitCount === 0) {
    return {
      result: {
        weightG: null,
        rawText,
        confidence: 0,
        detectedPolarity,
        digitCount,
      },
      binaryRgba,
    };
  }

  return {
    result: {
      weightG: Math.round(parsed * 10) / 10,
      rawText,
      confidence: avgConfidence,
      detectedPolarity,
      digitCount,
    },
    binaryRgba,
  };
}
