// Synthesised car audio with WebAudio (no sound files).
import { clamp } from '../util.js';

function noiseBuffer(ctx, seconds = 2) {
  const b = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    last = last * 0.6 + w * 0.4;
    d[i] = last;
  }
  return b;
}
function loopNoise(ctx, buf) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  s.start();
  return s;
}

export class CarAudio {
  constructor() {
    this.ctx = null;
    this.volume = 0.8;
    this.muted = false;
  }
  start(spec) {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.build();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.setSpec(spec);
  }
  build() {
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(c.destination);
    this.cabin = c.createBiquadFilter();
    this.cabin.type = 'lowpass';
    this.cabin.frequency.value = 18000;
    this.cabin.connect(this.master);
    const nb = noiseBuffer(c);
    // --- engine ---
    this.engGain = c.createGain();
    this.engGain.gain.value = 0;
    this.engFilter = c.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.Q.value = 2.5;
    const shaper = c.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 1023) * 2 - 1;
      curve[i] = Math.tanh(x * 2.2);
    }
    shaper.curve = curve;
    this.pulse = c.createGain(); // amplitude modulated by firing LFO
    this.o1 = c.createOscillator();
    this.o1.type = 'sawtooth';
    this.o2 = c.createOscillator();
    this.o2.type = 'square';
    this.o3 = c.createOscillator();
    this.o3.type = 'sawtooth';
    const g1 = c.createGain(), g2 = c.createGain(), g3 = c.createGain();
    g1.gain.value = 0.55;
    g2.gain.value = 0.32;
    g3.gain.value = 0.16;
    this.o1.connect(g1).connect(this.pulse);
    this.o2.connect(g2).connect(this.pulse);
    this.o3.connect(g3).connect(this.pulse);
    // firing-rate amplitude modulation (gives the "chug")
    this.lfo = c.createOscillator();
    this.lfo.type = 'triangle';
    this.lfoGain = c.createGain();
    this.lfoGain.gain.value = 0.35;
    this.pulse.gain.value = 0.65;
    this.lfo.connect(this.lfoGain).connect(this.pulse.gain);
    // intake noise
    this.intake = loopNoise(c, nb);
    this.intakeF = c.createBiquadFilter();
    this.intakeF.type = 'bandpass';
    this.intakeF.Q.value = 1.2;
    this.intakeG = c.createGain();
    this.intakeG.gain.value = 0;
    this.intake.connect(this.intakeF).connect(this.intakeG).connect(this.engFilter);
    this.pulse.connect(shaper).connect(this.engFilter).connect(this.engGain).connect(this.cabin);
    for (const o of [this.o1, this.o2, this.o3, this.lfo]) o.start();
    // --- tyres ---
    this.squeal = loopNoise(c, nb);
    const sq = c.createBiquadFilter();
    sq.type = 'bandpass';
    sq.frequency.value = 1150;
    sq.Q.value = 9;
    this.squealG = c.createGain();
    this.squealG.gain.value = 0;
    this.squeal.connect(sq).connect(this.squealG).connect(this.cabin);
    // --- road + wind ---
    this.road = loopNoise(c, nb);
    const rf = c.createBiquadFilter();
    rf.type = 'lowpass';
    rf.frequency.value = 260;
    this.roadG = c.createGain();
    this.roadG.gain.value = 0;
    this.road.connect(rf).connect(this.roadG).connect(this.cabin);
    this.wind = loopNoise(c, nb);
    this.windF = c.createBiquadFilter();
    this.windF.type = 'bandpass';
    this.windF.frequency.value = 700;
    this.windF.Q.value = 0.5;
    this.windG = c.createGain();
    this.windG.gain.value = 0;
    this.wind.connect(this.windF).connect(this.windG).connect(this.master);
    // --- rain ---
    this.rain = loopNoise(c, nb);
    const rnf = c.createBiquadFilter();
    rnf.type = 'highpass';
    rnf.frequency.value = 1800;
    this.rainG = c.createGain();
    this.rainG.gain.value = 0;
    this.rain.connect(rnf).connect(this.rainG).connect(this.master);
    // --- horn ---
    this.hornG = c.createGain();
    this.hornG.gain.value = 0;
    const hf = c.createBiquadFilter();
    hf.type = 'bandpass';
    hf.frequency.value = 520;
    hf.Q.value = 1.2;
    for (const f of [392, 494]) {
      const o = c.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      o.connect(hf);
      o.start();
    }
    hf.connect(this.hornG).connect(this.master);
    this.nb = nb;
  }
  setSpec(spec) {
    this.cyl = spec.cyl || 4;
    this.spec = spec;
  }
  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : v, this.ctx.currentTime, 0.05);
  }
  setMuted(m) {
    this.muted = m;
    this.setVolume(this.volume);
  }
  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend();
  }
  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }
  impact(strength) {
    if (!this.ctx || strength < 1.2) return;
    const c = this.ctx, t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = this.nb;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 500 + strength * 120;
    const g = c.createGain();
    const a = clamp(strength / 10, 0.1, 1);
    g.gain.setValueAtTime(a, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35 + a * 0.3);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random());
    s.stop(t + 1);
  }
  thump(strength) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator();
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
    const g = c.createGain();
    g.gain.setValueAtTime(clamp(strength, 0.05, 0.5), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o.connect(g).connect(this.cabin);
    o.start(t);
    o.stop(t + 0.2);
  }
  ensureHeli() {
    if (this.chopG) return;
    const c = this.ctx;
    const src = loopNoise(c, this.nb);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    this.chopG = c.createGain();
    this.chopG.gain.value = 0;
    this.chopLfo = c.createOscillator();
    this.chopLfo.type = 'sawtooth';
    this.chopDepth = c.createGain();
    this.chopDepth.gain.value = 0;
    this.chopLfo.connect(this.chopDepth).connect(this.chopG.gain);
    src.connect(lp).connect(this.chopG).connect(this.cabin);
    this.chopLfo.start();
    this.turb = c.createOscillator();
    this.turb.type = 'sine';
    this.turbG = c.createGain();
    this.turbG.gain.value = 0;
    this.turb.connect(this.turbG).connect(this.cabin);
    this.turb.start();
  }
  update(st) {
    // st: {rpm, throttle, speed, slip, interior, horn, rain, paused}
    if (!this.ctx) return;
    const heli = this.spec && this.spec.kind === 'heli';
    if (heli || this.chopG) {
      this.ensureHeli();
      const t0 = this.ctx.currentTime, r = heli && !st.paused ? st.rotor || 0 : 0;
      this.chopG.gain.setTargetAtTime(r * 0.55, t0, 0.1);
      this.chopDepth.gain.setTargetAtTime(r * 0.5, t0, 0.1);
      this.chopLfo.frequency.setTargetAtTime(3 + 12 * r, t0, 0.2);
      this.turb.frequency.setTargetAtTime(500 + 1000 * r, t0, 0.3);
      this.turbG.gain.setTargetAtTime(r * 0.035, t0, 0.2);
      if (heli) {
        this.engGain.gain.setTargetAtTime(0, t0, 0.05);
        this.roadG.gain.setTargetAtTime(0, t0, 0.1);
        this.squealG.gain.setTargetAtTime(0, t0, 0.05);
        this.windG.gain.setTargetAtTime(st.paused ? 0 : clamp((Math.abs(st.speed) / 50) ** 2, 0, 1) * 0.25, t0, 0.1);
        this.hornG.gain.setTargetAtTime(0, t0, 0.02);
        return;
      }
    }
    const c = this.ctx, t = c.currentTime, k = 0.03;
    const rpm = st.rpm;
    const fire = (rpm / 60) * (this.cyl / 2);
    const base = fire;
    this.o1.frequency.setTargetAtTime(base, t, k);
    this.o2.frequency.setTargetAtTime(base * 0.5, t, k);
    this.o3.frequency.setTargetAtTime(base * 2.01, t, k);
    this.lfo.frequency.setTargetAtTime(this.cyl >= 8 ? rpm / 120 : rpm / 60, t, k);
    this.lfoGain.gain.setTargetAtTime(this.cyl >= 8 ? 0.5 : 0.25, t, 0.2);
    const load = clamp(st.throttle, 0, 1);
    const rn = clamp(rpm / (this.spec.redline || 6500), 0, 1);
    this.engFilter.frequency.setTargetAtTime(260 + load * 2200 + rn * 1600, t, k);
    this.intakeF.frequency.setTargetAtTime(base * 3, t, k);
    this.intakeG.gain.setTargetAtTime(0.05 + load * 0.25 * rn, t, k);
    const eng = st.paused ? 0 : (0.16 + load * 0.2 + rn * 0.14) * (this.cyl >= 8 ? 1.15 : 1);
    this.engGain.gain.setTargetAtTime(eng, t, 0.05);
    this.cabin.frequency.setTargetAtTime(st.interior ? 1500 : 16000, t, 0.1);
    const v = Math.abs(st.speed);
    this.squealG.gain.setTargetAtTime(st.paused ? 0 : clamp((st.slip - 0.35) * 0.7, 0, 0.32), t, 0.04);
    this.roadG.gain.setTargetAtTime(st.paused ? 0 : clamp(v / 30, 0, 1) * 0.35 * (st.surface === 0 ? 1.8 : 1), t, 0.1);
    this.windF.frequency.setTargetAtTime(400 + v * 25, t, 0.1);
    this.windG.gain.setTargetAtTime(st.paused ? 0 : clamp((v / 45) ** 2, 0, 1) * (st.interior ? 0.12 : 0.28), t, 0.1);
    this.rainG.gain.setTargetAtTime(st.paused ? 0 : st.rain * (st.interior ? 0.22 : 0.1), t, 0.3);
    this.hornG.gain.setTargetAtTime(st.horn && !st.paused ? 0.18 : 0, t, 0.015);
  }
}
