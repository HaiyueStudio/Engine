import type {IEngine, RenderCommandContext} from '@haiyue/engine/extension-authoring';
import type {AnimationVisual2D} from './AnimationVisual2D';
import {rectCoverageBounds} from './AnimationRectCoverage.js';

// Reading a color attachment is only meaningful when we own the pass, can
// store its samples, and can identify the very same texture and view.
export function readablePaintTarget(engine: IEngine, context: RenderCommandContext): GPUTexture | null {
  const view = context.view, target = view?.target ?? engine.renderTarget;
  if (context.passEncoder || !context.descriptor || (view?.sampleCount ?? engine.msaaSamples) !== 1 ||
      (target.format !== 'bgra8unorm' && target.format !== 'rgba8unorm')) return null;
  const attachments = context.descriptor.colorAttachments;
  if (!Array.isArray(attachments)) return null;
  const attachment = attachments[0];
  if (attachments.length !== 1 || !attachment || attachment.resolveTarget || attachment.view !== target.getOutputView()) return null;
  const surface = target as typeof target & {readonly colorTexture?: GPUTexture; readonly context?: GPUCanvasContext | null};
  const texture = surface.colorTexture ??
    (surface === engine.renderTarget && surface.context === engine.context ? surface.context?.getCurrentTexture() : undefined);
  return texture && texture.format === target.format && texture.sampleCount === 1 &&
    texture.width === target.width && texture.height === target.height && (texture.usage & GPUTextureUsage.COPY_SRC)
    ? texture : null;
}

export function needsPaintBackdrop(visual: AnimationVisual2D): boolean {
  if ((!visual.ditherPaint && !visual.paintBlend) || visual.effects.length || visual.blendMode !== 'normal' || visual.compositeLayers.length >= 8)
    return false;
  // Each output sample must receive at most one fragment in this draw. The
  // four-corner coverage mesh is the inverse projection of a screen rectangle.
  if (visual.paintBlend || rectCoverageBounds(visual.geometry)) return true;
  const {positions,indices} = visual.geometry;
  if (positions.length !== 8 || indices?.length !== 6 || !visual.uvs || visual.textureAlphaMode !== 'premultiplied') return false;
  const [a,b,c,d,e,f] = indices;
  // The two triangles share an oppositely traversed diagonal. Check the
  // opposite vertices lie on different sides after an affine projection.
  if (a !== d || c !== e || a === undefined || b === undefined || c === undefined || f === undefined) return false;
  const side = (i: number) => (positions[2*c]! - positions[2*a]!) * (positions[2*i+1]! - positions[2*a+1]!) -
    (positions[2*c+1]! - positions[2*a+1]!) * (positions[2*i]! - positions[2*a]!);
  return side(b)*side(f) < 0;
}

export type PaintRect = readonly [left: number, top: number, right: number, bottom: number];

export function paintCopyRect(visual: AnimationVisual2D, model: Float32Array, camera: Float32Array,
  view: RenderCommandContext['view'], target: GPUTexture): PaintRect {
  const viewport = view?.viewport, vx = viewport?.x ?? 0, vy = viewport?.y ?? 0;
  const vw = viewport?.width ?? target.width, vh = viewport?.height ?? target.height;
  const scissor = view?.scissor;
  const clip: PaintRect = [Math.max(0,scissor?.x ?? 0), Math.max(0,scissor?.y ?? 0),
    Math.min(target.width, scissor ? scissor.x + scissor.width : target.width),
    Math.min(target.height, scissor ? scissor.y + scissor.height : target.height)];
  // The vertex shader may expand a sheared analytical rectangle beyond its
  // projected corners. In that case copy the whole scissor conservatively.
  const coefficient = (col: number, row: number) =>
    camera[row]! * model[col]! + camera[row+4]! * model[col+1]! +
    camera[row+8]! * model[col+2]! + camera[row+12]! * model[col+3]!;
  if (coefficient(0,3) || coefficient(4,3) || coefficient(12,3) !== 1 ||
      (visual.rectAntialias && (coefficient(0,1) || coefficient(4,0)))) return clip;
  const ax = coefficient(0,0), bx = coefficient(4,0), cx = coefficient(12,0);
  const ay = coefficient(0,1), by = coefficient(4,1), cy = coefficient(12,1);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const positions = visual.geometry.positions;
  if (positions.length > 256) return clip;
  for (let i = 0; i < positions.length; i += 2) {
    const x = positions[i]!, y = positions[i+1]!;
    const px = vx + (ax*x + bx*y + cx + 1)*vw/2, py = vy + (1 - ay*x - by*y - cy)*vh/2;
    left = Math.min(left, px); top = Math.min(top, py);
    right = Math.max(right, px); bottom = Math.max(bottom, py);
  }
  if (!Number.isFinite(left + top + right + bottom)) return clip;
  return [Math.max(clip[0],Math.floor(left)-2), Math.max(clip[1],Math.floor(top)-2),
    Math.min(clip[2],Math.ceil(right)+2), Math.min(clip[3],Math.ceil(bottom)+2)];
}

function intersects(a: PaintRect, b: PaintRect): boolean {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}

// A reader needs a later pass than every overlapping write. Fixed-function
// blending can follow those writes in the same pass. Compare the actual
// bounds: neighboring inventory slots can be separated by only a few pixels.
export function planPaintBatches<T extends {bounds?: PaintRect; readBackdrop: boolean}>(
  entries: readonly T[],
): readonly (readonly T[])[] {
  if (!entries.some(entry => entry.readBackdrop)) return [entries];
  const batches: T[][] = [];
  // Limit the lookback for large artboards. A chunk boundary is an ordered
  // pass boundary, so this also bounds scratch space and scheduling time.
  for (let start = 0; start < entries.length; start += 256) {
    const first = batches.length, end = Math.min(entries.length,start+256);
    for (let i = start; i < end; i++) {
      const entry = entries[i]!, bounds = entry.bounds!;
      let level = first;
      if (bounds[0] < bounds[2] && bounds[1] < bounds[3]) {
        for (let j = batches.length-1; j >= first; j--) {
          if (batches[j]!.some(earlier => intersects(earlier.bounds!,bounds))) {
            level = j + Number(entry.readBackdrop);
            break;
          }
        }
      }
      (batches[level] ??= []).push(entry);
    }
  }
  return batches;
}
