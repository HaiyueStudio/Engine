/** Pixel-space nonzero coverage for embedded font outlines and their run backgrounds.
 * Each edge carries a linear, one-pixel-wide ramp along its screen-space normal.
 * Signed triangles retain concavities, holes and overlaps until the paint is resolved. */
import { acquireOutlineSurface } from './AnimationOutlineSurface.js';
import {applyInnerFeather, type OutlineFeather} from './AnimationFeatherCoverage.js';
type Point = readonly [number, number];
type Knot = [number, number] & { subdivision?: boolean; incoming?: Point; outgoing?: Point; collapsedLine?: boolean };
type Contour = Knot[] & {closed?: boolean};
type Vertex = readonly [number, number, number, number?];
export interface OutlineCommand {
  readonly type: string;
  readonly x?: number;
  readonly y?: number;
  readonly x1?: number;
  readonly y1?: number;
  readonly x2?: number;
  readonly y2?: number;
}
type Color = readonly [number, number, number, number];
type StrokeCorner = {join: CanvasLineJoin; miter: number};

// Raw path bounds include all endpoints and control handles.
function controlBounds(commands: readonly OutlineCommand[]): [number,number,number,number] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const include = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const c of commands) {
    if (c.type === 'Z') continue;
    include(c.x!, c.y!);
    if (c.x1 !== undefined) include(c.x1, c.y1!);
    if (c.x2 !== undefined) include(c.x2, c.y2!);
  }
  return [minX,minY,maxX,maxY];
}

// Large fills use interior triangles with uniform outer patches.
function usesOuterPatches(commands: readonly OutlineCommand[], m: DOMMatrix): boolean {
  if (commands.length > 256) return false;
  const [minX,minY,maxX,maxY] = controlBounds(commands);
  return (maxX - minX) * (maxY - minY) * Math.abs(m.a * m.d - m.b * m.c) >= 512 * 512;
}

function polarStep(m: DOMMatrix, width: number): number {
  const radius = width * Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)) / 2;
  return 2 * Math.acos(Math.max(-1, 1 - 0.125 / radius));
}

// Include equal-angle stroke samples as well as the parametric cuts. Solve
// cross(targetDirection, derivative(t)) = 0 in Bernstein form. Selecting the
// positive root of t/(1-t) avoids a search and works with collapsed handles.
function addPolarCuts(cuts: number[], m: DOMMatrix, step: number, start: Point, end: Point,
                      a: Point, b: Point, c: Point): void {
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-12 || !(step > 0)) return;
  const angle = (v: Point) => Math.atan2((m.a*v[1] - m.b*v[0])/det, (m.d*v[0] - m.c*v[1])/det);
  const from = angle(start), turn = angle(end) - from;
  const delta = Math.atan2(Math.sin(turn), Math.cos(turn));
  const count = Math.min(1023, Math.ceil(Math.abs(delta) / step));
  if (count <= 1) return;
  for (let i = 1; i < count; i++) {
    const theta = from + delta * i / count, x = Math.cos(theta), y = Math.sin(theta);
    const vx = m.a*x + m.c*y, vy = m.b*x + m.d*y;
    const u = vx*a[1] - vy*a[0], v = vx*b[1] - vy*b[0], w = vx*c[1] - vy*c[0];
    const root = Math.sqrt(Math.max(0, v*v - u*w));
    const ratio = u === 0 ? -2*v/w : w === 0 ? -u/(2*v)
      : u*v > 0 ? -(v + Math.sign(u)*root)/w : u/(Math.sign(u)*root - v);
    const t = ratio / (1 + ratio);
    if (t > 0 && t < 1) cuts.push(t);
  }
  cuts.sort((a, b) => a - b);
}

