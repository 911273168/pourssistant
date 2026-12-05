import React, { useEffect, useRef, useState } from 'react';
import { Camera, Film, Sliders, Sparkles, VideoOff } from 'lucide-react';
import { recognizeScaleDigits } from '../cv/scaleOcr';
import { PolarityMode, RoiBox, ScaleOcrResult } from '../types/coffee';

export type InputSourceMode = 'simulator' | 'webcam' | 'video';

interface ScaleCameraPanelProps {
  onOcrReading: (result: ScaleOcrResult, timestampMs: number) => void;
  targetPourRateHint: number;
  isBrewRunning: boolean;
  simResetSignal: number;
  onManualTare: (resetPhysicalZero?: boolean) => void;
}

const SEVEN_SEG_MAP: Record<string, [number, number, number, number, number, number, number]> = {
  '0': [1, 1, 1, 1, 1, 1, 0],
  '1': [0, 1, 1, 0, 0, 0, 0],
  '2': [1, 1, 0, 1, 1, 0, 1],
  '3': [1, 1, 1, 1, 0, 0, 1],
  '4': [0, 1, 1, 0, 0, 1, 1],
  '5': [1, 0, 1, 1, 0, 1, 1],
  '6': [1, 0, 1, 1, 1, 1, 1],
  '7': [1, 1, 1, 0, 0, 0, 0],
  '8': [1, 1, 1, 1, 1, 1, 1],
  '9': [1, 1, 1, 1, 0, 1, 1],
  '-': [0, 0, 0, 0, 0, 0, 1],
};

function drawSevenSegDigit(
  ctx: CanvasRenderingContext2D,
  char: string,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
): void {
  const mask = SEVEN_SEG_MAP[char];
  if (!mask) return;
  const t = Math.max(4, Math.round(w * 0.16));
  const halfH = h / 2;
  ctx.fillStyle = color;

  // a
  if (mask[0]) ctx.fillRect(x + t, y, w - 2 * t, t);
  // b
  if (mask[1]) ctx.fillRect(x + w - t, y + t * 0.6, t, halfH - t * 0.9);
  // c
  if (mask[2]) ctx.fillRect(x + w - t, y + halfH + t * 0.3, t, halfH - t * 0.9);
  // d
  if (mask[3]) ctx.fillRect(x + t, y + h - t, w - 2 * t, t);
  // e
  if (mask[4]) ctx.fillRect(x, y + halfH + t * 0.3, t, halfH - t * 0.9);
  // f
  if (mask[5]) ctx.fillRect(x, y + t * 0.6, t, halfH - t * 0.9);
  // g
  if (mask[6]) ctx.fillRect(x + t, y + halfH - t / 2, w - 2 * t, t);
}

function renderMockScaleCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  weightG: number,
  style: 'led' | 'lcd'
): void {
  const isLed = style === 'led';
  ctx.fillStyle = isLed ? '#0b0e14' : '#cbd5c0';
  ctx.fillRect(0, 0, width, height);

  // Subtle scale bezel & drip tray accent
  ctx.strokeStyle = isLed ? '#263042' : '#94a391';
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 18, width - 36, height - 36);

  ctx.fillStyle = isLed ? '#141a24' : '#bcc8b0';
  ctx.fillRect(70, 82, width - 140, 150);

  ctx.fillStyle = isLed ? '#64748b' : '#475569';
  ctx.font = '600 13px Inter, system-ui, sans-serif';
  ctx.fillText(
    isLed ? 'MOCK COFFEE SCALE · LED' : 'MOCK COFFEE SCALE · LCD',
    84,
    104
  );

  const formatted = weightG.toFixed(1);
  const digitW = 40;
  const digitH = 74;
  const gap = 12;
  const chars = formatted.split('');
  const totalWidth = chars.reduce(
    (sum, c) => sum + (c === '.' ? 14 : digitW + gap),
    0
  );

  let cursorX = (width - totalWidth) / 2 - 12;
  const digitY = 128;
  const fgColor = isLed ? '#f8fafc' : '#111827';

  for (const ch of chars) {
    if (ch === '.') {
      ctx.fillStyle = fgColor;
      ctx.fillRect(cursorX - 4, digitY + digitH - 9, 8, 9);
      cursorX += 14;
    } else {
      drawSevenSegDigit(ctx, ch, cursorX, digitY, digitW, digitH, fgColor);
      cursorX += digitW + gap;
    }
  }

  ctx.fillStyle = isLed ? '#94a3b8' : '#334155';
  ctx.font = '700 22px Inter, system-ui, sans-serif';
  ctx.fillText('g', cursorX + 4, digitY + digitH - 4);
}

