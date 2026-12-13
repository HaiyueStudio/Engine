import { Component, UniqueCheckType } from '../ecs/Component';
import { validateParticleDynamics, sampleParticleCurve, particleNoise, type ParticleDynamics2DOptions } from './ParticleDynamics2D';
export type { ParticleDynamics2DOptions } from './ParticleDynamics2D';

export type ParticleScalarRange = number | readonly [number, number];
export type ParticleColor = readonly [number, number, number, number];
export type ParticleEmitterShape2D = 'point' | 'box' | 'circle';
export type ParticleBlendMode = 'normal' | 'additive';

export interface ParticleTextureSource {
  readonly value: GPUTexture;
}

export interface ParticleEmitter2DOptions {
  maxParticles?: number;
  emissionRate?: number;
  burst?: number;
  duration?: number;
  loop?: boolean;
  seed?: number;
  lifetime?: ParticleScalarRange;
  speed?: ParticleScalarRange;
  angle?: ParticleScalarRange;
  gravity?: readonly [number, number];
  startSize?: ParticleScalarRange;
  endSize?: ParticleScalarRange;
  startColor?: ParticleColor;
  endColor?: ParticleColor;
  shape?: ParticleEmitterShape2D;
  shapeSize?: readonly [number, number];
  shapeRadius?: number;
  blendMode?: ParticleBlendMode;
  texture?: GPUTexture | null;
  textureSource?: ParticleTextureSource | null;
  radial?: boolean;
  playing?: boolean;
  emitting?: boolean;
  dynamics?: ParticleDynamics2DOptions;
}

const MAX_PARTICLES = 1_000_000;
const INSTANCE_FLOATS = 8;

/** Fixed-capacity, allocation-free particle simulation state. Rendering is handled by Particle2DRenderSystem. */
export class ParticleEmitter2D extends Component {
  static override UniqueCheckType = UniqueCheckType.SYMBOL | UniqueCheckType.REPLACE;
  static override UniqueSymbol = Symbol.for('ParticleEmitter2D');

  readonly maxParticles: number;
  emissionRate: number;
  burst: number;
  duration: number;
  loop: boolean;
  lifetime: ParticleScalarRange;
  speed: ParticleScalarRange;
  angle: ParticleScalarRange;
  gravity: [number, number];
  startSize: ParticleScalarRange;
  endSize: ParticleScalarRange;
  startColor: ParticleColor;
  endColor: ParticleColor;
  shape: ParticleEmitterShape2D;
  shapeSize: [number, number];
  shapeRadius: number;
  blendMode: ParticleBlendMode;
  radial: boolean;
  playing: boolean;
  emitting: boolean;
  opacity = 1;
  texture: GPUTexture | null;
  textureSource: ParticleTextureSource | null;
  readonly dynamics: ParticleDynamics2DOptions | undefined;

  private readonly _positions: Float32Array;
  private readonly _velocities: Float32Array;
  private readonly _ages: Float32Array;
  private readonly _lifetimes: Float32Array;
  private readonly _startSizes: Float32Array;
  private readonly _endSizes: Float32Array;
  private readonly _startColors: Float32Array;
  private readonly _endColors: Float32Array;
  private readonly _instanceData: Float32Array;
  private _renderInstanceData: Float32Array | null = null;
  private readonly _rotations: Float32Array;
  private readonly _angularVelocities: Float32Array;
  private readonly _depths: Float32Array;
  private readonly _frames: Uint32Array;
  private _count = 0;
  private _time = 0;
  private _emissionCarry = 0;
  private _pendingBurst: number;
  private _randomState: number;
  private readonly _seed: number;
  private _revision = 0;