function contoursFor(commands: readonly OutlineCommand[], m: DOMMatrix, patchFill: boolean, strokeWidth: number, precision = 1): Contour[] {
  const contours: Contour[] = [];
  const step = strokeWidth > 0 ? polarStep(m, strokeWidth) : 0;
  let outer: boolean | undefined;
  let points: Contour = [];
  const project = (x: number, y: number): Point => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  const add = (point: Point) => {
    const last = points.at(-1);
    if (!last || last[0] !== point[0] || last[1] !== point[1]) points.push([point[0], point[1]]);
    return points[points.length - 1]!;
  };
  for (const c of commands) {
    if (c.type === 'Z') {points.closed = true; continue;}
    const end = project(c.x!, c.y!);
    if (c.type === 'M') {
      points = [];
      contours.push(points);
    }
    if ((c.type === 'C' || c.type === 'Q') && points.length) {
      const start = points[points.length - 1]!,
        control = project(c.x1!, c.y1!);
      const p: Point =
        c.type === 'C' ? control : [(start[0] + 2 * control[0]) / 3, (start[1] + 2 * control[1]) / 3];
      const q: Point =
        c.type === 'C'
          ? project(c.x2!, c.y2!)
          : [(end[0] + 2 * control[0]) / 3, (end[1] + 2 * control[1]) / 3];
      const dx = start[0] - 2*p[0] + q[0], dy = start[1] - 2*p[1] + q[1];
      const ex = p[0] - 2*q[0] + end[0], ey = p[1] - 2*q[1] + end[1];
      const first = Math.hypot(dx, dy), last = Math.hypot(ex, ey);
      // Wang's bound for a cubic at a quarter-pixel tolerance.
      const raw = Math.min(1023, Math.max(1, Math.ceil(precision * Math.sqrt(3 * Math.max(first, last)))));
      if (patchFill && raw > 16) outer ??= usesOuterPatches(commands, m);
      const patches = outer ? Math.ceil(raw / 16) : 1;
      const tangent = (t: number): Point => {
        const s = 1 - t;
        return [
          s * s * (p[0] - start[0]) + 2 * s * t * (q[0] - p[0]) + t * t * (end[0] - q[0]),
          s * s * (p[1] - start[1]) + 2 * s * t * (q[1] - p[1]) + t * t * (end[1] - q[1]),
        ];
      };
      // A collapsed Bezier handle has a zero first derivative. Use the next
      // distinct control point for its limiting direction, not the first chord.
      const direction = (a:Point,b:Point): Point|undefined =>
        a[0]===b[0] && a[1]===b[1] ? undefined : [b[0]-a[0],b[1]-a[1]];
      start.outgoing = direction(start,p) ?? direction(start,q) ?? direction(start,end) ?? tangent(0);
      const incoming = direction(q,end) ?? direction(p,end) ?? direction(start,end) ?? tangent(1);
      const cuts: number[] = [];
      let bend = first;
      for (let j = 0; j < patches; j++) {
        // The second derivative is linear and scales by 1/patches² in patch space.
        const t = (j + 1) / patches;
        const next = j + 1 === patches ? last : Math.hypot(dx + (ex-dx)*t, dy + (ey-dy)*t);
        const segments = patches === 1 ? raw : Math.max(1, Math.ceil(Math.sqrt(3 * Math.max(bend, next)) / patches));
        if (j) cuts.push(j / patches);
        for (let i = 1; i < segments; i++) cuts.push((j + i / segments) / patches);
        bend = next;
      }
      if (strokeWidth > 0) addPolarCuts(cuts, m, step, start.outgoing, incoming,
        [p[0]-start[0], p[1]-start[1]], [q[0]-p[0], q[1]-p[1]], [end[0]-q[0], end[1]-q[1]]);
      let previous = 0;
      for (const t of cuts) {
        if (t - previous < 1e-9 || 1 - t < 1e-9) continue;
        previous = t;
        const s = 1 - t,
          a = s * s * s,
          b = 3 * s * s * t,
          k = 3 * s * t * t,
          e = t * t * t;
        const knot = add([
          a * start[0] + b * p[0] + k * q[0] + e * end[0],
          a * start[1] + b * p[1] + k * q[1] + e * end[1],
        ]);
        knot.subdivision = true;
        knot.incoming = knot.outgoing = tangent(t);
      }
      add(end).incoming = incoming;
    } else {
      const last = points.at(-1);
      if (c.type === 'L' && last && last[0] === end[0] && last[1] === end[1]) last.collapsedLine = true;
      add(end);
    }
  }
  for (const ring of contours) {
    const last = ring[ring.length - 1];
    if (ring.closed && ring.length > 1 && last![0] === ring[0]![0] && last![1] === ring[0]![1]) {
      if (last!.incoming) ring[0]!.incoming = last!.incoming;
      ring.pop();
    }
  }
  return contours;
}

// The reference accumulates signed triangle contributions in pixel-local
// binary16 storage. Round the sum once per fragment, before the RGBA8 resolve.
function roundHalf(value: number): number {
  if (Number.isInteger(value)) return value;
  const magnitude = Math.abs(value);
  const unit = 2 ** Math.max(-24, Math.floor(Math.log2(magnitude)) - 10);
  const scaled = magnitude / unit, nearest = Math.round(scaled);
  const even = nearest - (nearest - scaled === 0.5 ? nearest % 2 : 0);
  return Math.sign(value) * even * unit;
}

// The WebGL2 reference reloads its packed signed half before adding the next
// fragment. The final fragment is resolved to paint before the next store.
function storedCoverage(value: number): number {
  if (Number.isInteger(value)) return value;
  const unit = 2 ** Math.max(-24, Math.floor(Math.log2(Math.abs(value))) - 10);
  return Math.trunc(value / unit) * unit;
}

const cross = (x: number, y: number, u: number, v: number) => x * v - y * u;
function triangle(
  target: Float32Array,
  width: number,
  height: number,
  p: Vertex,
  q: Vertex,
  r: Vertex,
  stroke = false,
  precision: 'float' | 'half' | 'packed' = 'float',
  closedWedge = false,
): void {
  const area = cross(q[0] - p[0], q[1] - p[1], r[0] - p[0], r[1] - p[1]);
  if (Math.abs(area) < 1e-8) return;
  const sign = Math.sign(area);
  const inside = (b: number, dx: number, dy: number) =>
    b > 1e-9 || (Math.abs(b) <= 1e-9 && (closedWedge || sign * dy > 0 || (dy === 0 && sign * dx < 0)));
  const left = Math.max(0, Math.ceil(Math.min(p[0], q[0], r[0]) - 0.5)),
    right = Math.min(width - 1, Math.floor(Math.max(p[0], q[0], r[0]) - 0.5));
  const top = Math.max(0, Math.ceil(Math.min(p[1], q[1], r[1]) - 0.5)),
    bottom = Math.min(height - 1, Math.floor(Math.max(p[1], q[1], r[1]) - 0.5));
  for (let y = top; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      const a = cross(r[0] - q[0], r[1] - q[1], x + 0.5 - q[0], y + 0.5 - q[1]) / area;
      const b = cross(p[0] - r[0], p[1] - r[1], x + 0.5 - r[0], y + 0.5 - r[1]) / area,
        c = 1 - a - b;
      if (
        inside(a, r[0] - q[0], r[1] - q[1]) &&
        inside(b, p[0] - r[0], p[1] - r[1]) &&
        inside(c, q[0] - p[0], q[1] - p[1])
      ) {
        const i = y * width + x;
        const weight = a * p[2] + b * q[2] + c * r[2];
        target[i] = stroke
          ? Math.max(target[i]!, Math.min(weight, a * p[3]! + b * q[3]! + c * r[3]!))
          : precision === 'packed' ? storedCoverage(target[i]!) + sign * weight
          : precision === 'half' ? roundHalf(target[i]! + sign * weight) : target[i]! + sign * weight;
      }
    }
}

