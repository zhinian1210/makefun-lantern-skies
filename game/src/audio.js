// Lantern Skies sound: everything is synthesised live with WebAudio —
// a low prop-engine hum that follows the throttle, wind that follows the
// airspeed, and small chimes for rings, stars, bumps and the landing.
// No audio files, no network. M toggles the master gain.

export class SkyAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engine = null;
    this.wind = null;
  }

  // Browsers only let audio start from a user gesture, so the game calls
  // this on the first key press / click / tap.
  wake() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.ctx.destination);

    // Prop engine: two detuned saws through a low-pass, pitch = throttle.
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 420;
    this.oscA = this.ctx.createOscillator(); this.oscA.type = 'sawtooth';
    this.oscB = this.ctx.createOscillator(); this.oscB.type = 'square';
    this.oscA.frequency.value = 55; this.oscB.frequency.value = 82;
    this.oscA.connect(lp); this.oscB.connect(lp);
    lp.connect(this.engineGain); this.engineGain.connect(this.master);
    this.oscA.start(); this.oscB.start();

    // Wind: looped noise through a band-pass, loudness = airspeed.
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.6;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;
    src.connect(bp); bp.connect(this.windGain); this.windGain.connect(this.master);
    src.start();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.9;
  }

  // Called every frame while flying: throttle 0..1, speedKmh for wind.
  flight(throttle, speedKmh, airborne) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const base = 48 + throttle * 64;
    this.oscA.frequency.setTargetAtTime(base, t, 0.08);
    this.oscB.frequency.setTargetAtTime(base * 1.5 + 3, t, 0.08);
    this.engineGain.gain.setTargetAtTime(airborne || throttle > 0.05 ? 0.05 + throttle * 0.05 : 0.015, t, 0.1);
    this.windGain.gain.setTargetAtTime(Math.min(0.14, Math.max(0, (speedKmh - 60) / 1400)), t, 0.15);
  }

  quiet() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, t, 0.1);
    this.windGain.gain.setTargetAtTime(0, t, 0.1);
  }

  tone(freq, dur, type = 'sine', vol = 0.16, slideTo = null, delay = 0) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  ring(combo) { // rising chime, higher with each chained ring
    const root = 660 * Math.pow(2, Math.min(combo, 8) / 12);
    this.tone(root, 0.34, 'sine', 0.18);
    this.tone(root * 1.5, 0.4, 'sine', 0.12, null, 0.05);
    this.tone(root * 2, 0.5, 'triangle', 0.08, null, 0.1);
  }
  star() { this.tone(1320, 0.22, 'triangle', 0.12, 1760); }
  miss() { this.tone(300, 0.3, 'sine', 0.1, 190); }
  bump() { this.tone(110, 0.35, 'sawtooth', 0.2, 55); this.tone(70, 0.4, 'square', 0.14, 40, 0.02); }
  flare() { this.tone(880, 0.5, 'sine', 0.1, 1560); }
  liftoff() { this.tone(392, 0.5, 'triangle', 0.14, 784); }
  touchdown(good) {
    if (good) { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.55, 'triangle', 0.15, null, i * 0.11)); }
    else this.tone(220, 0.7, 'sawtooth', 0.16, 70);
  }
  fanfare() { [659, 784, 988, 1319, 1568].forEach((f, i) => this.tone(f, 0.7, 'triangle', 0.15, null, i * 0.13)); }
}
