/**
 * The soundscape, synthesised with the Web Audio API: nothing is fetched.
 * Its manner follows Brian Eno's ambient music: soft, sparse notes in a long
 * hall, and loops of unequal lengths that drift in and out of phase, so the
 * music never quite repeats.
 *
 * - Under everything, a handful of slow loops each sound one note every
 *   twenty to forty seconds; because their lengths share no common beat, the
 *   notes fall into ever new combinations.
 * - Wind blows through the cosmos only now and then: an isolated gust that
 *   swells and fades every minute or so, or when the view is spun or zoomed
 *   fast. Between gusts it is silent.
 * - Now and then, as the view pivots, a note from the current chord rings.
 * - A person who is clicked sounds their family network as a slow, warm chord
 *   swell with a few unhurried notes: a single note for a few relatives, and
 *   fuller, deeper and longer the larger the network.
 * - The notes are a soft ambient piano, a wooden xylophone, or soft chimes.
 *
 * Browsers start audio only after a click or key press, so nothing sounds
 * until the first one.
 */

import {Settings, SoundScale} from './settings';

const SCALES: Record<SoundScale, number[]> = {
  pentatonic: [0, 2, 4, 7, 9],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
};

/** A3, before the pitch setting shifts it. */
const BASE_HZ = 220;

export interface Camera {
  /** Unit vector from the target to the camera. */
  dir: {x: number; y: number; z: number};
  distance: number;
}

/** Where a sound goes: straight out, and into the hall. */
interface Route {
  dry: AudioNode;
  wet: AudioNode;
}

export class Soundscape {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private dry!: GainNode;
  private wet!: GainNode;
  private reverb!: ConvolverNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private gustTimer = 0;
  private lastGust = 0;
  /** Degrees turned recently, fading by half every 0.7 s: how fast the view spins. */
  private spin = 0;
  private spinAt = 0;
  private lastCam: Camera | null = null;
  private turned = 0;
  private lastChime = 0;
  private lastTone = -1;
  private networkRoute: {dry: GainNode; wet: GainNode} | null = null;

  private get route(): Route {
    return {dry: this.dry, wet: this.reverb};
  }

  constructor(private s: Settings) {
    const unlock = () => {
      this.start();
      if (this.ctx?.state === 'running') {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      }
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
  }

  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  private start() {
    if (typeof AudioContext === 'undefined') return;
    if (!this.ctx) this.build();
    if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume();
  }

  private build() {
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(5.5);
    this.dry.connect(this.master);
    this.reverb.connect(this.wet);
    this.wet.connect(this.master);

    // Wind: looping noise through a band-pass whose centre a slow LFO sweeps.
    const noise = ctx.createBufferSource();
    noise.buffer = this.noise(4);
    noise.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 320;
    this.windFilter.Q.value = 0.7;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 120;
    lfo.connect(lfoDepth).connect(this.windFilter.frequency);
    const swell = ctx.createOscillator();
    swell.frequency.value = 0.13;
    const swellDepth = ctx.createGain();
    swellDepth.gain.value = 0.2;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    const windOut = ctx.createGain();
    windOut.gain.value = 1;
    swell.connect(swellDepth).connect(windOut.gain);
    // A low-pass after the band-pass takes off the hiss, leaving a soft rush.
    const hush = ctx.createBiquadFilter();
    hush.type = 'lowpass';
    hush.frequency.value = 800;
    hush.Q.value = 0.1;
    noise.connect(this.windFilter).connect(hush).connect(this.windGain).connect(windOut);
    windOut.connect(this.dry);
    windOut.connect(this.reverb);
    noise.start();
    lfo.start();
    swell.start();
    this.apply();
    this.scheduleGust();
    this.startLoops();
  }

  private loopTimers: number[] = [];

  /**
   * Generative loops: each voice repeats one note on its own period. The
   * periods are chosen so none divides another, and each starts at a random
   * point, so the voices meet in a different order every time.
   */
  private startLoops() {
    this.loopTimers.forEach((id) => clearTimeout(id));
    this.loopTimers = [];
    const voices: [number, number][] = [
      [-5, 31.7],
      [0, 19.7],
      [2, 23.3],
      [4, 27.1],
      [7, 29.9],
      [9, 37.3],
    ];
    for (const [step, period] of voices) {
      const play = () => {
        if (this.running && this.s.sound && this.s.loopVolume > 0) {
          this.strike(this.noteHz(step), this.s.loopVolume * 0.13, 6);
        }
      };
      const first = window.setTimeout(() => {
        play();
        this.loopTimers.push(window.setInterval(play, period * 1000));
      }, (2 + Math.random() * period) * 1000);
      this.loopTimers.push(first);
    }
  }

  /** Apply volume, reverb and wind settings, and mute. */
  apply(s: Settings = this.s) {
    this.s = s;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.sound ? s.volume : 0, now, 0.08);
    this.dry.gain.setTargetAtTime(1 - s.reverb * 0.6, now, 0.1);
    this.wet.gain.setTargetAtTime(s.reverb * 1.4, now, 0.1);
    if (s.windVolume <= 0) this.windGain.gain.setTargetAtTime(0, now, 0.5);
    this.scheduleGust();
  }

