import { EngineError, EngineErrorCode } from '@haiyue/engine/core';
import { createCamera2DController } from './Camera2DController.js';
import type { Camera2DControllerOptions } from './types.js';
import type { Point, Rect } from './follow.js';

export interface CameraShot2D {
  readonly id: string;
  readonly priority: number;
  readonly durationMs: number;
  readonly target: () => Point;
  /** World-space trigger tested against the follow target. */
  readonly area?: Rect;
  readonly enabled?: () => boolean;
}

/** Resolves shot priority on the caller's clock. Equal priorities use declaration order. */
export function createCamera2DDirector(options: Pick<Camera2DControllerOptions, 'camera' | 'target' | 'bounds'> & {
  readonly shots: readonly CameraShot2D[];
}) {
  const invalid = (message: string) => new EngineError(EngineErrorCode.GameplayInvalidInput, message);
  const shots = [...options.shots].sort((a, b) => b.priority - a.priority);
  const ids = new Set<string>();
  for (const shot of shots) {
    if (!shot.id || ids.has(shot.id) || !Number.isFinite(shot.priority) || !Number.isFinite(shot.durationMs) ||
      shot.durationMs < 0 || typeof shot.target !== 'function') throw invalid('Invalid camera shot.');
    const rect = shot.area;
    if (rect && (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0))
      throw invalid('Invalid camera shot trigger rectangle.');
    ids.add(shot.id);
  }
  let active: CameraShot2D | undefined;
  let start: Point = [0, 0], elapsed = 0, duration = 0, delta = 0;
  let followTarget: typeof options.target | undefined = options.target;
  function sample(): Point {
    const follow = followTarget!();
    if (!follow.every(Number.isFinite)) throw invalid('Invalid camera follow target.');
    const next = shots.find(shot => {
      const r = shot.area;
      return (!r || follow[0] >= r.x && follow[0] < r.x + r.width && follow[1] >= r.y && follow[1] < r.y + r.height)
        && (shot.enabled?.() ?? true);
    });
    const destination = next ? next.target() : follow;
    if (!destination.every(Number.isFinite)) throw invalid('Invalid camera shot target.');
    if (active !== next) {
      duration = next?.durationMs ?? active?.durationMs ?? 0;
      start = controller.state.position;
      elapsed = 0;
      active = next;
    }
    elapsed = Math.min(duration, elapsed + delta);
    if (!duration || elapsed === duration) return destination;
    const t = elapsed / duration, weight = t * t * (3 - 2 * t);
    return [start[0] + (destination[0] - start[0]) * weight, start[1] + (destination[1] - start[1]) * weight];
  }
  const controller = createCamera2DController({ ...options, target: sample, damping: 0 });
  return {
    get activeShot() { return active?.id ?? null; },
    get state() { return controller.state; },
    update(deltaMs: number) { delta = deltaMs; controller.update(deltaMs); },
    reset() { delta = Infinity; controller.reset(); },
    shake: controller.shake.bind(controller),
    dispose() {
      controller.dispose();
      active = undefined;
      shots.length = 0;
      followTarget = undefined;
    },
  };
}