const scratch = new WeakMap<CanvasRenderingContext2D, HTMLCanvasElement>();
// D3D standard four-sample locations, in sixteenths of an output pixel.
const samples = [
  [6, 2],
  [14, 6],
  [2, 10],
  [10, 14],
] as const;
export const multisampleOutlines = new WeakSet<CanvasRenderingContext2D>();

function fillSamples(
  rings: Knot[][],
  left: number,
  top: number,
  width: number,
  height: number,
  image: ImageData,
  color: Color,
  evenOdd: boolean,
  fillDirection = 0,
): void {
  const edges = rings.flatMap((ring) =>
    ring
      .map(([x, y]) => [Math.round(x * 256) / 256, Math.round(y * 256) / 256] as const)
      .flatMap((p, i, points) => {
        const q = points[(i + 1) % points.length]!;
        return q[1] === p[1] ? [] : [{ p, q, delta: q[1] > p[1] ? 1 : -1 }];
      }),
  );
  samples.forEach(([dx, dy], sample) => {
    for (let row = 0; row < height; row++) {
      const y = top + row + dy / 16;
      const hits = edges
        .filter(({ p, q }) => p[1] > y !== q[1] > y)
        .map(({ p, q, delta }) => ({ x: p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]), delta }))
        .sort((a, b) => a.x - b.x);
      let winding = 0,
        start = 0;
      for (const hit of hits) {
        const end = Math.min(width, Math.max(0, Math.ceil(hit.x - left - dx / 16)));
        if (evenOdd ? winding & 1 : fillDirection ? -winding * fillDirection > 0 : winding) {
          for (let col = start; col < end; col++) {
            const i = 4 * ((2 * row + (sample >> 1)) * image.width + 2 * col + (sample & 1));
            for (let c = 0; c < 4; c++) image.data[i + c] = color[c]! * 255;
          }
        }
        winding += hit.delta;
        start = end;
      }
    }
  });
}
export function paintSmallFeatheredFill(context: CanvasRenderingContext2D, commands: readonly OutlineCommand[],
  image: ImageData, feather: OutlineFeather): void {
  const matrix = context.getTransform();
  const rings = contoursFor(commands, matrix, false, 0, 4);
  applyInnerFeather(rings, matrix, 0, 0, image, feather, 1, undefined, 'fill');
}

export function paintGlyphCoverage(context: CanvasRenderingContext2D, commands: readonly OutlineCommand[], color: Color, transformed = false, winding = 0): void {
  paintOutlineCoverage(context, commands, color, false, 0, false, undefined, undefined, transformed, winding, 'glyph');
}

// Split inner masks start fully opaque, independent of the clip and
// paint. The surface uploads these pixels read-only and the cache dies
// with that surface. Do not cache a mask already intersected with a clip.
const inverseImages = new WeakMap<object, {bytes:number; entries: Map<string, ImageData>}>();
const inverseBudget = 2 * 1024 * 1024;
export function innerMaskImage(owner: object, commands: readonly OutlineCommand[], matrix: DOMMatrix,
  left: number, top: number, w: number, h: number, feather: OutlineFeather, create: () => ImageData): ImageData {
  if (commands.length > 128 || w*h > 65536) return create();
  const params = [matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f,left,top,w,h,
    feather.radius[0]!,feather.radius[1]!,feather.offset?.[0] ?? 0,feather.offset?.[1] ?? 0];
  if (!params.every(Number.isFinite)) return create();
  const path = [];
  for (const c of commands) {
    const values = [c.x,c.y,c.x1,c.y1,c.x2,c.y2];
    if (c.type.length !== 1 || values.some(x => x !== undefined && !Number.isFinite(x))) return create();
    path.push([c.type,...values]);
  }
  const key = JSON.stringify([params,path], (_,v) => Object.is(v,-0) ? '-0' : v);
  let cache = inverseImages.get(owner);
  if (!cache) inverseImages.set(owner, cache={bytes:0,entries:new Map()});
  const hit = cache.entries.get(key);
  if (hit) {
    cache.entries.delete(key);
    cache.entries.set(key,hit);
    return hit;
  }
  const image = create();
  const cost = image.data.byteLength + key.length * 2;
  if (cost > inverseBudget) return image;
  while (cache.entries.size >= 64 || cache.bytes + cost > inverseBudget) {
    const oldest = cache.entries.keys().next().value!;
    cache.bytes -= cache.entries.get(oldest)!.data.byteLength + oldest.length * 2;
    cache.entries.delete(oldest);
  }
  cache.entries.set(key,image);
  cache.bytes += cost;
  return image;
}