  constructor(options: ParticleEmitter2DOptions = {}) {
    super('ParticleEmitter2D');
    this.maxParticles = positiveInteger(options.maxParticles ?? 1024, 'maxParticles', MAX_PARTICLES);
    this.emissionRate = nonNegative(options.emissionRate ?? 30, 'emissionRate');
    this.burst = nonNegativeInteger(options.burst ?? 0, 'burst', this.maxParticles);
    this.duration = positive(options.duration ?? Number.POSITIVE_INFINITY, 'duration', true);
    this.loop = options.loop ?? true;
    this._seed = normalizeSeed(options.seed ?? 0x6d2b79f5);
    this._randomState = this._seed;
    this.lifetime = range(options.lifetime ?? [0.8, 1.6], 'lifetime', 1e-4);
    this.speed = range(options.speed ?? [40, 100], 'speed', 0);
    this.angle = range(options.angle ?? [0, Math.PI * 2], 'angle');
    this.gravity = vec2(options.gravity ?? [0, -20], 'gravity');
    this.startSize = range(options.startSize ?? [8, 18], 'startSize', 0);
    this.endSize = range(options.endSize ?? [0, 4], 'endSize', 0);
    this.startColor = color(options.startColor ?? [1, 1, 1, 1], 'startColor');
    this.endColor = color(options.endColor ?? [1, 1, 1, 0], 'endColor');
    this.shape = enumValue(options.shape ?? 'point', ['point', 'box', 'circle'] as const, 'shape');
    this.shapeSize = vec2(options.shapeSize ?? [0, 0], 'shapeSize', 0);
    this.shapeRadius = nonNegative(options.shapeRadius ?? 0, 'shapeRadius');
    this.blendMode = enumValue(options.blendMode ?? 'normal', ['normal', 'additive'] as const, 'blendMode');
    this.texture = options.texture ?? null;
    this.textureSource = options.textureSource ?? null;
    this.radial = options.radial ?? true;
    this.playing = options.playing ?? true;
    this.emitting = options.emitting ?? true;
    this._pendingBurst = this.burst;
    this.dynamics = validateParticleDynamics(options.dynamics);
    if ((this.dynamics?.prewarm ?? 0) * 60 * this.maxParticles > 2_000_000) throw new RangeError('Particle prewarm work budget exceeded');

    this._positions = new Float32Array(this.maxParticles * 2);
    this._velocities = new Float32Array(this.maxParticles * 2);
    this._ages = new Float32Array(this.maxParticles);
    this._lifetimes = new Float32Array(this.maxParticles);
    this._startSizes = new Float32Array(this.maxParticles);
    this._endSizes = new Float32Array(this.maxParticles);
    this._startColors = new Float32Array(this.maxParticles * 4);
    this._endColors = new Float32Array(this.maxParticles * 4);
    this._instanceData = new Float32Array(this.maxParticles * INSTANCE_FLOATS);
    this._rotations = new Float32Array(this.maxParticles); this._angularVelocities = new Float32Array(this.maxParticles);
    this._depths = new Float32Array(this.maxParticles); this._frames = new Uint32Array(this.maxParticles);
  }

  get activeParticles(): number { return this._count; }
  get simulationTime(): number { return this._time; }
  get revision(): number { return this._revision; }
  get instanceData(): Float32Array { return this._instanceData; }
  /** Renderer stream: legacy 8 floats followed by UV rectangle, height and padding (16 floats). */
  get renderInstanceData(): Float32Array {
    if (!this._renderInstanceData) { this._renderInstanceData = new Float32Array(this.maxParticles * 16); for (let i = 0; i < this._count; i++) this._writeInstance(i, this._ages[i]! / this._lifetimes[i]!); }
    return this._renderInstanceData;
  }

  resolveTexture(): GPUTexture | null {
    if (!this.textureSource) return this.texture;
    try { return this.textureSource.value; } catch { return null; }
  }

  emit(count: number): this {
    const requested = nonNegativeInteger(count, 'emit count', this.maxParticles);
    for (let index = 0; index < requested && this._count < this.maxParticles; index++) this._spawn();
    return this;
  }

  advance(seconds: number): this {
    if (!this.playing || !Number.isFinite(seconds) || seconds <= 0) return this;
    this._time += seconds;
    this._simulate(seconds);
    if (this.emitting && (this.loop || this._time <= this.duration)) {
      if (this._pendingBurst > 0) {
        const burst = this._pendingBurst;
        this._pendingBurst = 0;
        this.emit(burst);
      }
      this._emissionCarry += this.emissionRate * seconds;
      const count = Math.floor(this._emissionCarry + 1e-9);
      this._emissionCarry = Number.isFinite(this._emissionCarry) ? Math.max(0, this._emissionCarry - count) : 0;
      this.emit(Math.min(count, this.maxParticles - this._count));
    }
    return this;
  }

