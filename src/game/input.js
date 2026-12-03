// Keyboard, gamepad and touch input merged into one control state.
import { clamp } from '../util.js';

export class Input {
  constructor() {
    this.keys = new Set();
    this.touch = { steer: 0, fwd: 0, throttle: 0, brake: 0, handbrake: false, active: false, reverse: null };
    this.mode = 'car';
    this.steer = 0;
    this.out = { throttle: 0, brake: 0, steer: 0, handbrake: false, horn: false, forceReverse: undefined };
    this.actions = []; // queued one-shot actions: 'camera','pause','reset','map','lights','data','horn'
    this.onKey = (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
      const k = e.code;
      const down = e.type === 'keydown';
      if (down && !e.repeat) {
        if (k === 'KeyC') this.actions.push('camera');
        if (k === 'Escape' || k === 'KeyP') this.actions.push('pause');
        if (k === 'KeyR') this.actions.push('reset');
        if (k === 'KeyM') this.actions.push('map');
        if (k === 'KeyL') this.actions.push('lights');
        if (k === 'KeyV') this.actions.push('data');
        if (k === 'KeyG') this.actions.push('earth');
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(k)) e.preventDefault();
      if (down) this.keys.add(k);
      else this.keys.delete(k);
    };
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    this.onBlur = () => this.keys.clear();
    window.addEventListener('blur', this.onBlur);
    this.padPrev = {};
  }
  dispose() {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    window.removeEventListener('blur', this.onBlur);
  }
  poll(dt) {
    const K = this.keys;
    let thr = K.has('KeyW') || K.has('ArrowUp') ? 1 : 0;
    let brk = K.has('KeyS') || K.has('ArrowDown') ? 1 : 0;
    const left = K.has('KeyA') || K.has('ArrowLeft');
    const right = K.has('KeyD') || K.has('ArrowRight');
    let hand = K.has('Space');
    let horn = K.has('KeyH');
    let fwd = (K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0);
    let upK = K.has('Space') || K.has('KeyE') ? 1 : 0, downK = K.has('ShiftLeft') || K.has('ShiftRight') || K.has('KeyQ') ? 1 : 0;
    // keyboard steering ramps like a real wheel: slower in, quicker return
    let target = (right ? 1 : 0) - (left ? 1 : 0);
    let analog = null;
    // gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const ax = p.axes[0] || 0;
      if (Math.abs(ax) > 0.12) analog = Math.sign(ax) * ((Math.abs(ax) - 0.12) / 0.88) ** 1.4;
      const rt = p.buttons[7] ? p.buttons[7].value : 0, lt = p.buttons[6] ? p.buttons[6].value : 0;
      thr = Math.max(thr, rt);
      brk = Math.max(brk, lt);
      if (p.buttons[0] && p.buttons[0].pressed) hand = true;
      if (Math.abs(p.axes[1] || 0) > 0.15) fwd += -(p.axes[1] || 0);
      upK = Math.max(upK, rt);
      downK = Math.max(downK, lt);
      const edge = (i, act) => {
        const v = p.buttons[i] && p.buttons[i].pressed;
        if (v && !this.padPrev[i]) this.actions.push(act);
        this.padPrev[i] = v;
      };
      edge(3, 'camera');
      edge(9, 'pause');
      edge(2, 'reset');
      if (p.buttons[1] && p.buttons[1].pressed) horn = true;
      break;
    }
    // touch
    const T = this.touch;
    if (T.active) {
      thr = Math.max(thr, T.throttle);
      brk = Math.max(brk, T.brake);
      hand = hand || T.handbrake;
      if (Math.abs(T.steer) > 0.001 || analog === null) analog = analog ?? T.steer;
      horn = horn || T.horn;
    }
    if (analog !== null && target === 0) {
      this.steer += (analog - this.steer) * Math.min(1, dt * 14);
    } else {
      const rate = target === 0 ? 4.5 : Math.sign(target) !== Math.sign(this.steer) && this.steer !== 0 ? 6 : 2.6;
      if (target === 0) {
        const d = Math.min(Math.abs(this.steer), rate * dt);
        this.steer -= Math.sign(this.steer) * d;
      } else this.steer = clamp(this.steer + Math.sign(target - this.steer) * Math.min(Math.abs(target - this.steer), rate * dt), -1, 1);
    }
    const o = this.out;
    o.throttle = thr;
    o.brake = brk;
    o.steer = this.steer;
    o.handbrake = hand;
    o.horn = horn;
    o.forceReverse = T.active && T.reverse !== null ? T.reverse : undefined;
    o.fwd = clamp(fwd + (T.active ? T.fwd || 0 : 0), -1, 1);
    o.up = Math.max(upK, T.active && this.mode === 'heli' ? T.throttle : 0);
    o.down = Math.max(downK, T.active && this.mode === 'heli' ? T.brake : 0);
    return o;
  }
  take() {
    const a = this.actions;
    this.actions = [];
    return a;
  }
}