export const ScaleCameraPanel: React.FC<ScaleCameraPanelProps> = React.memo(({
  onOcrReading,
  targetPourRateHint,
  isBrewRunning,
  simResetSignal,
  onManualTare,
}) => {
  const [sourceMode, setSourceMode] = useState<InputSourceMode>('simulator');
  const [polarityMode, setPolarityMode] = useState<PolarityMode>('auto');
  const [roi, setRoi] = useState<RoiBox>({
    x: 0.22,
    y: 0.4,
    width: 0.52,
    height: 0.34,
  });

  // Simulator controls
  const [simStyle, setSimStyle] = useState<'led' | 'lcd'>('led');
  const [simWeightG, setSimWeightG] = useState<number>(0);
  const [simPouring, setSimPouring] = useState<boolean>(false);
  const [simPourRate, setSimPourRate] = useState<number>(4.5);
  const [simJitterEnabled, setSimJitterEnabled] = useState<boolean>(true);
  const [pendingSpikeG, setPendingSpikeG] = useState<number>(0);

  // Camera & Video state
  const [webcamError, setWebcamError] = useState<string>('');
  const [videoUrl, setVideoUrl] = useState<string>('');
  const [lastOcr, setLastOcr] = useState<ScaleOcrResult | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const simCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Drag / Resize ROI state
  const dragRef = useRef<{
    mode: 'move' | 'resize';
    startX: number;
    startY: number;
    origRoi: RoiBox;
  } | null>(null);

  useEffect(() => {
    setSimWeightG(0);
    setSimPouring(false);
  }, [simResetSignal]);

  // Revoke uploaded video Blob URL on change or unmount
  useEffect(() => {
    return () => {
      if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
      }
    };
  }, [videoUrl]);

  // Manage webcam lifecycle
  useEffect(() => {
    const stopStream = () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };

    if (sourceMode !== 'webcam') {
      stopStream();
      setWebcamError('');
      return;
    }

    let cancelled = false;
    setWebcamError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setWebcamError('Camera API unavailable in this browser context.');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setWebcamError(
            err instanceof Error
              ? err.message
              : 'Unable to access webcam. Check browser permissions.'
          );
        }
      });

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [sourceMode]);

  // Simulator physics tick (20Hz)
  useEffect(() => {
    if (sourceMode !== 'simulator') return;
    const id = window.setInterval(() => {
      setSimWeightG((prev) => {
        if (!simPouring) return prev;
        return Number((prev + simPourRate * 0.05).toFixed(2));
      });
    }, 50);
    return () => window.clearInterval(id);
  }, [sourceMode, simPouring, simPourRate]);

  // Real-time OCR sampling loop (~8Hz)
  const simWeightRef = useRef(simWeightG);
  simWeightRef.current = simWeightG;
  const simJitterRef = useRef(simJitterEnabled);
  simJitterRef.current = simJitterEnabled;
  const pendingSpikeRef = useRef(pendingSpikeG);
  pendingSpikeRef.current = pendingSpikeG;

  useEffect(() => {
    const interval = window.setInterval(() => {
      let srcEl: HTMLCanvasElement | HTMLVideoElement | null = null;
      let srcW = 0;
      let srcH = 0;

      if (sourceMode === 'simulator') {
        const canvas = simCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        let displayWeight = simWeightRef.current;
        if (simJitterRef.current) {
          displayWeight += (Math.random() - 0.5) * 0.35;
        }
        if (pendingSpikeRef.current !== 0) {
          displayWeight += pendingSpikeRef.current;
          setPendingSpikeG(0);
        }
        displayWeight = Math.max(-9.9, displayWeight);

        renderMockScaleCanvas(ctx, canvas.width, canvas.height, displayWeight, simStyle);
        srcEl = canvas;
        srcW = canvas.width;
        srcH = canvas.height;
      } else {
        const video = videoRef.current;
        if (!video || video.readyState < 2 || video.videoWidth === 0) return;
        srcEl = video;
        srcW = video.videoWidth;
        srcH = video.videoHeight;
      }

      if (!srcEl || srcW === 0 || srcH === 0) return;

      const sx = Math.max(0, Math.floor(roi.x * srcW));
      const sy = Math.max(0, Math.floor(roi.y * srcH));
      const sw = Math.max(16, Math.min(srcW - sx, Math.floor(roi.width * srcW)));
      const sh = Math.max(16, Math.min(srcH - sy, Math.floor(roi.height * srcH)));

      if (!cropCanvasRef.current) {
        cropCanvasRef.current = document.createElement('canvas');
      }
      const cropCanvas = cropCanvasRef.current;
      // Scale crop to an optimal OCR height (~96px) for consistent segment sampling.
      const scaleOut = Math.min(2, Math.max(0.5, 96 / sh));
      const outW = Math.max(24, Math.round(sw * scaleOut));
      const outH = Math.max(24, Math.round(sh * scaleOut));
      if (cropCanvas.width !== outW) cropCanvas.width = outW;
      if (cropCanvas.height !== outH) cropCanvas.height = outH;

      const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
      if (!cropCtx) return;
      cropCtx.drawImage(srcEl, sx, sy, sw, sh, 0, 0, outW, outH);

      const imageData = cropCtx.getImageData(0, 0, outW, outH);
      const { result, binaryRgba } = recognizeScaleDigits(
        { width: outW, height: outH, data: imageData.data },
        polarityMode,
        true
      );

      if (binaryRgba && previewCanvasRef.current) {
        const prevCanvas = previewCanvasRef.current;
        if (prevCanvas.width !== outW) prevCanvas.width = outW;
        if (prevCanvas.height !== outH) prevCanvas.height = outH;
        const pCtx = prevCanvas.getContext('2d');
        if (pCtx) {
          pCtx.putImageData(
            new ImageData(
              new Uint8ClampedArray(
                binaryRgba.buffer as ArrayBuffer,
                binaryRgba.byteOffset,
                binaryRgba.byteLength
              ),
              outW,
              outH
            ),
            0,
            0
          );
        }
      }

      setLastOcr(result);
      onOcrReading(result, performance.now());
    }, 125);

    return () => window.clearInterval(interval);
  }, [sourceMode, simStyle, roi, polarityMode, onOcrReading]);

  // Pointer handlers for ROI drag/resize
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!dragRef.current || !stageRef.current) return;
      const rect = stageRef.current.getBoundingClientRect();
      const dx = (e.clientX - dragRef.current.startX) / rect.width;
      const dy = (e.clientY - dragRef.current.startY) / rect.height;
      const orig = dragRef.current.origRoi;

      if (dragRef.current.mode === 'move') {
        setRoi({
          ...orig,
          x: Math.min(1 - orig.width, Math.max(0, orig.x + dx)),
          y: Math.min(1 - orig.height, Math.max(0, orig.y + dy)),
        });
      } else {
        const w = Math.min(1 - orig.x, Math.max(0.12, orig.width + dx));
        const h = Math.min(1 - orig.y, Math.max(0.1, orig.height + dy));
        setRoi({ ...orig, width: w, height: h });
      }
    };

    const onPointerUp = () => {
      dragRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const handleVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setSourceMode('video');
  };

  return (
    <div className="panel camera-panel">
      <div className="panel-header">
        <div className="panel-title">
          <Camera size={17} />
          <span>Scale Vision & Calibration</span>
        </div>
        <div className="segmented-tabs">
          <button
            type="button"
            className={sourceMode === 'simulator' ? 'active' : ''}
            onClick={() => setSourceMode('simulator')}
          >
            <Sparkles size={14} /> Mock Scale
          </button>
          <button
            type="button"
            className={sourceMode === 'webcam' ? 'active' : ''}
            onClick={() => setSourceMode('webcam')}
          >
            <Camera size={14} /> Webcam
          </button>
          <label className={`upload-tab ${sourceMode === 'video' ? 'active' : ''}`}>
            <Film size={14} /> Video
            <input
              type="file"
              accept="video/*"
              onChange={handleVideoUpload}
              style={{ display: 'none' }}
            />
          </label>
        </div>
      </div>

      {/* Camera / Simulator Stage with Interactive ROI */}
      <div className="camera-stage" ref={stageRef}>
        {sourceMode === 'simulator' ? (
          <canvas
            ref={simCanvasRef}
            width={640}
            height={360}
            className="stage-media"
          />
        ) : (
          <video
            ref={videoRef}
            src={sourceMode === 'video' ? videoUrl : undefined}
            controls={sourceMode === 'video'}
            loop={sourceMode === 'video'}
            playsInline
            muted
            className="stage-media"
          />
        )}

        {sourceMode === 'webcam' && webcamError && (
          <div className="stage-overlay-msg">
            <VideoOff size={28} />
            <p>{webcamError}</p>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setSourceMode('simulator')}
            >
              Switch to Mock Scale
            </button>
          </div>
        )}

        {/* Draggable ROI Box */}
        <div
          className="roi-box"
          style={{
            left: `${roi.x * 100}%`,
            top: `${roi.y * 100}%`,
            width: `${roi.width * 100}%`,
            height: `${roi.height * 100}%`,
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            dragRef.current = {
              mode: 'move',
              startX: e.clientX,
              startY: e.clientY,
              origRoi: roi,
            };
          }}
        >
          <span className="roi-label">
            Drag over scale digits ·{' '}
            {lastOcr?.weightG !== null && lastOcr
              ? `${lastOcr.weightG.toFixed(1)}g (${Math.round(lastOcr.confidence * 100)}%)`
              : 'No digits'}
          </span>
          <div
            className="roi-handle"
            title="Resize capture box"
            onPointerDown={(e) => {
              e.stopPropagation();
              dragRef.current = {
                mode: 'resize',
                startX: e.clientX,
                startY: e.clientY,
                origRoi: roi,
              };
            }}
          />
        </div>
      </div>

      {/* Binary CV Preview + Polarity & Tare */}
      <div className="ocr-strip">
        <div className="ocr-preview-wrap">
          <span className="micro-label">CV Threshold View</span>
          <canvas ref={previewCanvasRef} className="ocr-preview-canvas" />
        </div>
        <div className="ocr-controls">
          <div className="control-row">
            <label className="micro-label">
              <Sliders size={12} /> Display Polarity
            </label>
            <select
              value={polarityMode}
              onChange={(e) => setPolarityMode(e.target.value as PolarityMode)}
              className="compact-select"
            >
              <option value="auto">Auto Detect</option>
              <option value="light-on-dark">LED (Light on Dark)</option>
              <option value="dark-on-light">LCD (Dark on Light)</option>
            </select>
          </div>
          <div className="ocr-meta-row">
            <span className="badge-soft">
              Raw OCR: {lastOcr?.rawText || '—'}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                if (sourceMode === 'simulator') {
                  setSimWeightG(0);
                  onManualTare(true);
                } else {
                  onManualTare(false);
                }
              }}
            >
              Tare Scale
            </button>
          </div>
        </div>
      </div>

      {/* Mock Scale Interactive Simulator Controls */}
      {sourceMode === 'simulator' && (
        <div className="sim-controls">
          <div className="sim-header">
            <span className="micro-label">Mock Scale Controls (Demo Mode)</span>
            <div className="sim-style-toggle">
              <button
                type="button"
                className={simStyle === 'led' ? 'active' : ''}
                onClick={() => setSimStyle('led')}
              >
                LED
              </button>
              <button
                type="button"
                className={simStyle === 'lcd' ? 'active' : ''}
                onClick={() => setSimStyle('lcd')}
              >
                LCD
              </button>
            </div>
          </div>

          <div className="sim-buttons">
            <button
              type="button"
              className={`btn ${simPouring ? 'btn-amber' : 'btn-primary'}`}
              onClick={() => setSimPouring((p) => !p)}
            >
              {simPouring ? 'Pause Pouring' : 'Simulate Pour'}
            </button>
            {targetPourRateHint > 0 && isBrewRunning && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setSimPourRate(Number(targetPourRateHint.toFixed(1)));
                  setSimPouring(true);
                }}
              >
                Match Target ({targetPourRateHint.toFixed(1)} g/s)
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setPendingSpikeG(80)}
              title="Inject a single-frame +80g OCR spike to test fluctuation filtering"
            >
              Inject +80g Glitch
            </button>
          </div>

          <div className="sim-sliders">
            <label>
              <span>Pour Speed: {simPourRate.toFixed(1)} g/s</span>
              <input
                type="range"
                min="0.5"
                max="12"
                step="0.5"
                value={simPourRate}
                onChange={(e) => setSimPourRate(Number(e.target.value))}
              />
            </label>
            <label className="checkbox-inline">
              <input
                type="checkbox"
                checked={simJitterEnabled}
                onChange={(e) => setSimJitterEnabled(e.target.checked)}
              />
              <span>Scale jitter (±0.2g)</span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
});