  /** The camera moved: a fast spin or zoom can raise a gust, and turning rings notes. */
  camera(cam: Camera) {
    const last = this.lastCam;
    this.lastCam = {dir: {...cam.dir}, distance: cam.distance};
    if (!last || !this.running || !this.s.sound) return;
    const dot = Math.max(-1, Math.min(1, last.dir.x * cam.dir.x + last.dir.y * cam.dir.y + last.dir.z * cam.dir.z));
    const angle = Math.acos(dot);
    const zoom = Math.abs(Math.log((cam.distance || 1) / (last.distance || 1)));
    const t = performance.now();
    this.spin = this.spin * Math.pow(0.5, (t - this.spinAt) / 700) + (angle * 180) / Math.PI + zoom * 60;
    this.spinAt = t;
    // A tour turns a few degrees a second; this takes a quick spin by hand or a flight.
    if (this.s.windReact > 0 && this.spin > 60 / this.s.windReact && t - this.lastGust > 20000) this.gust(0.8);
    this.turned += (angle * 180) / Math.PI;
    if (this.s.chimeVolume <= 0 || this.turned < this.s.chimeEvery) return;
    this.turned = 0;
    // Unhurried: at least a second or so between notes, however fast the turn.
    const now = performance.now();
    if (now - this.lastChime < 1100 + Math.random() * 700) return;
    this.lastChime = now;
    // Only the chord's own tones (root, third, fifth, octave), never a scale
    // run: the direction faced picks one, and never the same twice in a row.
    const scale = SCALES[this.s.scale];
    const tones = [0, 2, 4, scale.length];
    const azimuth = (Math.atan2(cam.dir.x, cam.dir.z) / (2 * Math.PI) + 1) % 1;
    let i = Math.floor(azimuth * 8) % tones.length;
    if (i === this.lastTone) i = (i + 1 + Math.floor(Math.random() * (tones.length - 1))) % tones.length;
    this.lastTone = i;
    this.strike(this.noteHz(tones[i] + scale.length), this.s.chimeVolume * 0.2, 3);
  }

  /** The next gust comes after about `windGap` seconds, give or take half. */
  private scheduleGust() {
    clearTimeout(this.gustTimer);
    if (!this.ctx) return;
    const wait = Math.max(15, this.s.windGap) * (0.5 + Math.random());
    this.gustTimer = window.setTimeout(() => {
      this.gust(0.55 + Math.random() * 0.45);
      this.scheduleGust();
    }, wait * 1000);
  }

  /** One gust: swells in over a few seconds, lifts in pitch a little, and dies away to silence. */
  private gust(strength: number) {
    if (!this.ctx || !this.running || !this.s.sound || this.s.windVolume <= 0) return;
    this.lastGust = performance.now();
    const now = this.ctx.currentTime;
    const length = 6 + Math.random() * 5;
    const rise = length * 0.4;
    const level = this.s.windVolume * 0.28 * strength;
    const gain = this.windGain.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(level, now + rise);
    gain.setTargetAtTime(0, now + rise, (length - rise) / 3);
    const detune = this.windFilter.detune;
    detune.cancelScheduledValues(now);
    detune.setValueAtTime(detune.value, now);
    detune.linearRampToValueAtTime(450 * strength, now + rise);
    detune.linearRampToValueAtTime(0, now + length);
  }

