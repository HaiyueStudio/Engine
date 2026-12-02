import type { StandardGamepadSnapshot } from './InputActionMap';

export interface GamepadRumbleOptions {
  /** Duration in milliseconds. */
  readonly duration: number;
  /** Low-frequency motor, 0–1. Defaults to 1. */
  readonly strongMagnitude?: number;
  /** High-frequency motor, 0–1. Defaults to 0. */
  readonly weakMagnitude?: number;
}

type Motor = GamepadHapticActuator & { readonly effects?: readonly string[] };
export type BrowserGamepad = StandardGamepadSnapshot & { readonly vibrationActuator?: Motor | null };

async function resetMotor(motor: Motor | null): Promise<boolean> {
  try { return await motor?.reset() === 'complete'; } catch { return false; }
}

/** Output is independent of deterministic input snapshots and tick sampling. */
export class GamepadRumble {
  private readonly active = new Map<number, { motor: Motor }>();

  constructor(private readonly lookup: (index: number) => Motor | null) {}

  async play(index: number, { duration, strongMagnitude = 1, weakMagnitude = 0 }: GamepadRumbleOptions): Promise<boolean> {
    if (!Number.isFinite(duration) || duration < 0 ||
        ![strongMagnitude, weakMagnitude].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) return false;
    const motor = this.lookup(index);
    if (!motor || typeof motor.playEffect !== 'function' || (motor.effects && !motor.effects.includes('dual-rumble'))) return false;
    const previous = this.active.get(index);
    if (previous && previous.motor !== motor) this.cancel(index);
    const request = { motor };
    this.active.set(index, request);
    try {
      const result = await motor.playEffect('dual-rumble', { duration, strongMagnitude, weakMagnitude });
      return result === 'complete' && this.active.get(index) === request;
    } catch {
      return false;
    } finally {
      if (this.active.get(index) === request) this.active.delete(index);
    }
  }

  stop(index: number): Promise<boolean> {
    const motor = this.active.get(index)?.motor ?? this.lookup(index);
    this.active.delete(index);
    return resetMotor(motor);
  }

  cancel(index: number): void {
    if (this.active.has(index)) void this.stop(index);
  }

  cancelAll(): void {
    for (const index of this.active.keys()) this.cancel(index);
  }
}