export function paintOutlineCoverage(
  context: CanvasRenderingContext2D,
  commands: readonly OutlineCommand[],
  color: Color,
  evenOdd = false,
  strokeWidth = 0,
  roundStroke = false,
  feather?: OutlineFeather,
  corner?: StrokeCorner,
  transformedGlyph = false,
  localFillDirection = 0,
  contourKind: 'path' | 'smooth' | 'glyph' = 'path',
  splitCoverage = false,
): void {
  const multi = multisampleOutlines.has(context),
    factor = multi ? 2 : 1;
  const matrix = context.getTransform();
  const direction = localFillDirection * Math.sign(matrix.a * matrix.d - matrix.b * matrix.c);
  if (multi) {
    matrix.a /= 2;
    matrix.b /= 2;
    matrix.c /= 2;
    matrix.d /= 2;
    matrix.e /= 2;
    matrix.f /= 2;
  }
  const rings = contoursFor(commands, matrix, !strokeWidth && !multi, strokeWidth);
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const ring of rings)
    for (const [x, y] of ring) {
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  const reach = corner?.join === 'miter' ? Math.max(1,corner.miter) : 1;
  const margin = strokeWidth > 0
    ? reach * (1 + strokeWidth * Math.hypot(matrix.a, matrix.b, matrix.c, matrix.d) / 2) : 0.5;
  left = Math.max(0, Math.floor(left - margin));
  top = Math.max(0, Math.floor(top - margin));
  const w = Math.min(context.canvas.width / factor, Math.ceil(right + margin)) - left,
    h = Math.min(context.canvas.height / factor, Math.ceil(bottom + margin)) - top;
  if (!(w > 0 && h > 0) || color[3] <= 0) return;
  // Joined run backgrounds have explicit, axis-aligned line/arc tangents. Keep
  // their half-pixel ties on the atlas grid; glyphs also need font-local GPU normals.
  const axisAligned = matrix.a > 0 && matrix.d > 0 && matrix.b === 0 && matrix.c === 0;
  // At a cardinal tangent a tiny trig rounding error can flip the strip's
  // half-pixel offset. Evaluate compact four-cubic ovals analytically.
  const oval = commands.length===6 && commands[0]?.type==='M' && commands[5]?.type==='Z' &&
    commands.slice(1,5).every(c=>c.type==='C' && (c.x===c.x2 || c.y===c.y2)) &&
    w<=64 && h<=64;
  const gpu = !oval && !transformedGlyph && !multi && !evenOdd && !strokeWidth && axisAligned
    ? acquireOutlineSurface(context) : null;
  if (!multi && strokeWidth > 0 && (corner || roundStroke) && Math.abs(matrix.a*matrix.d-matrix.b*matrix.c)>1e-12 &&
      commands.length>0 && commands.length%2===0 &&
      commands.every((cmd,i)=>cmd.type===(i%2?'L':'M'))) {
    const surface=acquireOutlineSurface(context);
    if (surface) {
      const data=new Float32Array(commands.length/2*8);
      const f=Math.fround, third=f(1/3);
      for(let i=0;i<commands.length;i+=2){
        const p=commands[i]!,q=commands[i+1]!;
        const dx=f(f(q.x!-p.x!)*third), dy=f(f(q.y!-p.y!)*third);
        const endpoints=[p.x!,p.y!,q.x!,q.y!,f(p.x!+dx)-p.x!,f(p.y!+dy)-p.y!,
          q.x!-f(q.x!-dx),q.y!-f(q.y!-dy)];
        data.set(endpoints,i/2*8);
      }
      const roundSteps = roundStroke ? Math.min(1023, Math.ceil(Math.PI / polarStep(matrix, strokeWidth))) : 0;
      if(surface.drawSegments(data,w,h,matrix,left,top,strokeWidth/2,color,roundSteps)){
        context.save();
        context.resetTransform();
        context.drawImage(surface.canvas,0,surface.canvas.height-h,w,h,left,top,w,h);
        context.restore();
        return;
      }
    }
  }
  const shadeInner = (image: ImageData, feather: OutlineFeather) => {
    // Chords suitable for a one-pixel AA fringe cut into curved shadow
    // boundaries. Refine the integral only, leaving the clip unchanged.
    const broad = Math.min(feather.radius[0]! * Math.hypot(matrix.a,matrix.b),
      feather.radius[1]! * Math.hypot(matrix.c,matrix.d)) > 2;
    const boundary = broad && commands.some(c=>c.type==='C'||c.type==='Q')
      ? contoursFor(commands,matrix,false,0,4) : rings;
    const bounds = controlBounds(commands);
    if (Math.max(feather.radius[0]!, feather.radius[1]!) <= 1e-8)
      applyHardInnerEdge(rings, matrix, left, top, image, feather, bounds, color[3]);
    else applyInnerFeather(boundary,matrix,left,top,image,feather,color[3],bounds,'inner',commands);
  };
  let inverse: ImageData | undefined;
  if (splitCoverage && feather && gpu?.canResolveFeather && color[3] === 1 && contourKind !== 'glyph') {
    inverse = innerMaskImage(gpu, commands, matrix, left, top, w, h, feather, () => {
      const image = context.createImageData(w, h);
      image.data.fill(255);
      shadeInner(image, feather);
      return image;
    });
  }
  const hasStrip = gpu?.draw(stripVertices(rings, matrix, left, top, !feather && usesOuterPatches(commands, matrix)),
    w, h, color, direction, contourKind === 'glyph', inverse);
  if (gpu && hasStrip && (!feather || inverse)) {
    context.save();
    context.resetTransform();
    context.drawImage(gpu.canvas, 0, gpu.canvas.height - h, w, h, left, top, w, h);
    context.restore();
    return;
  }
  let canvas = scratch.get(context);
  if (!canvas) {
    canvas = context.canvas.ownerDocument.createElement('canvas');
    scratch.set(context, canvas);
  }
  canvas.width = w * factor;
  canvas.height = h * factor;
  const painter = canvas.getContext('2d', {willReadFrequently:true})!;
  // Feathered fills intersect the same unblurred silhouette as ordinary
  // fills, including the GPU's tangent rounding at nearly horizontal edges.
  if (gpu && hasStrip) painter.drawImage(gpu.canvas, 0, gpu.canvas.height - h, w, h, 0, 0, w, h);
  const image = hasStrip ? painter.getImageData(0, 0, w, h) : painter.createImageData(canvas.width, canvas.height);
  if (strokeWidth > 0) paintStrokeMask(rings, matrix, strokeWidth, left, top, w, h, image, color, roundStroke, corner, contourKind === 'smooth');
  else if (multi) fillSamples(rings, left, top, w, h, image, color, evenOdd, direction);
  else if (!hasStrip) paintAnalyticMask(rings, left, top, w, h, image, color, evenOdd,
    !axisAligned && commands.every(c=>c.type==='M'||c.type==='L'||c.type==='Z'), transformedGlyph,direction);
  if (feather && !multi && !strokeWidth) {
    shadeInner(image, feather);
  }
  painter.putImageData(image, 0, 0);
  context.save();
  context.resetTransform();
  context.drawImage(canvas, left * factor, top * factor);
  context.restore();
}

