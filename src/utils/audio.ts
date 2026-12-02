// Tactical Military & Retro Arcade ("Maquinitas") Audio Synthesizer + Banco Azteca Cha-Ching + Speech Queue Engine

export interface SpeakOptions {
  priority?: 'high' | 'normal';
  force?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
}

interface QueuedUtterance {
  text: string;
  onStart?: () => void;
  onEnd?: () => void;
}

class TacticalAudioEngine {
  private ctx: AudioContext | null = null;
  private keepAliveOsc: OscillatorNode | null = null;
  private keepAliveGain: GainNode | null = null;
  private keepAliveActive = false;
  private lastClickAt = 0;
  private speechQueue: QueuedUtterance[] = [];
  private isSpeakingNow = false;
  private lastSpokenSignature = '';
  private lastSpokenAt = 0;

  public isMuted: boolean = false;
  public voiceNarratorEnabled: boolean = true;
  public volume: number = 0.45;
  public isSpeakingCallback: ((speaking: boolean) => void) | null = null;

  public initContext(): AudioContext | null {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public unlockAudio() {
    this.initContext();
  }

  /**
   * Keeps the browser's AudioContext active at inaudible gain (0.00001) when Background Mode is enabled,
   * preventing mobile Chrome / Android PWA from suspending JS execution & voice alerts on app switch.
   */
  public startSilentKeepAlive(): boolean {
    try {
      const ctx = this.initContext();
      if (!ctx || this.keepAliveActive) return Boolean(ctx);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(20, ctx.currentTime);
      gain.gain.setValueAtTime(0.00001, ctx.currentTime);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      this.keepAliveOsc = osc;
      this.keepAliveGain = gain;
      this.keepAliveActive = true;
      return true;
    } catch {
      return false;
    }
  }

  public stopSilentKeepAlive() {
    try {
      if (this.keepAliveOsc) {
        this.keepAliveOsc.stop();
        this.keepAliveOsc.disconnect();
      }
      if (this.keepAliveGain) {
        this.keepAliveGain.disconnect();
      }
    } catch {
      // ignore
    } finally {
      this.keepAliveOsc = null;
      this.keepAliveGain = null;
      this.keepAliveActive = false;
    }
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    gainPeak: number,
    delay = 0
  ) {
    if (this.isMuted) return;
    try {
      const ctx = this.initContext();
      if (!ctx) return;
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(40, freqStart), t0);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + duration);
      }

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(this.volume * gainPeak, t0 + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.01);
    } catch {
      // Audio fallback silent
    }
  }

  // Sonido de maquinita (Arcade micro-switch + 8-bit blip) con debounce de 55ms para no duplicarse
  public playClick() {
    const now = Date.now();
    if (now - this.lastClickAt < 55) return;
    this.lastClickAt = now;
    if (this.isMuted) return;
    // Crisp retro arcade button press (2 quick square steps)
    this.playTone(980, 1480, 0.028, 'square', 0.11, 0);
    this.playTone(1760, 1320, 0.032, 'triangle', 0.1, 0.02);
  }

  // Sonido de maquinita al cambiar pestañas o vistas (Menu Cursor Sweep)
  public playTabSwitch() {
    if (this.isMuted) return;
    this.lastClickAt = Date.now();
    this.playTone(587.33, 880, 0.045, 'square', 0.12, 0);
    this.playTone(1174.66, 1318.51, 0.055, 'triangle', 0.13, 0.04);
  }

  // Sonido de maquinita al seleccionar activo / moneda (Arcade Select)
  public playCoinSelect() {
    if (this.isMuted) return;
    this.lastClickAt = Date.now();
    this.playTone(659.25, 659.25, 0.045, 'square', 0.12, 0);
    this.playTone(987.77, 1318.51, 0.075, 'square', 0.13, 0.045);
  }

  // Sonido de maquinita para switches ON / OFF (Power-Up / Power-Down)
  public playToggle(enabled: boolean) {
    if (this.isMuted) return;
    this.lastClickAt = Date.now();
    if (enabled) {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        this.playTone(f, f * 1.03, 0.06, 'square', 0.14, idx * 0.045);
      });
    } else {
      [783.99, 587.33, 392.0].forEach((f, idx) => {
        this.playTone(f, f * 0.92, 0.065, 'sawtooth', 0.12, idx * 0.05);
      });
    }
  }

  // Sonido de maquinita "Insert Coin / 1-UP" al sincronizar wallet
  public playWalletSync() {
    if (this.isMuted) return;
    const notes = [987.77, 1318.51, 1567.98, 1318.51, 1760, 2637.02];
    notes.forEach((f, idx) => {
      this.playTone(f, f, 0.08, 'square', 0.14, idx * 0.06);
    });
  }

  // Alerta de maquinita al detectar barrida o patrón institucional (Combo Ready)
  public playSweepAlert() {
    if (this.isMuted) return;
    [880, 1174.66, 1760].forEach((f, idx) => {
      this.playTone(f, f * 1.08, 0.085, 'square', 0.16, idx * 0.07);
    });
  }

  // Tactical Radar / Sonar Ping
  public playRadarPing() {
    if (this.isMuted) return;
    this.playTone(2200, 880, 0.22, 'triangle', 0.2, 0);
    this.playTone(1760, 1320, 0.12, 'sine', 0.12, 0.08);
  }

  // Strike Execution Sound (Order Long or Short Executed - Arcade Missile Lock & Fire)
  public playStrikeLaunch(side: 'LONG' | 'SHORT') {
    if (this.isMuted) return;
    if (side === 'LONG') {
      this.playTone(330, 1480, 0.18, 'square', 0.2, 0);
      this.playTone(660, 1980, 0.22, 'sawtooth', 0.18, 0.07);
      this.playTone(1318.51, 1760, 0.14, 'triangle', 0.18, 0.16);
    } else {
      this.playTone(1180, 260, 0.22, 'sawtooth', 0.22, 0);
      this.playTone(880, 196, 0.24, 'square', 0.18, 0.07);
    }
  }

  // Profit / Target Reached 8-bit Arcade Stage Clear Fanfare
  public playVictory() {
    if (this.isMuted) return;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((freq, idx) => {
      this.playTone(freq, freq * 1.01, idx === notes.length - 1 ? 0.26 : 0.085, 'square', 0.14, idx * 0.065);
    });
  }

  /**
   * SONIDO ESTILO BANCO AZTECA: "¡CACHÍN!" + LLUVIA DE DINERO CAYENDO (Monedas cayendo)
   * Se reproduce automáticamente en cada trade positivo (TP, Trailing verde, parcial 50% o cierre L1 en ganancia).
   */
  public playCashRegister() {
    if (this.isMuted) return;
    try {
      const ctx = this.initContext();
      if (!ctx) return;

      const now = ctx.currentTime;

      // 1. "CA-" Golpe mecánico de caja registradora + resorte metálico
      const latchOsc = ctx.createOscillator();
      const latchGain = ctx.createGain();
      latchOsc.type = 'triangle';
      latchOsc.frequency.setValueAtTime(760, now);
      latchOsc.frequency.exponentialRampToValueAtTime(1680, now + 0.045);
      latchGain.gain.setValueAtTime(this.volume * 0.34, now);
      latchGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.065);
      latchOsc.connect(latchGain);
      latchGain.connect(ctx.destination);
      latchOsc.start(now);
      latchOsc.stop(now + 0.07);

      // Noise burst corto para el "clack" de la gaveta abriendo
      const noiseLen = Math.floor(ctx.sampleRate * 0.045);
      const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < noiseLen; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / noiseLen);
      }
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuf;
      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.setValueAtTime(2800, now);
      bandpass.Q.setValueAtTime(2.5, now);
      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(this.volume * 0.28, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      noiseSrc.connect(bandpass);
      bandpass.connect(noiseGain);
      noiseGain.connect(ctx.destination);
      noiseSrc.start(now);

      // 2. "-CHÍN!" Doble timbre metálico brillante estilo Banco Azteca (primer ding + segundo ding más alto)
      const chingHits = [
        // Primer timbre rápido ("Ca-")
        { f: 1567.98, delay: 0.055, amp: 0.26, dur: 0.18 },
        { f: 2349.32, delay: 0.055, amp: 0.18, dur: 0.18 },
        // Segundo timbre principal ("-CHÍN!")
        { f: 1318.51, delay: 0.125, amp: 0.22, dur: 0.55 }, // E6 cuerpo
        { f: 1975.53, delay: 0.125, amp: 0.38, dur: 0.65 }, // B6 campana principal
        { f: 2637.02, delay: 0.132, amp: 0.32, dur: 0.72 }, // E7 brillo Banco Azteca
        { f: 3322.44, delay: 0.135, amp: 0.16, dur: 0.52 }, // G#7 armónico metálico
        { f: 3951.07, delay: 0.135, amp: 0.2, dur: 0.62 },  // B7 shimmer agudo
      ];

      chingHits.forEach(({ f, delay, amp, dur }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const t = now + delay;

        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, t);

        gain.gain.setValueAtTime(0.0008, t);
        gain.gain.linearRampToValueAtTime(this.volume * amp, t + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0005, t + dur);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      });

      // 3. LLUVIA DE DINERO CAYENDO (14 monedas metálicas rebotando en cascada)
      const coinClinks = [
        { delay: 0.24, f1: 3136, f2: 4698, amp: 0.22, dur: 0.12 },
        { delay: 0.30, f1: 3520, f2: 5274, amp: 0.2, dur: 0.11 },
        { delay: 0.36, f1: 2793, f2: 4186, amp: 0.24, dur: 0.13 },
        { delay: 0.42, f1: 3951, f2: 5919, amp: 0.18, dur: 0.1 },
        { delay: 0.47, f1: 3322, f2: 4978, amp: 0.21, dur: 0.12 },
        { delay: 0.53, f1: 4186, f2: 6271, amp: 0.17, dur: 0.11 },
        { delay: 0.59, f1: 2960, f2: 4435, amp: 0.19, dur: 0.12 },
        { delay: 0.66, f1: 3729, f2: 5587, amp: 0.15, dur: 0.1 },
        { delay: 0.73, f1: 4435, f2: 6645, amp: 0.14, dur: 0.09 },
        { delay: 0.81, f1: 3136, f2: 4698, amp: 0.13, dur: 0.1 },
        { delay: 0.89, f1: 3951, f2: 5919, amp: 0.11, dur: 0.09 },
        { delay: 0.98, f1: 3520, f2: 5274, amp: 0.09, dur: 0.08 },
        { delay: 1.07, f1: 4186, f2: 6271, amp: 0.07, dur: 0.08 },
        { delay: 1.17, f1: 3729, f2: 5587, amp: 0.055, dur: 0.08 },
      ];

      coinClinks.forEach(({ delay, f1, f2, amp, dur }) => {
        const t = now + delay;
        [f1, f2].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = idx === 0 ? 'sine' : 'triangle';
          osc.frequency.setValueAtTime(freq, t);
          osc.frequency.exponentialRampToValueAtTime(freq * 1.04, t + dur);

          gain.gain.setValueAtTime(0.0005, t);
          gain.gain.linearRampToValueAtTime(this.volume * amp * (idx === 0 ? 1 : 0.55), t + 0.004);
          gain.gain.exponentialRampToValueAtTime(0.0005, t + dur);

          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(t);
          osc.stop(t + dur + 0.01);
        });
      });
    } catch {
      // Ignore audio fallback
    }
  }

  // Alarm Klaxon / Arcade Shield Hit / Danger Siren
  public playKlaxon() {
    if (this.isMuted) return;
    this.playTone(920, 420, 0.16, 'sawtooth', 0.24, 0);
    this.playTone(860, 360, 0.18, 'square', 0.2, 0.15);
  }

  // Radio beep for trade tape updates or incoming transmission
  public playRadioBeep() {
    if (this.isMuted) return;
    this.playTone(1760, 2093, 0.035, 'square', 0.07, 0);
    this.playTone(2349, 2349, 0.03, 'sine', 0.06, 0.045);
  }

  public stopSpeaking() {
    this.speechQueue = [];
    this.isSpeakingNow = false;
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.isSpeakingCallback?.(false);
  }

  private pumpSpeechQueue() {
    if (this.isSpeakingNow || this.speechQueue.length === 0) return;
    if (typeof window === 'undefined' || !window.speechSynthesis) {
      this.speechQueue = [];
      return;
    }

    const next = this.speechQueue.shift();
    if (!next) return;

    try {
      this.isSpeakingNow = true;
      this.isSpeakingCallback?.(true);
      this.playRadioBeep();

      const utterance = new SpeechSynthesisUtterance(next.text);
      utterance.lang = 'es-MX';
      utterance.pitch = 0.95;
      utterance.rate = 1.06;
      utterance.volume = Math.min(1, this.volume * 1.45);

      const voices = window.speechSynthesis.getVoices();
      const mexicanOrLatinVoice =
        voices.find((v) => v.lang.toLowerCase() === 'es-mx') ||
        voices.find((v) => v.lang.toLowerCase().startsWith('es-419')) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('es'));
      if (mexicanOrLatinVoice) {
        utterance.voice = mexicanOrLatinVoice;
      }

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        this.isSpeakingNow = false;
        next.onEnd?.();
        if (this.speechQueue.length === 0) {
          this.isSpeakingCallback?.(false);
        } else {
          setTimeout(() => this.pumpSpeechQueue(), 120);
        }
      };

      utterance.onstart = () => {
        next.onStart?.();
      };
      utterance.onend = finish;
      utterance.onerror = finish;

      // Safety timeout in case mobile WebView/Chrome fails to fire onend
      setTimeout(finish, Math.max(4000, Math.min(18000, next.text.length * 95)));

      window.speechSynthesis.speak(utterance);
    } catch {
      this.isSpeakingNow = false;
      this.isSpeakingCallback?.(false);
    }
  }

  // Military / Terminal Voice Narrator with clean Queue + Anti-Spam Deduplication
  public speakTacticalVoice(text: string, opts?: SpeakOptions) {
    if (this.isMuted) return;
    if (!opts?.force && !this.voiceNarratorEnabled) return;
    if (!text || !text.trim()) return;
    if (typeof window === 'undefined' || !window.speechSynthesis) return;

    const clean = text.trim();
    const now = Date.now();
    // Avoid repeating the exact same phrase within 8 seconds unless forced
    if (!opts?.force && clean === this.lastSpokenSignature && now - this.lastSpokenAt < 8000) {
      return;
    }
    this.lastSpokenSignature = clean;
    this.lastSpokenAt = now;

    if (opts?.priority === 'high') {
      this.speechQueue = [{ text: clean, onStart: opts.onStart, onEnd: opts.onEnd }];
      try {
        window.speechSynthesis.cancel();
      } catch {}
      this.isSpeakingNow = false;
      this.pumpSpeechQueue();
      return;
    }

    // Normal queue capped at 3 pending messages so events stay timely
    if (this.speechQueue.length >= 3) {
      this.speechQueue.shift();
    }
    this.speechQueue.push({ text: clean, onStart: opts?.onStart, onEnd: opts?.onEnd });
    this.pumpSpeechQueue();
  }
}

export const tacticalAudio = new TacticalAudioEngine();