  restart(clear = true): this {
    if (clear) this.clear();
    this._time = 0;
    this._emissionCarry = 0;
    this._pendingBurst = this.burst;
    this._randomState = this._seed;
    this.playing = true;
    return this;
  }

  /** Deterministically rebuilds state without retaining per-particle history snapshots. */
  seek(seconds: number, maxSteps = 3600): this {
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('seek seconds must be finite and non-negative.');
    positiveInteger(maxSteps, 'maxSteps', 1_000_000);
    const wasPlaying = this.playing;
    this.restart(true);
    let remaining = seconds + (this.dynamics?.prewarm ?? 0);
    const step = Math.max(1 / 60, remaining / maxSteps);
    while (remaining > 1e-8) {
      const delta = Math.min(step, remaining);
      this.advance(delta);
      remaining -= delta;
    }
    this.playing = wasPlaying;
    return this;
  }

  clear(): this {
    if (this._count > 0) this._revision++;
    this._count = 0;
    return this;
  }

  override clone(): ParticleEmitter2D {
    return new ParticleEmitter2D({
      maxParticles: this.maxParticles,
      emissionRate: this.emissionRate,
      burst: this.burst,
      duration: this.duration,
      loop: this.loop,
      seed: this._seed,
      lifetime: cloneRange(this.lifetime),
      speed: cloneRange(this.speed),
      angle: cloneRange(this.angle),
      gravity: [...this.gravity],
      startSize: cloneRange(this.startSize),
      endSize: cloneRange(this.endSize),
      startColor: [...this.startColor],
      endColor: [...this.endColor],
      shape: this.shape,
      shapeSize: [...this.shapeSize],
      shapeRadius: this.shapeRadius,
      blendMode: this.blendMode,
      texture: this.texture,
      textureSource: this.textureSource,
      radial: this.radial,
      playing: this.playing,
      emitting: this.emitting,
      ...(this.dynamics ? { dynamics: this.dynamics } : {}),
    });
  }

  private _simulate(seconds: number): void {
    const gx = this.gravity[0], gy = this.gravity[1];
    let index = 0;
    while (index < this._count) {
      const age = this._ages[index]! + seconds;
      const lifetime = this._lifetimes[index]!;
      if (age >= lifetime) {
        this._remove(index);
        continue;
      }
      this._ages[index] = age;
      const offset2 = index * 2;
      const d = this.dynamics, t = d?.turbulence, x = this._positions[offset2]!, y = this._positions[offset2 + 1]!;
      const damping = Math.exp(-(d?.drag ?? 0) * seconds);
      const nx = t ? particleNoise(x * t.frequency, y * t.frequency, this._time * t.speed, t.seed) * t.strength[0] : 0;
      const ny = t ? particleNoise(x * t.frequency + 37, y * t.frequency - 19, this._time * t.speed, t.seed ^ 0x6d2b79f5) * t.strength[1] : 0;
      const vx = (this._velocities[offset2]! + (gx + nx) * seconds) * damping;
      const vy = (this._velocities[offset2 + 1]! + (gy + ny) * seconds) * damping;
      this._velocities[offset2] = vx;
      this._velocities[offset2 + 1] = vy;
      this._positions[offset2] = this._positions[offset2]! + vx * seconds;
      this._positions[offset2 + 1] = this._positions[offset2 + 1]! + vy * seconds;
      this._rotations[index] = (this._rotations[index]! + this._angularVelocities[index]! * seconds) % (Math.PI * 2);
      this._writeInstance(index, this._ages[index]! / lifetime);
      index++;
    }
    this._revision++;
  }