// A hard inner shadow clips the translated inverse path to its original outline.
// Subtract the displaced hole from the author's bounds before intersecting the clip.
function applyHardInnerEdge(rings: Knot[][], m: DOMMatrix, left: number, top: number,
  clip: ImageData, feather: OutlineFeather, bounds: readonly [number, number, number, number], opacity: number): void {
  const x = feather.offset?.[0] ?? 0, y = feather.offset?.[1] ?? 0;
  const dx = m.a * x + m.c * y, dy = m.b * x + m.d * y;
  const {width, height} = clip;
  const hole = analyticWinding(rings, left - dx, top - dy, width, height);
  const [x0, y0, x1, y1] = bounds;
  const project = (u: number, v: number): Knot => [m.a*u + m.c*v + m.e, m.b*u + m.d*v + m.f];
  const rect = [project(x0,y0), project(x1,y0), project(x1,y1), project(x0,y1)];
  const envelope = analyticWinding([rect], left, top, width, height);
  for (let i = 0; i < hole.length; i++) {
    const inverse = Math.min(1, Math.abs(envelope[i]!)) - Math.min(1, Math.abs(hole[i]!));
    const alpha = 4 * i + 3;
    clip.data[alpha] = Math.min(clip.data[alpha]!, 255 * opacity * Math.max(0, inverse));
  }
}

// Preserve local float tangents until the vertex shader computes its normals.
// In particular a one-ULP difference in normalize() on a horizontal edge can
// choose the opposite corner of the pixel's Manhattan coverage footprint.
function stripVertices(rings: Knot[][], m: DOMMatrix, left: number, top: number, centered: boolean): Float32Array {
  const data = new Float32Array(
      rings.reduce((size, ring) => size + (ring.length < 3 ? 0 : ring.length * (centered ? 30 : 18) * 6), 0),
    ),
    f = Math.fround;
  let cursor = 0;
  for (const ring of rings) {
    if (ring.length < 3) continue;
    // PathDraw::prepareMidpointFan averages the original verb endpoints.
    // A closing point is present once after contoursFor removes duplicates.
    // Including the tessellator's samples makes the fan shift with zoom.
    let x = 0, y = 0, count = 0;
    for (const p of ring) if (!p.subdivision) {
      x += p[0]; y += p[1]; ++count;
    }
    const midpoint: Knot = !centered && count ? [x / count, y / count] : ring[0]!;
    const edges = ring.map((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      const tangent = (axis: 0 | 1, atEnd: boolean) => {
        const scale = axis === 0 ? m.a : m.d,
          offset = axis === 0 ? m.e : m.f;
        const p = f((a[axis] - offset) / scale),
          q = f((b[axis] - offset) / scale);
        const t = atEnd ? b.incoming : a.outgoing;
        const base = atEnd ? q : p;
        // Reconstruct the control in device space before rounding either
        // coordinate. Adding a delta to a rounded endpoint loses a ULP
        // across float binades and can flip the shader's AA corner.
        const control = t
          ? f(((atEnd ? b : a)[axis] - offset + (atEnd ? -1 : 1) * t[axis]) / scale)
          : f(base + f(f((atEnd ? p : q) - base) * f(1 / 3)));
        return atEnd ? f(base - control) : f(control - base);
      };
      return [
        [tangent(0, false), tangent(1, false)],
        [tangent(0, true), tangent(1, true)],
      ] as const;
    });
    const edge = (a: Knot, b: Knot, n: Point, k: Point) => {
      const vertex = (p: Knot, t: Point, offset: number, weight = offset > 0 ? 0 : 1) => {
        data[cursor++] = p[0] - left;
        data[cursor++] = p[1] - top;
        data[cursor++] = t[0];
        data[cursor++] = t[1];
        data[cursor++] = offset;
        data[cursor++] = weight;
      };
      vertex(midpoint, [1, 0], 0);
      if (centered) {
        // Rive outer cubic patches put the fan on the curve itself. The
        // two half-pixel strips have opposite winding and share a 1/2
        // weight at the center. A single quad moves the ramp at an axis
        // crossing, where the two endpoint normals use different corners.
        vertex(a, n, 0);
        vertex(b, k, 0);
        for (let side = 1; side >= -1; side -= 2) {
          vertex(a, n, 0, 0.5);
          vertex(a, n, side, 0);
          vertex(b, k, 0, 0.5);
          vertex(b, k, 0, 0.5);
          vertex(a, n, side, 0);
          vertex(b, k, side, 0);
        }
        return;
      }
      vertex(a, n, -1);
      vertex(b, k, -1);
      vertex(a, n, -1);
      vertex(a, n, 1);
      vertex(b, k, -1);
      vertex(a, n, 1);
      vertex(b, k, 1);
      vertex(b, k, -1);
    };
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!,
        b = ring[(i + 1) % ring.length]!,
        [n, k] = edges[i]!;
      edge(a, a, edges[(i + ring.length - 1) % ring.length]![1], n);
      edge(a, b, n, k);
    }
  }
  return data;
}