  /**
   * A person was clicked, or a group in the legend: sound a network of `size`
   * people. `seed` picks the chord's root, so each person has their own key.
   */
  network(size: number, seed: number) {
    if (!this.running || !this.s.sound || this.s.symphonyVolume <= 0) return;
    const ctx = this.ctx as AudioContext;
    const scale = SCALES[this.s.scale];
    const root = ((seed % scale.length) + scale.length) % scale.length;
    const vol = this.s.symphonyVolume;
    const tone = (step: number, octave = 0) => this.noteHz(root + step + octave * scale.length);
    const route = this.newNetworkRoute(ctx);

    this.strike(tone(0, 1), vol * 0.26, 3, 0, route);
    if (size <= 3) return;

    // Larger networks: more voices, lower, and held longer. Still only
    // root, third and fifth, swelling in slowly.
    const hold = 1.5 + Math.min(4, Math.log2(size) * 0.5);
    const voices = size <= 12 ? [0, 4] : [0, 2, 4];
    voices.forEach((step, i) => this.pad(tone(step), vol * 0.055, hold, 1.4 + i * 0.3, route));
    if (size > 12) this.strike(tone(4, 1), vol * 0.2, 3, 1.2, route);
    if (size > 40) {
      this.pad(tone(0, -1), vol * 0.07, hold + 1, 2, route, 'sine');
      this.pad(tone(0, 1), vol * 0.03, hold, 2.4, route);
      this.strike(tone(0, 2), vol * 0.16, 3, 2.7, route);
    }
    if (size > 120) {
      this.pad(tone(4, 2), vol * 0.02, hold, 3.2, route, 'sine');
      this.strike(tone(2, 1), vol * 0.14, 3, 4.2, route);
    }
  }

  /** Each click gets its own route; the one before fades out under it. */
  private newNetworkRoute(ctx: AudioContext): Route {
    const now = ctx.currentTime;
    if (this.networkRoute) {
      for (const g of [this.networkRoute.dry, this.networkRoute.wet]) {
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(g.gain.value, now);
        g.gain.linearRampToValueAtTime(0, now + 0.8);
        setTimeout(() => g.disconnect(), 1200);
      }
    }
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    dry.connect(this.dry);
    wet.connect(this.reverb);
    this.networkRoute = {dry, wet};
    return {dry, wet};
  }

  private noteHz(step: number): number {
    const scale = SCALES[this.s.scale];
    const octave = Math.floor(step / scale.length);
    const degree = ((step % scale.length) + scale.length) % scale.length;
    return BASE_HZ * Math.pow(2, (scale[degree] + this.s.pitch) / 12 + octave);
  }

  /** A struck note in the chosen instrument. */
  private strike(hz: number, level: number, decay: number, delay = 0, to: Route = this.route) {
    if (this.s.voice === 'chimes') this.chime(hz, level * 0.8, decay, delay, to);
    else if (this.s.voice === 'xylophone') this.xylophone(hz, level, delay, to);
    else this.ambientPiano(hz, level, decay, delay, to);
  }

  /**
   * A soft electric piano in a large room: a round fundamental, a faint
   * octave, a gentle attack, a long fade, and two tines a few cents apart
   * that slowly beat against each other.
   */
  private ambientPiano(hz: number, level: number, decay: number, delay: number, to: Route) {
    const ctx = this.ctx;
    if (!ctx || level <= 0) return;
    const t = ctx.currentTime + delay;
    const length = Math.max(4, Math.min(8, decay * (330 / Math.max(110, hz)) + 3));
    const warm = ctx.createBiquadFilter();
    warm.type = 'lowpass';
    warm.frequency.setValueAtTime(Math.min(2600, hz * 4), t);
    warm.frequency.exponentialRampToValueAtTime(Math.min(900, hz * 1.5), t + length);
    warm.Q.value = 0.2;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(level, t + 0.04);
    out.gain.exponentialRampToValueAtTime(level * 0.4, t + 0.8);
    out.gain.exponentialRampToValueAtTime(0.0001, t + length);
    warm.connect(out);
    const dry = ctx.createGain();
    dry.gain.value = 0.6;
    out.connect(dry).connect(to.dry);
    out.connect(to.wet);
    for (const [ratio, amp, cents] of [[1, 0.6, -3], [1, 0.6, 3], [2, 0.12, 0], [3, 0.03, 0]] as const) {
      const o = ctx.createOscillator();
      o.frequency.value = hz * ratio;
      o.detune.value = cents;
      const g = ctx.createGain();
      g.gain.value = amp;
      o.connect(g).connect(warm);
      o.start(t);
      o.stop(t + length + 0.05);
    }
  }

