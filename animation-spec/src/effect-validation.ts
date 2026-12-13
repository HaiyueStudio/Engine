import { AnimationFormatError } from './errors';

/** Shared bounded descriptor reader; neither shader strings nor unknown fields are accepted. */
export class EffectValidator {
  constructor(private readonly path: string) {}
  fail(field: string): never { throw new AnimationFormatError('E_ANIMATION_INVALID_FORMAT', 'Invalid effect descriptor: ' + field, this.path + '.' + field); }
  record(value: unknown, fields?: readonly string[], field = 'object'): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) this.fail(field);
    const record = value as Record<string, unknown>;
    if (fields) for (const key of Object.keys(record)) if (!fields.includes(key)) this.fail(field + '.' + key);
    return record;
  }
  number(value: unknown, min: number, max: number, field: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) this.fail(field);
    return value as number;
  }
  vector(value: unknown, count: number, min: number, max: number, field: string): readonly number[] {
    if (!Array.isArray(value) || value.length !== count) this.fail(field);
    return Object.freeze((value as unknown[]).map(item => this.number(item, min, max, field)));
  }
}