// Extrude both sides of the centerline in local units, then measure the AA
// ramp along its projected normal. Overlapping stroke segments paint only once.
// The tessellator chooses a polar interval count with a binary32
// approximation of acos. Preserve the actual turn for vertex positions.
function polarJoinAngle(turn: number): number {
  const f = Math.fround;
  const x = f(Math.cos(turn)), square = f(x*x);
  const numerator = f(f(f(0.9217841528914573)*square) - f(0.939115566365855));
  const denominator = f(f(square*f(f(f(0.2956241449699632)*square) - f(1.2845906244690837))) + 1);
  return f(f(x*f(numerator/denominator)) + f(Math.PI/2));
}

function paintStrokeMask(
  rings: Contour[],
  m: DOMMatrix,
  width: number,
  left: number,
  top: number,
  w: number,
  h: number,
  image: ImageData,
  color: Color,
  round: boolean,
  corner?: StrokeCorner,
  smooth = false,
): void {
  const mask = new Float32Array(w * h),
    det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-12) return;
  const section = (p: Knot, t: Point) => {
    const x = (m.d * t[0] - m.c * t[1]) / det,
      y = (-m.b * t[0] + m.a * t[1]) / det,
      n = Math.hypot(x, y) || 1;
    const nx = (m.a * y - m.c * x) / n,
      ny = (m.b * y - m.d * x) / n;
    const aa = (Math.abs(nx) + Math.abs(ny)) / (2 * (nx * nx + ny * ny) || 1),
      radius = Math.max(width / 2, aa);
    const coverage = Math.min(1, width / (2 * aa)) * (radius / aa + 1);
    const x0 = p[0] - left,
      y0 = p[1] - top,
      dx = nx * (radius + aa),
      dy = ny * (radius + aa);
    return [
      [x0 + dx, y0 + dy, 0, coverage],
      [x0 - dx, y0 - dy, coverage, 0],
    ] as const;
  };
  // At a fully rounded corner adjacent arcs can be separated by a zero-length
  // authored line. The reference assigns it the positive X tangent; both miter
  // joins still contribute coverage, even though the line has no body.
  const join = (p: Knot, from: number, to: number) => {
    const angle = Math.acos(Math.max(-1, Math.min(1, Math.cos(to - from)))) / 2;
    const ratio = Math.cos(angle);
    if (angle < 1e-6 || ratio < 0.25) return;
    // A collapsed connection has no neighbouring body to own its
    // diagonal. Snap the shared vertex to the 8-bit raster grid and
    // include the rim in the max-coverage stroke mask.
    const x = Math.round(p[0]*256)/256 - left,
      y = Math.round(p[1]*256)/256 - top;
    for (const [theta, turn] of [
      [from, angle],
      [to, -angle],
    ] as const) {
      const vector = (a: number): Point => [
        m.a * Math.sin(a) - m.c * Math.cos(a),
        m.b * Math.sin(a) - m.d * Math.cos(a),
      ];
      const normal = vector(theta),
        bisect = vector(theta + turn);
      const aa = (Math.abs(normal[0]) + Math.abs(normal[1])) / (2 * (normal[0] ** 2 + normal[1] ** 2));
      const radius = Math.max(aa, width / 2);
      const weight = ((radius / aa + 1) * Math.min(1, width / (2 * aa))) / 2;
      const center: Vertex = [x, y, weight, weight];
      const end: Vertex = [x + normal[0] * (radius + aa), y + normal[1] * (radius + aa), 0, 0];
      const tip: Vertex = [
        x + (bisect[0] * (radius + aa)) / ratio,
        y + (bisect[1] * (radius + aa)) / ratio,
        0,
        0,
      ];
      // Winding selects the outward wedge of a doubled-back connection.
      const sign = cross(end[0] - x, end[1] - y, tip[0] - x, tip[1] - y);
      if (sign * det < 0) triangle(mask, w, h, center, end, tip, true, 'float', true);
    }
  };
  const angle = (t: Point) =>
    Math.atan2((-m.b * t[0] + m.a * t[1]) / det, (m.d * t[0] - m.c * t[1]) / det);
  const maxTurn = polarStep(m, width);
  // Join the exterior sides only. Intersect the two expanded edge lines in
  // local space, so the miter limit is stable under reflection and skew.
  const wedge = (p: Knot, incoming: Point, outgoing: Point) => {
    const from = angle(incoming), delta = angle(outgoing) - from;
    const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
    if (Math.abs(turn) < 1e-6) return;
    const side = turn > 0 ? 0 : 1;
    const a = section(p,incoming)[side], b = section(p,outgoing)[side];
    const x = p[0]-left, y = p[1]-top;
    const u: Vertex = [a[0],a[1],0,0], v: Vertex = [b[0],b[1],0,0];
    const wa = (a[2]+a[3])/2, wb = (b[2]+b[3])/2;
    if (corner?.join !== 'miter' || Math.cos(turn/2)*corner.miter < 1) {
      const weight = Math.min(wa,wb);
      triangle(mask,w,h,[x,y,weight,weight],u,v,true);
      return;
    }
    const k = cross(v[0]-u[0],v[1]-u[1],outgoing[0],outgoing[1]) /
      cross(incoming[0],incoming[1],outgoing[0],outgoing[1]);
    const tip: Vertex = [u[0]+k*incoming[0],u[1]+k*incoming[1],0,0];
    triangle(mask,w,h,[x,y,wa,wa],u,tip,true);
    triangle(mask,w,h,[x,y,wb,wb],tip,v,true);
  };
  const arc = (p: Knot, start: number, turn: number, cap = false) => {
    if (Math.abs(turn) < 1e-6) return;
    const angleForCount = cap ? Math.abs(turn) : polarJoinAngle(turn);
    const count = Math.min(1023, Math.max(1, Math.ceil(angleForCount/maxTurn)));
    let previous: readonly [Vertex,Vertex] | undefined;
    for (let i=0; i<=count; i++) {
      const theta = start + turn*i/count;
      const x = Math.cos(theta), y = Math.sin(theta);
      const full = section(p,[m.a*x+m.c*y,m.b*x+m.d*y]);
      const outer = full[turn > 0 ? 0 : 1];
      const weight = (outer[2]+outer[3])/2;
      const center: Vertex = [p[0]-left,p[1]-top,weight,weight];
      // The straight segments supply the first and last full cross-sections.
      // Only interior join vertices collapse to the outer half of the pen.
      const next: readonly [Vertex,Vertex] = !cap && (i===0 || i===count) ? full
        : turn > 0 ? [outer,center] : [center,outer];
      if (previous) {
        triangle(mask,w,h,previous[0],previous[1],next[1],true);
        triangle(mask,w,h,previous[0],next[1],next[0],true);
      }
      previous=next;
    }
  };
  const direction = (t: Point | undefined, chord: Point) => t && (t[0] || t[1]) ? t : chord;
  for (const ring of rings) {
    const closed = ring.closed;
    if (ring.length < 2) continue;
    if (corner && !closed && ring.length === 2) {
      // A separate butt-capped line shares the mask with closed contours.
      // The reference bevels each end with half a pixel of bleed. Resolve
      // both end ramps and both side ramps before unioning overlapping ink.
      const p = ring[0]!, q = ring[1]!;
      const dx = q[0]-p[0], dy = q[1]-p[1];
      const lx = (m.d*dx-m.c*dy)/det, ly = (m.a*dy-m.b*dx)/det;
      const length = Math.hypot(lx,ly);
      if (!length) continue;
      const ux = lx/length, uy = ly/length;
      const normalX = m.c*ux-m.a*uy, normalY = m.d*ux-m.b*uy;
      const capAA = length*(Math.abs(dx)+Math.abs(dy))/(2*(dx*dx+dy*dy));
      const sideAA = (Math.abs(normalX)+Math.abs(normalY))/(2*(normalX*normalX+normalY*normalY));
      const radius = Math.max(width/2, sideAA);
      const padX = Math.abs(normalX)*(radius+sideAA) + Math.abs(dx/length)*2*capAA;
      const padY = Math.abs(normalY)*(radius+sideAA) + Math.abs(dy/length)*2*capAA;
      const x0 = Math.max(0,Math.floor(Math.min(p[0],q[0])-left-padX));
      const y0 = Math.max(0,Math.floor(Math.min(p[1],q[1])-top-padY));
      const x1 = Math.min(w,Math.ceil(Math.max(p[0],q[0])-left+padX));
      const y1 = Math.min(h,Math.ceil(Math.max(p[1],q[1])-top+padY));
      for (let y=y0; y<y1; y++) for (let x=x0; x<x1; x++) {
        const px=x+left+0.5-p[0], py=y+top+0.5-p[1];
        const localX=(m.d*px-m.c*py)/det, localY=(m.a*py-m.b*px)/det;
        const along=localX*ux+localY*uy, across=Math.abs(localY*ux-localX*uy);
        const cap=1+Math.min(along,length-along)/(2*capAA);
        const side=(radius+sideAA-across)/(2*sideAA);
        const coverage=Math.min(1,cap,side)*Math.min(1,width/(2*sideAA));
        mask[y*w+x]=Math.max(mask[y*w+x]!,coverage);
      }
      continue;
    }
    for (let i = 0; i < ring.length - (closed ? 0 : 1); i++) {
      const p = ring[i]!,
        q = ring[(i + 1) % ring.length]!,
        chord: Point = [q[0] - p[0], q[1] - p[1]];
      const start = direction(p.outgoing,chord), end = direction(q.incoming,chord);
      const a = section(p, start), b = section(q, end);
      triangle(mask, w, h, a[0], a[1], b[1], true);
      triangle(mask, w, h, a[0], b[1], b[0], true);
      if (round) {
        if (!closed && i===0) arc(p,angle(start)+Math.PI,Math.PI,true);
        else if (p.incoming !== p.outgoing || !p.incoming) {
          const prev = ring[(i+ring.length-1)%ring.length]!;
          const from = angle(direction(p.incoming,[p[0]-prev[0],p[1]-prev[1]]));
          const turn = angle(start)-from;
          arc(p,from,Math.atan2(Math.sin(turn),Math.cos(turn)));
        }
        if (!closed && i===ring.length-2) arc(q,angle(end),Math.PI,true);
      } else if (!smooth && p.collapsedLine && p.incoming && p.outgoing) {
        // Smooth outlines have already coalesced the two coincident
        // endpoints. Other paths preserve the authored line's two joins.
        join(p, angle(p.incoming), 0);
        join(p, 0, angle(p.outgoing));
      } else if (corner && closed && (!p.incoming || p.incoming !== p.outgoing)) {
        const prev = ring[(i+ring.length-1)%ring.length]!;
        wedge(p,direction(p.incoming,[p[0]-prev[0],p[1]-prev[1]]),start);
      }
    }
  }
  for (let i = 0; i < mask.length; i++) {
    for (let c = 0; c < 3; c++) image.data[4 * i + c] = color[c]! * 255;
    image.data[4 * i + 3] = Math.min(1, mask[i]!) * color[3] * 255;
  }
}

