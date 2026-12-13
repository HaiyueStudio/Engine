import type { AnimationParticle2DComponent } from '@haiyue/animation-spec';
import { ParticleEmitter2D, type ParticleEmitter2DOptions } from '@haiyue/engine/components';

/** Single runtime mapping from screen-y-down HYA data to the engine's y-up emitter. */
export function particle2DDescriptorToEmitterOptions(
  component: Readonly<AnimationParticle2DComponent>,
): ParticleEmitter2DOptions {
  return {
    maxParticles: component.maxParticles,
    emissionRate: component.emissionRate,
    burst: component.burst ?? 0,
    duration: component.duration ?? Number.POSITIVE_INFINITY,
    loop: component.loop ?? true,
    seed: component.seed ?? 1,
    lifetime: component.lifetime,
    speed: component.speed,
    angle: [-component.angle[1], -component.angle[0]],
    gravity: [component.gravity?.[0] ?? 0, -(component.gravity?.[1] ?? 20)],
    startSize: component.startSize,
    endSize: component.endSize,
    startColor: component.startColor,
    endColor: component.endColor,
    shape: component.shape ?? 'point',
    shapeSize: component.shapeSize ?? [0, 0],
    shapeRadius: component.shapeRadius ?? 0,
    blendMode: component.blendMode ?? 'normal',
    radial: component.radial ?? true,
    ...(component.dynamics ? { dynamics: {
      ...component.dynamics,
      ...(component.dynamics.initialDirectionNoise ? { initialDirectionNoise: { ...component.dynamics.initialDirectionNoise, amplitude: -component.dynamics.initialDirectionNoise.amplitude } } : {}),
      ...(component.dynamics.rotation ? { rotation: [-component.dynamics.rotation[1], -component.dynamics.rotation[0]] as const } : {}),
      ...(component.dynamics.angularVelocity ? { angularVelocity: [-component.dynamics.angularVelocity[1], -component.dynamics.angularVelocity[0]] as const } : {}),
    } } : {}),
  };
}

export function createParticle2DEmitter(
  component: Readonly<AnimationParticle2DComponent>,
): ParticleEmitter2D {
  return new TimelineParticleEmitter(particle2DDescriptorToEmitterOptions(component));
}

/** Ordinary HYA playback owns the clock; state-machine emitters keep independent simulation. */
export function applyParticle2DTimeline(emitter: ParticleEmitter2D, time: number, playing: boolean, seek: boolean, stepBudget: number): void {
  (emitter as TimelineParticleEmitter).applyTimeline(time, playing, seek, stepBudget);
}

class TimelineParticleEmitter extends ParticleEmitter2D {
  private timeline = false;
  private rebuilding = false;
  private time = Number.NaN;

  override advance(seconds: number): this {
    return this.timeline && !this.rebuilding ? this : super.advance(seconds);
  }

  override seek(seconds: number, maxSteps = 3600): this {
    this.rebuilding = true;
    try { return super.seek(seconds, maxSteps); }
    finally { this.rebuilding = false; }
  }

  applyTimeline(time: number, playing: boolean, seek: boolean, stepBudget: number): void {
    this.timeline = true;
    const delta = Math.max(0, time - this.time);
    if (seek || !Number.isFinite(this.time) || time < this.time) {
      this.seek(time, Math.min(3600, stepBudget));
    } else if (delta > 0) {
      // Preserve elapsed time. Very large gaps use coarser steps instead of unbounded catch-up work.
      const steps = Math.min(120, stepBudget, Math.max(1, Math.ceil(delta * 60 - 1e-8)));
      this.playing = true;
      for (let step = 0; step < steps; step++) super.advance(delta / steps);
    }
    this.time = time;
    this.playing = playing;
  }
}
