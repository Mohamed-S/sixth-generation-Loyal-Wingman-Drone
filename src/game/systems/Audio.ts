import type { Vector3 } from "three";
import type { SfxName } from "../core/events";
import { clamp, damp } from "../core/math";

export interface AudioFrame {
  playing: boolean;
  throttle: number;
  afterburner: boolean;
  speed: number;
  lockProgress: number;
  scanProgress?: number;
  missileWarning: boolean;
  painted: boolean;
  tracked: boolean;
  stall: boolean;
  pullUp: boolean;
  /** 0 = calm, 1 = full combat; drives the music layers. */
  intensity: number;
  /** Lower music bed slightly while robotic voice announcements speak. */
  voiceActive?: boolean;
}

const STEP = 0.28;
const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
const MIN_GAP: Partial<Record<SfxName, number>> = { gun: 0.06, enemyGun: 0.09, ciws: 0.08, explosion: 0.06, hit: 0.09, splash: 0.12 };

/** Everything is synthesised with Web Audio, so there are no audio assets to ship. */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private engineGain!: GainNode;
  private burnerGain!: GainNode;
  private windGain!: GainNode;
  private whine!: OscillatorNode;
  private whineGain!: GainNode;
  private noise!: AudioBuffer;
  private volumes = { master: 0.8, music: 0.5, sfx: 0.8 };
  muted = false;
  private intensity = 0;
  private beat = 0;
  private nextBeat = 0;
  private timers = { lock: 0, scan: 0, missile: 0, painted: 0, stall: 0 };
  private lastPlayed = new Map<SfxName, number>();

  /** Creates or resumes the context. The first call must come from a user gesture. */
  unlock() {
    if (!this.ctx) this.build();
    if (this.ctx?.state === "suspended") void this.ctx.resume();
  }

  private build() {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.connect(ctx.destination);
    this.master = this.gain(limiter, 1);
    this.musicBus = this.gain(this.master, 1);
    this.sfxBus = this.gain(this.master, 1);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const white = this.noise.getChannelData(0);
    const brown = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const rumble = brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < white.length; i++) {
      white[i] = Math.random() * 2 - 1;
      last = (last + 0.02 * white[i]) / 1.02;
      rumble[i] = last * 3.5;
    }

    this.engineGain = this.gain(this.sfxBus, 0);
    this.engineFilter = this.filter(this.engineGain, "lowpass", 400);
    this.loopSource(brown).connect(this.engineFilter);
    this.burnerGain = this.gain(this.sfxBus, 0);
    this.loopSource(this.noise).connect(this.filter(this.burnerGain, "lowpass", 520));
    this.windGain = this.gain(this.sfxBus, 0);
    this.loopSource(this.noise).connect(this.filter(this.windGain, "bandpass", 1200));
    this.whineGain = this.gain(this.sfxBus, 0);
    this.whine = ctx.createOscillator();
    this.whine.type = "sawtooth";
    this.whine.connect(this.filter(this.whineGain, "lowpass", 900));
    this.whine.start();
    this.applyVolumes();
  }

  private gain(to: AudioNode, value: number) {
    const node = this.ctx!.createGain();
    node.gain.value = value;
    node.connect(to);
    return node;
  }

  private filter(to: AudioNode, type: BiquadFilterType, frequency: number) {
    const node = this.ctx!.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.connect(to);
    return node;
  }

  private loopSource(buffer: AudioBuffer) {
    const source = this.ctx!.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.start();
    return source;
  }

  setVolumes(master: number, music: number, sfx: number) {
    this.volumes = { master, music, sfx };
    this.applyVolumes();
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.applyVolumes();
  }

  private applyVolumes() {
    if (!this.ctx) return;
    this.master.gain.value = this.muted ? 0 : this.volumes.master;
    this.musicBus.gain.value = this.volumes.music * 0.8;
    this.sfxBus.gain.value = this.volumes.sfx;
  }

  private tone(freq: number, duration: number, type: OscillatorType, gain: number, when: number, bus = this.sfxBus, slideTo?: number, attack = 0.005, lowpass?: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, when);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, when + duration);
    const env = this.gain(bus, 0.0001);
    env.gain.setValueAtTime(0.0001, when);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), when + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    osc.connect(lowpass ? this.filter(env, "lowpass", lowpass) : env);
    osc.start(when);
    osc.stop(when + duration + 0.05);
    osc.onended = () => env.disconnect();
  }

  private burst(duration: number, type: BiquadFilterType, from: number, to: number, gain: number, when: number, pan = 0, bus = this.sfxBus) {
    const ctx = this.ctx!;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    let out: AudioNode = bus;
    if (pan && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      panner.connect(bus);
      out = panner;
    }
    const env = this.gain(out, 0.0001);
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(gain, when + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    const filter = this.filter(env, type, from);
    filter.frequency.setValueAtTime(from, when);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, to), when + duration);
    source.connect(filter);
    source.start(when, Math.random() * 1.5);
    source.stop(when + duration + 0.05);
    source.onended = () => {
      env.disconnect();
      if (out !== bus) out.disconnect();
    };
  }

  play(name: SfxName, gain = 1, pan = 0) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const now = ctx.currentTime;
    if (now - (this.lastPlayed.get(name) ?? -1) < (MIN_GAP[name] ?? 0)) return;
    this.lastPlayed.set(name, now);
    switch (name) {
      case "gun":
        this.burst(0.08, "bandpass", 950, 380, 0.4 * gain, now, pan);
        this.tone(105, 0.06, "square", 0.07 * gain, now);
        break;
      case "enemyGun":
        this.burst(0.06, "bandpass", 1500, 700, 0.2 * gain, now, pan);
        break;
      case "ciws":
        this.burst(0.11, "bandpass", 480, 260, 0.6 * gain, now, pan);
        break;
      case "missile":
        this.burst(1.3, "bandpass", 340, 2600, 0.55 * gain, now, pan);
        this.burst(0.45, "lowpass", 900, 180, 0.45 * gain, now, pan);
        break;
      case "sam":
        this.burst(1.7, "bandpass", 190, 1500, 0.8 * gain, now, pan);
        break;
      case "bomb":
        this.tone(230, 0.28, "triangle", 0.3 * gain, now, this.sfxBus, 85);
        this.burst(0.22, "lowpass", 650, 110, 0.35 * gain, now, pan);
        break;
      case "flare":
        for (let i = 0; i < 4; i++) this.burst(0.09, "highpass", 2600, 1700, 0.2 * gain, now + i * 0.07, pan);
        break;
      case "explosion":
        this.burst(1.3, "lowpass", 1700, 60, 1.1 * gain, now, pan);
        this.tone(95, 0.7, "sine", 0.55 * gain, now, this.sfxBus, 30);
        break;
      case "bigExplosion":
        this.burst(2.9, "lowpass", 950, 40, 1.3 * gain, now, pan);
        this.tone(62, 1.8, "sine", 0.8 * gain, now, this.sfxBus, 24);
        this.burst(0.45, "highpass", 3200, 900, 0.25 * gain, now, pan);
        break;
      case "hit":
        this.burst(0.24, "lowpass", 1300, 100, 0.9 * gain, now, pan);
        this.tone(175, 0.18, "square", 0.13 * gain, now, this.sfxBus, 55);
        break;
      case "splash":
        this.burst(0.65, "lowpass", 2100, 280, 0.4 * gain, now, pan);
        break;
      case "radio":
        this.burst(0.08, "bandpass", 2300, 1900, 0.14 * gain, now);
        this.tone(1250, 0.06, "sine", 0.05 * gain, now + 0.05);
        break;
      case "ui":
        this.tone(660, 0.08, "triangle", 0.16 * gain, now);
        this.tone(990, 0.09, "triangle", 0.11 * gain, now + 0.05);
        break;
      case "score":
        this.tone(880, 0.09, "triangle", 0.12 * gain, now);
        this.tone(1318, 0.14, "triangle", 0.12 * gain, now + 0.07);
        break;
      case "catapult":
        this.burst(1.2, "bandpass", 200, 950, 0.55 * gain, now, pan);
        break;
      case "denied":
        this.tone(165, 0.11, "square", 0.1, now);
        this.tone(128, 0.14, "square", 0.1, now + 0.1);
        break;
      case "laser":
        this.tone(860, 0.42, "sawtooth", 0.2 * gain, now, this.sfxBus, 3400, 0.01, 4800);
        this.tone(210, 0.36, "triangle", 0.16 * gain, now, this.sfxBus, 80, 0.005);
        this.burst(0.28, "highpass", 3100, 1100, 0.28 * gain, now + 0.03, pan);
        break;
      case "sonar":
        this.tone(1180, 0.38, "sine", 0.11 * gain, now, this.sfxBus, 920, 0.01);
        this.tone(590, 0.55, "sine", 0.06 * gain, now + 0.02, this.sfxBus, 460, 0.02);
        break;
    }
  }

  /** Distance attenuation and stereo placement relative to the camera. */
  playAt(name: SfxName, position: Vector3, listener: Vector3, right: Vector3, gain = 1) {
    const dx = position.x - listener.x;
    const dy = position.y - listener.y;
    const dz = position.z - listener.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const g = gain / (1 + Math.pow(d / 480, 1.5));
    if (g < 0.012) return;
    const pan = d > 1 ? clamp((dx * right.x + dy * right.y + dz * right.z) / d, -1, 1) * 0.8 : 0;
    this.play(name, g, pan);
  }

  update(dt: number, f: AudioFrame) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const now = ctx.currentTime;
    const on = f.playing ? 1 : 0;
    this.engineFilter.frequency.setTargetAtTime(190 + f.throttle * 650 + (f.afterburner ? 900 : 0), now, 0.12);
    this.engineGain.gain.setTargetAtTime(on * (0.24 + f.throttle * 0.2), now, 0.15);
    this.burnerGain.gain.setTargetAtTime(on * (f.afterburner ? 0.24 : 0), now, 0.1);
    this.windGain.gain.setTargetAtTime(on * Math.min(0.09, f.speed * f.speed * 0.0000007), now, 0.2);
    this.whine.frequency.setTargetAtTime(80 + f.throttle * 140 + f.speed * 0.3, now, 0.2);
    this.whineGain.gain.setTargetAtTime(on * 0.014, now, 0.2);

    if (f.playing) this.warnings(dt, f, now);
    const duck = f.voiceActive ? 0.32 : 1;
    this.musicBus.gain.setTargetAtTime(this.volumes.music * 0.85 * duck, now, 0.15);
    this.music(dt, f.intensity, now);
  }

  private warnings(dt: number, f: AudioFrame, now: number) {
    const t = this.timers;
    t.missile -= dt;
    t.lock -= dt;
    t.scan -= dt;
    t.painted -= dt;
    t.stall -= dt;
    if (f.missileWarning && t.missile <= 0) {
      this.tone(1550, 0.06, "square", 0.08, now);
      this.tone(1120, 0.06, "square", 0.08, now + 0.07);
      t.missile = 0.17;
    } else if (!f.missileWarning && (f.scanProgress ?? 0) > 0.01 && t.scan <= 0) {
      const p = f.scanProgress!;
      this.tone(720 + p * 520, 0.045, "sine", 0.04, now);
      t.scan = 0.24 - p * 0.1;
    } else if (!f.missileWarning && f.lockProgress > 0.02 && t.lock <= 0) {
      const locked = f.lockProgress >= 1;
      this.tone(locked ? 1320 : 880, locked ? 0.08 : 0.04, "square", 0.035, now);
      t.lock = locked ? 0.11 : 0.3 - f.lockProgress * 0.2;
    }
    if (f.painted && t.painted <= 0) {
      this.tone(f.tracked ? 780 : 560, 0.09, f.tracked ? "sawtooth" : "sine", 0.09, now);
      if (f.tracked) this.tone(780, 0.09, "sawtooth", 0.09, now + 0.12);
      t.painted = f.tracked ? 0.8 : 1.2;
    }
    if ((f.stall || f.pullUp) && t.stall <= 0) {
      this.tone(f.pullUp ? 500 : 210, 0.2, "sawtooth", 0.13, now);
      t.stall = f.pullUp ? 0.34 : 0.5;
    }
  }

  private music(dt: number, target: number, now: number) {
    this.intensity = damp(this.intensity, target, target > this.intensity ? 1.6 : 0.3, dt);
    if (this.nextBeat < now - 0.1) this.nextBeat = now + 0.05;
    const bus = this.musicBus;
    while (this.nextBeat < now + 0.25) {
      const i = this.beat++;
      const at = this.nextBeat;
      const n = this.intensity;
      const root = [38, 34, 31, 33][Math.floor(i / 16) % 4];
      if (i % 16 === 0) {
        for (const semi of [12, 19, 24, 27]) this.tone(midi(root + semi), STEP * 17, "sawtooth", 0.016, at, bus, undefined, 1.4, 620 + n * 500);
      }
      if (n > 0.18) {
        const step = [0, 0, 12, 0, 0, 7, 0, 10][i % 8];
        this.tone(midi(root + step), STEP * 0.9, "sawtooth", 0.09 * Math.min(1, n + 0.25), at, bus, undefined, 0.01, 260 + n * 900);
      }
      if (n > 0.38 && i % 4 === 0) this.tone(125, 0.22, "sine", 0.42, at, bus, 40);
      if (n > 0.55 && i % 8 === 4) this.burst(0.17, "bandpass", 1900, 900, 0.24, at, 0, bus);
      if (n > 0.7) this.burst(0.035, "highpass", 7000, 7000, 0.06, at, 0, bus);
      if (n > 0.82) this.tone(midi(root + 24 + [0, 3, 7, 12][i % 4]), STEP * 0.55, "square", 0.016, at, bus, undefined, 0.01, 2400);
      this.nextBeat += STEP;
    }
  }

  suspend() {
    void this.ctx?.suspend();
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
  }
}