function analyticWinding(
  rings: Knot[][],
  left: number,
  top: number,
  w: number,
  h: number,
  halfWinding = false,
): Float32Array {
  const mask = new Float32Array(w * h);
  const paint = (a: Vertex, b: Vertex, c: Vertex) => triangle(mask, w, h, a, b, c, false, halfWinding ? 'half' : 'float');
  for (const ring of rings) {
    if (ring.length < 3) continue;
    // Resolve an exactly vertical tangent to the same top edge of the pixel
    // footprint on both sides. Adjacent curve and line segments share this tie.
    const normal = (t: Point): Point => [Math.sign(t[1]), t[0] === 0 ? -1 : -Math.sign(t[0])];
    const edges = ring.map((p, i) => {
      const q = ring[(i + 1) % ring.length]!,
        chord: Point = [q[0] - p[0], q[1] - p[1]];
      return [normal(p.outgoing ?? chord), normal(q.incoming ?? chord)] as const;
    });
    // Rasterized triangle vertices lie on the reference GPU's 8-bit subpixel grid.
    // The half-pixel AA offsets below are exactly representable on that grid.
    const coord = (p: number) => halfWinding ? Math.round(p * 256) / 256 : p;
    const vertex = (p: Point, weight: number): Vertex => [coord(p[0]) - left, coord(p[1]) - top, weight];
    const offset = (p: Vertex, n: Point, d: number): Vertex => [p[0] + n[0] * d, p[1] + n[1] * d, 0];
    const pivot = vertex(ring[0]!, 1);
    const strip = (p: Point, q: Point, startNormal: Point, endNormal: Point) => {
      const a = vertex(p, 1),
        b = vertex(q, 1);
      const inset = (v: Vertex, n: Point): Vertex => [v[0] - n[0] * 0.5, v[1] - n[1] * 0.5, 1];
      const innerA = inset(a, startNormal),
        innerB = inset(b, endNormal);
      const outerA = offset(a, startNormal, 0.5),
        outerB = offset(b, endNormal, 0.5);
      paint(pivot, innerA, innerB);
      paint(innerA, outerA, innerB);
      paint(outerA, outerB, innerB);
    };
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!,
        q = ring[(i + 1) % ring.length]!,
        [n, end] = edges[i]!,
        previous = edges[(i + ring.length - 1) % ring.length]![1];
      strip(p, p, previous, n);
      strip(p, q, n, end);
    }
  }
  return mask;
}

