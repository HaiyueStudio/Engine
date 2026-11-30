import { EngineError, EngineErrorCode } from '@haiyue/engine/core';

import type { LightField2D, LightLayerBounds } from '../lighting2d';

type Point = LightField2D['lights'][number]['position'];
type Rgb = LightField2D['ambient'];
function invalid(message: string): never {
  throw new EngineError(EngineErrorCode.GameplayInvalidInput, message);
}
const mask = (value = 0xffffffff) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
const point = (value: Point) => value.length === 2 && value.every(Number.isFinite);
const color = (value: Rgb) => value.length === 3 && value.every(n => Number.isFinite(n) && n >= 0 && n <= 1);

function validateBounds(b: LightLayerBounds): void {
  if (![b.x,b.y,b.width,b.height].every(Number.isFinite) || b.width <= 0 || b.height <= 0 ||
      ![b.columns,b.rows].every(n => Number.isInteger(n) && n > 0 && n <= 2048) ||
      b.columns * b.rows > 1048576 || !mask(b.mask)) invalid('Invalid 2D lightmap bounds or resolution.');
}

// Rasterize the actual polygon and its shadow into scanline spans. Concave blockers
// work because the shadow is the union of the polygon and all extruded edges.
function fillPolygon(points: readonly Point[], blocked: Uint8Array, width: number, height: number) {
  const ys = points.map(p => p[1]);
  const last = Math.min(height, Math.ceil(Math.max(...ys) - .5));
  const cuts: number[] = [];
  for (let row = Math.max(0, Math.ceil(Math.min(...ys) - .5)); row < last; row++) {
    const y = row + .5;
    cuts.length = 0;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[j]!, b = points[i]!;
      if ((a[1] > y) !== (b[1] > y)) cuts.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
    }
    cuts.sort((a,b) => a-b);
    for (let i = 0; i+1 < cuts.length; i+=2) {
      const start = Math.max(0, Math.ceil(cuts[i]! - .5)), end = Math.min(width, Math.ceil(cuts[i+1]! - .5));
      if (start < end) blocked.fill(1, row*width+start, row*width+end);
    }
  }
}

export function bakeLightField(b: LightLayerBounds, field: LightField2D): Uint8Array<ArrayBuffer> {
  validateBounds(b);
  if (!color(field.ambient) || field.lights.length > 64 || field.occluders.length > 256)
    invalid('Invalid ambient color or 2D lighting limits.');
  for (const light of field.lights)
    if (!point(light.position) || !Number.isFinite(light.radius) || light.radius <= 0 || !color(light.color) || !mask(light.mask))
      invalid('Invalid point light.');
  for (const wall of field.occluders)
    if (!mask(wall.mask) || wall.polygon.length < 3 || wall.polygon.length > 128 || !wall.polygon.every(point))
      invalid('Expected an occluder with 3..128 finite vertices.');
  const {columns, rows} = b, sx = columns/b.width, sy = rows/b.height;
  const rgba = new Uint8Array(columns*rows*4);
  const ambient = [...field.ambient.map(c => Math.round(c*255)), 255];
  for (let i = 0; i < rgba.length; i+=4) rgba.set(ambient,i);
  const blocked = new Uint8Array(columns*rows);
  const pixel = (x: number, y: number): Point => [(x-b.x)*sx,(y-b.y)*sy];
  for (const light of field.lights) {
    const channels = (light.mask ?? -1) & (b.mask ?? -1);
    if (!channels) continue;
    const [lx,ly] = light.position, r = light.radius;
    blocked.fill(0);
    for (const wall of field.occluders) {
      if (!(channels & (wall.mask ?? -1))) continue;
      const polygon = wall.polygon;
      fillPolygon(polygon.map(p=>pixel(...p)), blocked, columns, rows);
      let inside = false;
      for (let i = 0, j = polygon.length-1; i < polygon.length; j = i++) {
        const a = polygon[j]!, c = polygon[i]!, dx = c[0]-a[0], dy = c[1]-a[1];
        if ((a[1]>ly) !== (c[1]>ly) && lx < a[0]+(ly-a[1])*dx/dy) inside = !inside;
        const lengthSq = dx*dx+dy*dy;
        if (lengthSq === 0) continue;
        const t = Math.max(0, Math.min(1, ((lx-a[0])*dx+(ly-a[1])*dy)/lengthSq));
        const distance = Math.hypot(a[0]+t*dx-lx,a[1]+t*dy-ly);
        if (distance >= r) continue;
        if (distance < 1e-9) { blocked.fill(1); break; }
        const k = 1 + r/distance;
        fillPolygon([pixel(...a),pixel(...c),pixel(lx+(c[0]-lx)*k,ly+(c[1]-ly)*k),
          pixel(lx+(a[0]-lx)*k,ly+(a[1]-ly)*k)], blocked, columns, rows);
      }
      if (inside) { blocked.fill(1); break; }
    }
    const [cx,cy] = pixel(lx,ly);
    for (let y=Math.max(0,Math.floor(cy-r*sy)); y<Math.min(rows,Math.ceil(cy+r*sy)); y++) {
      for (let x=Math.max(0,Math.floor(cx-r*sx)); x<Math.min(columns,Math.ceil(cx+r*sx)); x++) {
        if (blocked[y*columns+x]) continue;
        const amount = 1-Math.hypot((x+.5-cx)/sx,(y+.5-cy)/sy)/r;
        if (amount <= 0) continue;
        const at = (y*columns+x)*4;
        for (let c=0;c<3;c++) rgba[at+c] = Math.min(255,rgba[at+c]!+Math.round(255*light.color[c]!*amount));
      }
    }
  }
  return rgba;
}