  /**
   * A wooden bar: a round fundamental, its tuned overtone a twelfth above
   * that dies away first, and the knock of the mallet. Short and mostly dry,
   * as wood is.
   */
  private xylophone(hz: number, level: number, delay: number, to: Route) {
    const ctx = this.ctx;
    if (!ctx || level <= 0) return;
    const t = ctx.currentTime + delay;
    const ring = Math.min(1.2, Math.max(0.35, 240 / hz));
    const body = ctx.createBiquadFilter();
    body.type = 'lowpass';
    body.frequency.value = Math.min(9000, hz * 7);
    body.Q.value = 0.3;
    const out = ctx.createGain();
    out.gain.value = 1;
    body.connect(out);
    out.connect(to.dry);
    const send = ctx.createGain();
    send.gain.value = 0.35;
    out.connect(send).connect(to.wet);
    for (const [ratio, amp, life] of [[1, 1, ring], [3, 0.28, ring * 0.3], [6.2, 0.06, ring * 0.12]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = hz * ratio;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level * amp, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + life);
      o.connect(g).connect(body);
      o.start(t);
      o.stop(t + life + 0.05);
    }
    const knock = ctx.createBufferSource();
    knock.buffer = this.clickBuffer();
    const knockFilter = ctx.createBiquadFilter();
    knockFilter.type = 'bandpass';
    knockFilter.frequency.value = Math.min(4000, hz * 4);
    knockFilter.Q.value = 1.2;
    const knockGain = ctx.createGain();
    knockGain.gain.value = level * 0.5;
    knock.connect(knockFilter).connect(knockGain).connect(out);
    knock.start(t);
  }

  private click: AudioBuffer | null = null;

  /** 25 ms of fading noise: the mallet striking the bar. */
  private clickBuffer(): AudioBuffer {
    if (this.click) return this.click;
    const ctx = this.ctx as AudioContext;
    const buf = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.025), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    this.click = buf;
    return buf;
  }

  /**
   * A soft chime: mostly the fundamental, faint upper partials, a gentle
   * attack, and a low-pass that takes off the glassy edge.
   */
  private chime(hz: number, level: number, decay: number, delay: number, to: Route) {
    const ctx = this.ctx;
    if (!ctx || level <= 0) return;
    const t = ctx.currentTime + delay;
    const soften = ctx.createBiquadFilter();
    soften.type = 'lowpass';
    soften.frequency.value = Math.min(3200, hz * 3);
    soften.Q.value = 0.2;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(level, t + 0.035);
    out.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    soften.connect(out);
    out.connect(to.dry);
    out.connect(to.wet);
    for (const [ratio, amp] of [[1, 1], [2, 0.12], [2.76, 0.05]] as const) {
      const o = ctx.createOscillator();
      o.frequency.value = hz * ratio;
      const g = ctx.createGain();
      g.gain.value = amp;
      o.connect(g).connect(soften);
      o.start(t);
      o.stop(t + decay + 0.05);
    }
  }

  /** A held, warm voice: two softly detuned oscillators under a low-pass, swelling in and out. */
  private pad(hz: number, level: number, hold: number, attack: number, to: Route, type: OscillatorType = 'triangle') {
    const ctx = this.ctx;
    if (!ctx || level <= 0) return;
    const t = ctx.currentTime;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.2;
    filter.frequency.setValueAtTime(Math.min(500, hz * 1.5), t);
    filter.frequency.linearRampToValueAtTime(Math.min(1200, hz * 3), t + attack + 1);
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(level, t + attack);
    out.gain.setValueAtTime(level, t + hold);
    out.gain.exponentialRampToValueAtTime(0.0001, t + hold + 3.5);
    filter.connect(out);
    out.connect(to.dry);
    out.connect(to.wet);
    for (const detune of type === 'sine' ? [0] : [-4, 4]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz;
      o.detune.value = detune;
      o.connect(filter);
      o.start(t);
      o.stop(t + hold + 3.6);
    }
  }

  private noise(seconds: number): AudioBuffer {
    const ctx = this.ctx as AudioContext;
    const buf = ctx.createBuffer(2, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      // Pink-ish: white noise smoothed, so the wind is soft rather than hissing.
      let last = 0;
      for (let i = 0; i < d.length; i++) {
        last = last * 0.97 + (Math.random() * 2 - 1) * 0.03;
        d[i] = last * 6;
      }
    }
    return buf;
  }

  /** A hall: decaying stereo noise for the convolver. */
  private impulse(seconds: number): AudioBuffer {
    const ctx = this.ctx as AudioContext;
    const buf = ctx.createBuffer(2, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    }
    return buf;
  }
}
