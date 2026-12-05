import { PaceDirective } from '../types/coffee';

class AudioGuidanceEngine {
  private audioCtx: AudioContext | null = null;
  private lastVoiceMs = 0;
  private lastDirective: PaceDirective | null = null;

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        this.audioCtx = new Ctx();
      }
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  playPhaseChime(isSwitchChange = false): void {
    const ctx = this.ensureAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = isSwitchChange ? [523.25, 659.25, 783.99] : [587.33, 880];

    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.09);

      gain.gain.setValueAtTime(0.001, now + i * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.14, now + i * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.24);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.26);
    });
  }

  speak(text: string, urgent = false): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const now = Date.now();
    if (!urgent && now - this.lastVoiceMs < 3200) return;

    if (urgent) {
      window.speechSynthesis.cancel();
    }

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.08;
    utterance.pitch = 1.0;
    utterance.volume = 0.9;
    this.lastVoiceMs = now;
    window.speechSynthesis.speak(utterance);
  }

  announceDirective(directive: PaceDirective, voiceEnabled: boolean): void {
    if (!voiceEnabled) return;
    if (directive === this.lastDirective && Date.now() - this.lastVoiceMs < 4200) {
      return;
    }

    let phrase: string | null = null;
    if (directive === 'pour_faster') phrase = 'Pour faster';
    else if (directive === 'pour_slower') phrase = 'Pour slower';
    else if (directive === 'target_reached') phrase = 'Target reached, pause';
    else if (directive === 'stop_pouring') phrase = 'Stop pouring';

    if (phrase) {
      this.lastDirective = directive;
      this.speak(phrase, directive === 'target_reached' || directive === 'stop_pouring');
    }
  }

  reset(): void {
    this.lastDirective = null;
    this.lastVoiceMs = 0;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }
}

export const audioGuidance = new AudioGuidanceEngine();