  private _spawn(): void {
    const index = this._count++;
    const offset2 = index * 2;
    const position = this._spawnPosition();
    this._positions[offset2] = position[0];
    this._positions[offset2 + 1] = position[1];
    const noise = this.dynamics?.initialDirectionNoise;
    const angle = sample(this.angle, () => this._random()) + (noise ? noise.amplitude * particleNoise((this._time + sample(noise.phase, () => this._random())) * noise.frequency, 0, 0, noise.seed) : 0);
    const speed = sample(this.speed, () => this._random());
    this._velocities[offset2] = Math.cos(angle) * speed;
    this._velocities[offset2 + 1] = Math.sin(angle) * speed;
    this._ages[index] = 0;
    this._lifetimes[index] = sample(this.lifetime, () => this._random());
    this._startSizes[index] = sample(this.startSize, () => this._random());
    this._endSizes[index] = sample(this.endSize, () => this._random());
    this._startColors.set(this.startColor, index * 4);
    this._endColors.set(this.endColor, index * 4);
    const d = this.dynamics;
    this._rotations[index] = d?.rotation ? sample(d.rotation, () => this._random()) % (Math.PI * 2) : 0;
    this._angularVelocities[index] = d?.angularVelocity ? sample(d.angularVelocity, () => this._random()) : 0;
    this._depths[index] = d?.depth ? sample(d.depth.range, () => this._random()) : 0;
    this._frames[index] = d?.flipbook && (d.flipbook.mode === 'random-frame' || d.flipbook.randomStart) ? Math.floor(this._random() * d.flipbook.frames) : 0;
    if (d?.colorMin && d.colorMax) for (let channel = 0; channel < 4; channel++) {
      const factor = d.colorMin[channel]! + (d.colorMax[channel]! - d.colorMin[channel]!) * this._random();
      this._startColors[index * 4 + channel] = this._startColors[index * 4 + channel]! * factor; this._endColors[index * 4 + channel] = this._endColors[index * 4 + channel]! * factor;
    }
    this._writeInstance(index, 0);
    this._revision++;
  }

  private _spawnPosition(): [number, number] {
    if (this.shape === 'box') return [(this._random() - 0.5) * this.shapeSize[0], (this._random() - 0.5) * this.shapeSize[1]];
    if (this.shape === 'circle') {
      const angle = this._random() * Math.PI * 2;
      const radius = Math.sqrt(this._random()) * this.shapeRadius;
      return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    }
    return [0, 0];
  }

  private _writeInstance(index: number, progress: number): void {
    const source2 = index * 2;
    const source4 = index * 4;
    const target = index * INSTANCE_FLOATS;
    const t = Math.min(1, Math.max(0, progress));
    const d = this.dynamics, projection = d?.depth ? d.depth.distance / (d.depth.distance + this._depths[index]!) : 1;
    this._instanceData[target] = this._positions[source2]! * projection;
    this._instanceData[target + 1] = this._positions[source2 + 1]! * projection;
    this._instanceData[target + 2] = mix(this._startSizes[index]!, this._endSizes[index]!, t) * sampleParticleCurve(d?.sizeOverLife, t, 1) * projection;
    const velocityRotation = Math.atan2(this._velocities[source2 + 1]!, this._velocities[source2]!);
    this._instanceData[target + 3] = d ? (d.trail || d.alignToVelocity ? velocityRotation - (d.trail?.axis === 'y' ? Math.PI / 2 : 0) : 0) + this._rotations[index]! : velocityRotation;
    for (let channel = 0; channel < 4; channel++) {
      this._instanceData[target + 4 + channel] = mix(this._startColors[source4 + channel]!, this._endColors[source4 + channel]!, t) * sampleParticleCurve(d?.colorOverLife, t, 1, 5, channel + 1)
        * (channel === 3 ? sampleParticleCurve(d?.opacityOverLife, t, 1) : 1);
    }
    const render = this._renderInstanceData;
    if (render) {
      const at = index * 16;
      for (let channel = 0; channel < 8; channel++) render[at + channel] = this._instanceData[target + channel]!;
      const f = d?.flipbook;
      const phase = f ? this._frames[index]! + (f.mode === 'lifetime' ? Math.min(f.frames - 1, t * f.frames) : f.mode === 'random-frame' ? 0 : this._ages[index]! * f.fps) : 0;
      const frame = f ? Math.floor(phase) % f.frames : 0;
      const next = f ? (f.mode === 'loop' ? (frame + 1) % f.frames : Math.min(frame + 1, f.frames - 1)) : 0;
      render[at + 8] = f ? frame % f.columns / f.columns : 0; render[at + 9] = f ? Math.floor(frame / f.columns) / f.rows : 0;
      render[at + 10] = f ? 1 / f.columns : 1; render[at + 11] = f ? 1 / f.rows : 1; render[at + 12] = render[at + 2]!;
      render[at + 13] = f ? next % f.columns / f.columns : 0; render[at + 14] = f ? Math.floor(next / f.columns) / f.rows : 0;
      render[at + 15] = f?.blend && f.mode !== 'random-frame' ? phase - Math.floor(phase) : 0;
      render[at + 2] = render[at + 2]! * (d?.aspectRatio ?? 1);
      if (d?.trail) { const axis = d.trail.axis === 'y' ? 12 : 2; render[at + axis] = render[at + axis]! + Math.min(d.trail.maxLength, Math.hypot(this._velocities[source2]!, this._velocities[source2 + 1]!) * d.trail.seconds) * projection; }
    }
  }

