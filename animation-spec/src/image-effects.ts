import { EffectValidator } from './effect-validation';
export const HYA_IMAGE_EFFECTS_EXTENSION_ID = 'org.haiyue.image-effects@1' as const;
export type HyaImageEffect =
  | Readonly<{ kind: 'local-contrast'; strength: number; radius: number; sigma?: number; downsample?: number }>
  | Readonly<{ kind: 'bloom'; strength: number; threshold: number; radius: number; sigma?: number; downsample?: number; saturation?: number; response?: 'normalized' | 'multiply' }>
  | Readonly<{ kind: 'displacement'; normal: string; mask?: string; strength: number; normalScale: readonly [number, number]; secondaryScale: number; flow1: readonly [number, number]; flow2: readonly [number, number] }>;
/** Content is processed before particle overlays; composition includes the completed canvas. */
export interface HyaImageEffects {
  readonly version: 1;
  readonly content: readonly HyaImageEffect[];
  readonly composition: readonly HyaImageEffect[];
}
export function parseHyaImageEffects(value: unknown, path = '$.extensions.org.haiyue.image-effects@1'): HyaImageEffects {
  const check = new EffectValidator(path), root = check.record(value, ['version', 'content', 'composition']);
  if (root.version !== 1) check.fail('version');
  const effect = (input: unknown): HyaImageEffect => {
    const e = check.record(input), kind = e.kind;
    const displacement = kind === 'displacement', bloom = kind === 'bloom';
    if (!displacement && !bloom && kind !== 'local-contrast') check.fail('kind');
    check.record(e, displacement ? ['kind', 'normal', 'mask', 'strength', 'normalScale', 'secondaryScale', 'flow1', 'flow2'] : ['kind', 'strength', 'radius', 'sigma', 'downsample', ...(bloom ? ['threshold', 'saturation', 'response'] : [])]);
    check.number(e.strength, 0, displacement ? .25 : 8, 'strength');
    const output = { ...e };
    if (displacement) {
      for (const key of ['normal', ...(e.mask === undefined ? [] : ['mask'])]) if (typeof e[key] !== 'string' || !e[key].length || e[key].length > 256) check.fail(key);
      for (const key of ['normalScale', 'flow1', 'flow2']) output[key] = check.vector(e[key], 2, -10000, 10000, key);
      check.number(e.secondaryScale, .001, 100, 'secondaryScale');
    } else {
      check.number(e.radius, 0, 128, 'radius');
      if (bloom) check.number(e.threshold, 0, 1, 'threshold');
      if (e.sigma !== undefined) check.number(e.sigma, .01, 128, 'sigma');
      if (e.downsample !== undefined && !Number.isInteger(check.number(e.downsample, 1, 8, 'downsample'))) check.fail('downsample');
      if (e.saturation !== undefined) check.number(e.saturation, 0, 2, 'saturation');
      if (e.response !== undefined && e.response !== 'normalized' && e.response !== 'multiply') check.fail('response');
    }
    return Object.freeze(output) as unknown as HyaImageEffect;
  };
  const stage = (v: unknown, name: string) => {
    if (v === undefined) return Object.freeze([]);
    if (!Array.isArray(v) || v.length > 8) check.fail(name);
    return Object.freeze((v as unknown[]).map(effect));
  };
  return Object.freeze({ version: 1, content: stage(root.content, 'content'), composition: stage(root.composition, 'composition') });
}
