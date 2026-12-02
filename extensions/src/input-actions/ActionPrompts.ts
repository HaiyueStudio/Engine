import type { InputActionMap } from '@haiyue/engine/input';
import type { InputBindingSample } from './types.js';

export interface ActionPrompt {
  readonly control: string;
  readonly label: string;
  readonly icon?: string;
}

/** One instance per player. Feed the same samples already used by the input router. */
export class ActionPrompts {
  private gamepad = false;
  private standard = false;
  private readonly held = new Set<number>();

  constructor(private readonly map: InputActionMap, private readonly gamepadIndex: number,
    private readonly skin?: (control: string, label: string) => ActionPrompt) {
    if (!Number.isSafeInteger(gamepadIndex) || gamepadIndex < 0) throw new RangeError('Invalid gamepad index.');
  }

  /** Returns true when a displayed prompt may need refreshing. */
  observe(sample: InputBindingSample, standardMapping = false): boolean {
    const previous = this.gamepad;
    const layout = this.standard;
    if (sample.device !== 'gamepad') {
      if (sample.down) this.gamepad = false;
    } else if (sample.index === this.gamepadIndex) {
      const pad = sample.snapshot;
      if (!pad.connected) {
        this.held.clear();
        this.gamepad = false;
      } else {
        this.standard = standardMapping;
        const edge = (id: number, strength: number) => {
          if (strength <= 0.25) this.held.delete(id);
          else if (strength >= 0.55 && !this.held.has(id)) {
            this.held.add(id);
            this.gamepad = true;
          }
        };
        pad.buttons.forEach((b, i) => edge(i, b.pressed ? 1 : b.value));
        pad.axes.forEach((v, i) => { edge(-1 - i * 2, v); edge(-2 - i * 2, -v); });
      }
    }
    return previous !== this.gamepad || (this.gamepad && layout !== this.standard);
  }

  forAction(action: string): readonly ActionPrompt[] {
    const binding = this.map.toJSON()[action];
    if (!binding) return [];
    const prompts = new Map<string, ActionPrompt>();
    const add = (control: string, label: string) => {
      if (!prompts.has(control)) prompts.set(control, this.skin?.(control, label) ?? { control, label });
    };
    if (this.gamepad) {
      const names = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Home'];
      for (const i of binding.gamepadButtons ?? []) add('button:' + i, (this.standard && names[i]) || 'Button ' + i);
      for (const axis of binding.gamepadAxes ?? []) {
        const direction = axis.direction ?? 'both';
        add('axis:' + axis.axis + ':' + direction, 'Axis ' + axis.axis + (direction === 'both' ? '' : direction === 'negative' ? ' −' : ' +'));
      }
    } else {
      const key = (code: string) => add('key:' + code, code.replace(/^(?:Key|Digit)(?=.$)/u, ''));
      binding.keys?.forEach(key);
      binding.keyboardAxes?.forEach(axis => { axis.negative.forEach(key); axis.positive.forEach(key); });
      binding.pointerButtons?.forEach(i => add('pointer:' + i, 'Mouse ' + (i + 1)));
    }
    return [...prompts.values()];
  }
}