// Transformed outlines are already in document space. Use the reference's
// eight-segment middle-out fan and its negative-then-positive winding passes.
// The inset fan and its cancelling triangles matter at fractional edge pixels.
function glyphWinding(rings: Knot[][], left: number, top: number, w: number, h: number): Float32Array {
  const mask = new Float32Array(w*h);
  type Face = readonly [Vertex, Vertex, Vertex];
  const negative: Face[] = [], positive: Face[] = [];
  const emit = (a: Vertex, b: Vertex, c: Vertex) => {
    const area = cross(b[0]-a[0], b[1]-a[1], c[0]-a[0], c[1]-a[1]);
    if (area) (area < 0 ? negative : positive).push([a,b,c]);
  };
  for (const ring of rings) {
    if (ring.length < 3) continue;
    const sections: {inner: Vertex; outer: Vertex}[] = [];
    const project = (p: Point, tangent: Point) => {
      const x = Math.round(p[0]*256)/256-left, y = Math.round(p[1]*256)/256-top;
      const dx = Math.sign(tangent[1])*0.5, dy = (tangent[0]===0 ? -1 : -Math.sign(tangent[0]))*0.5;
      sections.push({inner:[x-dx,y-dy,1], outer:[x+dx,y+dy,0]});
    };
    let sumX=0, sumY=0;
    for (let i=0;i<ring.length;i++) {
      const p=ring[i]!, q=ring[(i+1)%ring.length]!;
      sumX+=p[0]; sumY+=p[1];
      const chord: Point=[q[0]-p[0],q[1]-p[1]];
      project(p,p.outgoing??chord);
      project(q,q.incoming??chord);
    }
    const midpoint: Vertex=[Math.round(sumX/ring.length*256)/256-left,Math.round(sumY/ring.length*256)/256-top,1];
    for(let start=0;start<sections.length;start+=8) {
      const count=Math.min(8,sections.length-start);
      const section=(i:number)=>sections[(start+Math.min(i,count))%sections.length]!;
      for(let i=0;i<count;i++) {
        const a=section(i), b=section(i+1);
        emit(a.inner,a.outer,b.inner);
        emit(a.outer,b.outer,b.inner);
      }
      for(let step=1;step<8;step*=2) for(let i=0;i<8;i+=2*step)
        emit(section(i).inner,section(i+step).inner,section(i+2*step).inner);
      emit(section(0).inner,section(count).inner,midpoint);
    }
  }
  for(const faces of [negative,positive]) for(const [a,b,c] of faces)
    triangle(mask, w, h, a, b, c, false, 'packed');
  return mask;
}

function paintAnalyticMask(rings: Knot[][], left: number, top: number, w: number, h: number,
  image: ImageData, color: Color, evenOdd: boolean, halfWinding: boolean, transformedGlyph = false, direction = 0): void {
  const mask = transformedGlyph ? glyphWinding(rings,left,top,w,h) : analyticWinding(rings,left,top,w,h,halfWinding);
  for (let i = 0; i < mask.length; i++) {
    const winding = direction ? Math.max(0,direction*mask[i]!) : Math.abs(mask[i]!);
    const alpha = evenOdd ? 1 - Math.abs(1 - (winding % 2)) : Math.min(1, winding);
    for (let c = 0; c < 3; c++) image.data[i * 4 + c] = color[c]! * 255;
    image.data[i * 4 + 3] = alpha * color[3] * 255;
  }
}