  private _remove(index: number): void {
    const last = --this._count;
    if (index === last) return;
    copyStride(this._positions, last, index, 2);
    copyStride(this._velocities, last, index, 2);
    this._ages[index] = this._ages[last]!;
    this._lifetimes[index] = this._lifetimes[last]!;
    this._startSizes[index] = this._startSizes[last]!;
    this._endSizes[index] = this._endSizes[last]!;
    this._rotations[index] = this._rotations[last]!; this._angularVelocities[index] = this._angularVelocities[last]!;
    this._depths[index] = this._depths[last]!; this._frames[index] = this._frames[last]!;
    copyStride(this._startColors, last, index, 4);
    copyStride(this._endColors, last, index, 4);
    copyStride(this._instanceData, last, index, INSTANCE_FLOATS);
    if (this._renderInstanceData) copyStride(this._renderInstanceData, last, index, 16);
  }

  private _random(): number {
    let value = this._randomState;
    value ^= value << 13; value ^= value >>> 17; value ^= value << 5;
    this._randomState = value >>> 0;
    return this._randomState / 0x1_0000_0000;
  }
}

function sample(value: ParticleScalarRange, random: () => number): number {
  return typeof value === 'number' ? value : value[0] + (value[1] - value[0]) * random();
}
function mix(a: number, b: number, t: number): number { return a + (b - a) * t; }
function copyStride(array: Float32Array, source: number, target: number, stride: number): void {
  for (let index = 0; index < stride; index++) array[target * stride + index] = array[source * stride + index]!;
}
function cloneRange(value: ParticleScalarRange): ParticleScalarRange { return typeof value === 'number' ? value : [value[0], value[1]]; }
function normalizeSeed(value: number): number {
  if (!Number.isSafeInteger(value)) throw new RangeError('seed must be a safe integer.');
  return (value >>> 0) || 1;
}
function positiveInteger(value: number, label: string, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new RangeError(`${label} must be an integer in [1, ${maximum}].`);
  return value;
}
function nonNegativeInteger(value: number, label: string, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw new RangeError(`${label} must be an integer in [0, ${maximum}].`);
  return value;
}
function nonNegative(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${label} must be finite and non-negative.`);
  return value;
}
function positive(value: number, label: string, allowInfinity = false): number {
  if ((allowInfinity && value === Number.POSITIVE_INFINITY) || (Number.isFinite(value) && value > 0)) return value;
  throw new RangeError(`${label} must be positive${allowInfinity ? ' or Infinity' : ''}.`);
}
function range(value: ParticleScalarRange, label: string, minimum = -Infinity): ParticleScalarRange {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < minimum) throw new RangeError(`${label} is outside its supported range.`);
    return value;
  }
  if (value.length !== 2 || !Number.isFinite(value[0]) || !Number.isFinite(value[1]) || value[0] < minimum || value[1] < value[0]) {
    throw new RangeError(`${label} range must be finite, ascending, and above ${minimum}.`);
  }
  return Object.freeze([value[0], value[1]] as [number, number]);
}
function vec2(value: readonly [number, number], label: string, minimum = -Infinity): [number, number] {
  if (value.length !== 2 || value.some(entry => !Number.isFinite(entry) || entry < minimum)) throw new RangeError(`${label} must contain two supported finite numbers.`);
  return [value[0], value[1]];
}
function color(value: ParticleColor, label: string): ParticleColor {
  if (value.length !== 4 || value.some(entry => !Number.isFinite(entry) || entry < 0 || entry > 1)) throw new RangeError(`${label} must be RGBA in [0, 1].`);
  return Object.freeze([value[0], value[1], value[2], value[3]]);
}
function enumValue<const T extends readonly string[]>(value: string, values: T, label: string): T[number] {
  if (!values.includes(value)) throw new RangeError(`${label} must be one of ${values.join(', ')}.`);
  return value as T[number];
}
