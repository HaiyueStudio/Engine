import type { AnimationOutlineFont } from './AnimationTextRasterizer.js';
import { extendedPairAdvance } from './AnimationPairPosition.js';

let parserLoad: Promise<typeof import('opentype.js')> | undefined;
const parsedFonts = new WeakMap<ArrayBuffer, AnimationOutlineFont | undefined>();

// opentype.js exposes the default outlines even when a different instance
// was requested. Only defer to the installed face for an actual wght change.
export function variableFontWeight(data: ArrayBuffer, weight: number | string): number | undefined {
  const requested = weight === 'bold' ? 700 : weight === 'normal' ? 400 : Number(weight);
  if (!Number.isFinite(requested) || data.byteLength < 12) return;
  const view = new DataView(data);
  const signature = view.getUint32(0);
  if (signature !== 0x00010000 && signature !== 0x4f54544f) return; // TrueType / OTTO
  const count = view.getUint16(4);
  if (12 + count * 16 > data.byteLength) return;
  for (let i = 0; i < count; i++) {
    const record = 12 + i * 16;
    if (view.getUint32(record) !== 0x66766172) continue; // fvar
    const start = view.getUint32(record + 8), size = view.getUint32(record + 12);
    if (size < 16 || start + size > data.byteLength || view.getUint16(start) !== 1) return;
    const offset = view.getUint16(start + 4), axes = view.getUint16(start + 8), stride = view.getUint16(start + 10);
    if (offset < 16 || stride < 20 || offset + axes * stride > size) return;
    for (let j = 0; j < axes; j++) {
      const axis = start + offset + j * stride;
      if (view.getUint32(axis) !== 0x77676874) continue; // wght
      const min = view.getInt32(axis + 4) / 65536, base = view.getInt32(axis + 8) / 65536;
      const max = view.getInt32(axis + 12) / 65536;
      if (min > base || base > max) return;
      const selected = Math.max(min, Math.min(max, requested));
      return selected === base ? undefined : selected;
    }
    return;
  }
}

/** Private font preparation step; importing an animation never loads the parser. */
export async function loadAnimationOutlineFont(data: ArrayBuffer): Promise<AnimationOutlineFont | undefined> {
  if (parsedFonts.has(data)) return parsedFonts.get(data);
  const parser = await (parserLoad ??= import('opentype.js').catch(error => {
    // Let a later resource request retry; never hide chunk/network failures as
    // an unsupported font container or repeatedly retry a failed resource.
    parserLoad = undefined;
    throw error;
  }));
  // Concurrent font descriptors may share the same asset buffer.
  if (parsedFonts.has(data)) return parsedFonts.get(data);
  let font: AnimationOutlineFont | undefined;
  try {
    const parsed = parser.parse(data);
    font = parsed;
    const position = (parsed as unknown as {position?: {
      getDefaultScriptName(): string;
      getFeatureTable(script:string,language:undefined,tag:string): {lookupListIndexes:number[]}|undefined;
    }}).position;
    const feature = position?.getFeatureTable(position.getDefaultScriptName(),undefined,'kern');
    if (feature) {
      const advance = extendedPairAdvance(data,feature.lookupListIndexes);
      if (advance) Object.assign(parsed,{extendedPairAdvance:advance});
    }
  } catch {
    // FontFace has already accepted the font. Preserve Canvas shaping for
    // containers unsupported by opentype.js (including WOFF2).
  }
  parsedFonts.set(data, font);
  return font;
}
