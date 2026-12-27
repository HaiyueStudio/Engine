import {
  multisampleOutlines,
  paintOutlineCoverage,
  paintSmallFeatheredFill,
  type OutlineCommand,
} from './AnimationOutlineCoverage.js';
import { releaseOutlineSurface } from './AnimationOutlineSurface.js';
import {paintLayoutFeather, type OutlineFeather} from './AnimationFeatherCoverage.js';
import type { AnimationTextBitmapSnapshot } from './AnimationTextRasterizer.js';

// A closed stroke with tangent-continuous joins has no miter wedges. Test the
// actual handles, since identical command strings can also describe sharp corners.
function smoothLoop(commands: readonly OutlineCommand[]): boolean {
  const start = commands[0];
  if (start?.type !== 'M' || commands.at(-1)?.type !== 'Z') return false;
  let x = start.x!, y = start.y!, first: number | undefined, previous: number | undefined;
  const aligned = (a:number,b:number) => Math.cos(a-b) > 1 - 1e-8;
  for (const c of commands.slice(1)) {
    if (c.type === 'M') return false;
    const ex = c.type === 'Z' ? start.x! : c.x!, ey = c.type === 'Z' ? start.y! : c.y!;
    if ((c.type === 'L' || c.type === 'Z') && x === ex && y === ey) continue;
    const dx = (c.x1 ?? ex)-x, dy = (c.y1 ?? ey)-y;
    const ux = ex-(c.x2 ?? c.x1 ?? x), uy = ey-(c.y2 ?? c.y1 ?? y);
    if (!(dx || dy) || !(ux || uy)) return false;
    const tangent = Math.atan2(dy,dx);
    if (previous !== undefined && !aligned(previous,tangent)) return false;
    first ??= tangent;
    previous = Math.atan2(uy,ux);
    x = ex; y = ey;
  }
  return previous !== undefined && first !== undefined && aligned(previous,first);
}

interface CoverageImage {value: ImageBitmap; references: number}
function releaseImage(image: CoverageImage): void {
  if (--image.references === 0) image.value.close();
}

// Private to a single synchronous draw preparation. The table borrows the
// visual's image without retaining it. A snapshot or another visual can
// outlive the creating visual, including across a rollback.
export class CoverageFrame {
  private readonly images = new Map<string, CoverageImage>();
  private remaining = 512 * 1024;
  find(key: string): CoverageImage | undefined {
    const image = this.images.get(key);
    return image?.references ? image : undefined;
  }
  remember(key: string, image: CoverageImage): void {
    if (this.images.size >= 256 || key.length * 2 > this.remaining) return;
    this.remaining -= key.length * 2;
    this.images.set(key, image);
  }
}

/** Screen-aligned coverage mask. Paint and opacity stay on the original vector channel. */
export class AnimationVectorCoverage {
  readonly outlineCoverage = true;
  get splitCoverage(): boolean {return !!this.feather && !this.msaa && !this.outerFeather;}
  readonly component: { size: [number, number]; position: [number, number] } = {
    size: [0, 0],
    position: [0, 0],
  };
  private decoded: OutlineCommand[] | undefined;
  // Bounds participate in layout, but command objects are only needed for
  // visible masks. Preserve full precision for non-Float32 input paths.
  private coordinates: Float32Array | Float64Array = new Float32Array(0);
  get commands(): OutlineCommand[] {
    if (this.decoded) return this.decoded;
    const commands: OutlineCommand[] = [];
    const values = this.coordinates;
    let i = 0;
    if (!values.length) return this.decoded = commands;
    const point = () => {
      const x = values[i++]!,
        y = values[i++]!;
      return { x: this.penX*x + this.penShear*y, y: this.penY*y };
    };
    for (const type of this.path) {
      const a = type === 'C' || type === 'Q' ? point() : null,
        b = type === 'C' ? point() : null;
      commands.push({
        type,
        ...(a && { x1: a.x, y1: a.y }),
        ...(b && { x2: b.x, y2: b.y }),
        ...(type === 'Z' ? {} : point()),
      });
    }
    return this.decoded = commands;
  }
  private current: CoverageImage | undefined;
  get texture(): ImageBitmap | null {return this.current?.value ?? null;}
  textureVersion = 0;
  private canvas: HTMLCanvasElement | undefined;
  private grid = '';
  private left = 0;
  private top = 0;
  private values = new Float32Array(0);
  private smoothStroke = false;
  private penX = 1;
  private penShear = 0;
  private penY = 1;

  setStrokeSpace(x: number, shear: number, y: number): void {
    if (x === this.penX && shear === this.penShear && y === this.penY) return;
    this.penX=x; this.penShear=shear; this.penY=y;
    this.updatePath(this.values, this.strokeWidth);
  }

  constructor(
    private path: string,
    values: ArrayLike<number>,
    private readonly evenOdd: boolean,
    private readonly msaa: boolean,
    private readonly resize: (positions: Float32Array) => void,
    private strokeWidth = 0,
    private readonly stroke?: {cap: CanvasLineCap; join: CanvasLineJoin; miter: number; roundedBorder: boolean},
    private readonly feather?: OutlineFeather,
    private readonly outerFeather?: OutlineFeather,
    private readonly fillDirection = 0,
  ) {
    this.setPath(values);
  }
  setPath(values: ArrayLike<number>, strokeWidth = this.strokeWidth, commands = this.path): void {
    if (this.path === commands && this.strokeWidth === strokeWidth && this.values.length === values.length && this.values.every((v, i) => v === values[i])) return;
    this.path = commands;
    this.updatePath(values,strokeWidth);
  }
  private updatePath(values: ArrayLike<number>, strokeWidth: number): void {
    this.strokeWidth = strokeWidth;
    this.grid = '';
    this.decoded = undefined;
    this.values = Float32Array.from(values);
    this.coordinates = values instanceof Float32Array ? this.values : Float64Array.from(values);
    if (!values.length) {
      this.left = this.top = 0;
      this.component.position = [0, 0];
      this.component.size = [0, 0];
      return;
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < values.length; i += 2) {
      const x = values[i]!, y = values[i+1]!;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y);
      x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    const pad = strokeWidth / 2 * (this.stroke?.join === 'miter' && !this.stroke.roundedBorder
      ? Math.max(1, this.stroke.miter) : 1);
    const feather = this.outerFeather;
    const support = feather ? 1.5 * feather.radius[0]! : 0;
    const penPad = pad + (this.stroke ? support : 0);
    const fillPad = this.stroke ? 0 : support;
    const padX = penPad * Math.hypot(1, this.penShear / this.penY) / this.penX + fillPad + Math.abs(feather?.offset?.[0] ?? 0);
    const padY = penPad / this.penY + fillPad + Math.abs(feather?.offset?.[1] ?? 0);
    this.left = x0 - padX;
    this.top = y0 - padY;
    this.component.size = [x1 - x0 + 2*padX, y1 - y0 + 2*padY];
    this.component.position = [(x0 + x1) / 2, (y0 + y1) / 2];
  }
  setOutputDensity(dx: number, dy: number, origin?: readonly [number, number], frame?: CoverageFrame): void {
    const [w, h] = this.component.size;
    if (!(dx > 0 && dy > 0 && Number.isFinite(dx + dy))) {
      // A collapsed first pose still needs a valid texture for its snapshot.
      if (!this.texture) this.setOutputDensity(1, 1, undefined, frame);
      return;
    }
    const sx = Math.min(dx, 2044 / Math.max(w, 1)),
      sy = Math.min(dy, 2044 / Math.max(h, 1));
    const phase = (n: number) => n - Math.floor(n);
    const x = 1 + (origin && sx === dx ? phase(origin[0]) : 0),
      y = 1 + (origin && sy === dy ? phase(origin[1]) : 0);
    const key = [sx, sy, x, y].join(',');
    if (this.grid === key) return;
    const width = Math.ceil(w * sx + x) + 1, height = Math.ceil(h * sy + y) + 1;
    this.paint(key, width, height, sx, 0, 0, sy, x - this.left * sx, y - this.top * sy, frame);
  }
  // Rasterize in output pixels, then map the screen-aligned texture corners back to
  // the local geometry. This keeps the original matrix and local gradient coordinates.
  setOutputTransform(a: number, b: number, c: number, d: number, tx: number, ty: number, frame?: CoverageFrame): void {
    const [w,h] = this.component.size;
    const spanX = Math.abs(a)*w + Math.abs(c)*h, spanY = Math.abs(b)*w + Math.abs(d)*h;
    const dx = Math.hypot(a,b), dy = Math.hypot(c,d);
    if (!Number.isFinite(spanX+spanY+tx+ty) || spanX > 2044 || spanY > 2044 ||
        Math.abs(a*d-b*c) <= 1e-6*dx*dy) {
      this.setOutputDensity(dx,dy,undefined,frame);
      return;
    }
    const minX = a*this.left + c*this.top + Math.min(0,a*w) + Math.min(0,c*h);
    const minY = b*this.left + d*this.top + Math.min(0,b*w) + Math.min(0,d*h);
    const e = 1 + tx - Math.floor(tx + minX), f = 1 + ty - Math.floor(ty + minY);
    const key = [a,b,c,d,e,f].join(',');
    if (key === this.grid) return;
    this.paint(key, Math.ceil(minX+e+spanX)+1, Math.ceil(minY+f+spanY)+1, a,b,c,d,e,f,frame);
  }
  private imageKey(transform: number[]): string | undefined {
    if (this.path.length > 128 || this.coordinates.length > 512) return;
    const stroke = this.stroke;
    // Compare exact coordinates and fractional pixel phase. World-space
    // placement and paint are applied separately by each visual.
    const numbers = [...transform, this.penX,this.penShear,this.penY,this.strokeWidth,stroke?.miter ?? 0,this.fillDirection];
    for (const feather of [this.feather, this.outerFeather]) if (feather) {
      numbers.push(feather.radius[0]!,feather.radius[1]!,feather.offset?.[0] ?? 0,feather.offset?.[1] ?? 0);
    }
    numbers.push(...this.coordinates);
    if (!numbers.every(Number.isFinite)) return;
    const words = new Uint16Array(new Float64Array(numbers).buffer);
    return JSON.stringify([this.path,this.evenOdd,this.msaa,stroke?.cap,stroke?.join,stroke?.roundedBorder,
      !!this.feather,!!this.outerFeather]) + String.fromCharCode(...words);
  }
  private paint(key: string, width: number, height: number, a: number, b: number, c: number, d: number, e: number, f: number, frame?: CoverageFrame): void {
    const id = frame && this.imageKey([width,height,a,b,c,d,e,f]);
    let image = id && frame?.find(id);
    if (!image) {
      image = {value:this.rasterize(width,height,a,b,c,d,e,f),references:0};
      if (id) frame!.remember(id,image);
    }
    image.references++;
    this.retire();
    this.current = image;
    this.textureVersion++;
    this.grid = key;
    const det = a*d-b*c;
    const point = (x:number,y:number) => [(d*(x-e)-c*(y-f))/det,(b*(x-e)-a*(y-f))/det];
    this.resize(new Float32Array([...point(0,height),...point(width,height),...point(width,0),...point(0,0)]));
  }
  private rasterize(width: number, height: number, a: number, b: number, c: number, d: number, e: number, f: number): ImageBitmap {
    const factor = this.msaa ? 2 : 1;
    // A hidden visual can remain unpainted throughout its lifetime.
    this.canvas ??= document.createElement('canvas');
    this.canvas.width = width * factor;
    this.canvas.height = height * factor;
    const ctx = this.canvas.getContext('2d')!;
    if (this.msaa) multisampleOutlines.add(ctx);
    // Commands are in the pen's coordinate space. Keep the quad and gradient in node space.
    ctx.setTransform(a/this.penX*factor, b/this.penX*factor,
      (c-a*this.penShear/this.penX)/this.penY*factor,
      (d-b*this.penShear/this.penX)/this.penY*factor,e*factor,f*factor);
    this.smoothStroke = this.stroke?.join === 'miter' && smoothLoop(this.commands);
    const closed = /^(?:M[LCQ]+Z)+$/.test(this.path);
    const round = this.stroke?.join === 'round' && (this.stroke.cap === 'round' || closed);
    const independentButtLines = this.stroke?.cap === 'butt' &&
      /^(?:M[LCQ]+Z|ML)+$/.test(this.path);
    const corner = this.stroke && !round && !this.smoothStroke && !this.stroke.roundedBorder &&
      (closed || independentButtLines) ? this.stroke : undefined;
    if (this.outerFeather) {
      const image = ctx.createImageData(this.canvas.width, this.canvas.height);
      if (this.path === 'MCCCCZ') paintSmallFeatheredFill(ctx, this.commands, image, this.outerFeather);
      else paintLayoutFeather(image, this.values, this.path === 'MLCLCLCLCZ', this.outerFeather, this.stroke ? this.strokeWidth : undefined,
        [a*factor,b*factor,c*factor,d*factor,e*factor,f*factor], this.penX, this.penShear, this.penY);
      ctx.putImageData(image, 0, 0);
    } else if (this.stroke && this.strokeWidth > 0 && ((!this.stroke.roundedBorder && !round && !this.smoothStroke && !corner) || this.msaa)) {
      ctx.beginPath();
      for (const cmd of this.commands) {
        if (cmd.type === 'M') ctx.moveTo(cmd.x!,cmd.y!);
        else if (cmd.type === 'L') ctx.lineTo(cmd.x!,cmd.y!);
        else if (cmd.type === 'C') ctx.bezierCurveTo(cmd.x1!,cmd.y1!,cmd.x2!,cmd.y2!,cmd.x!,cmd.y!);
        else if (cmd.type === 'Q') ctx.quadraticCurveTo(cmd.x1!,cmd.y1!,cmd.x!,cmd.y!);
        else if (cmd.type === 'Z') ctx.closePath();
      }
      ctx.lineWidth = this.strokeWidth;
      ctx.lineJoin = this.stroke.join;
      ctx.lineCap = this.stroke.cap;
      ctx.miterLimit = this.stroke.miter;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    } else if (!this.stroke || this.strokeWidth > 0) {
      // A zero-width stroke must leave the mask clear. The outline painter treats 0 as fill.
      paintOutlineCoverage(ctx, this.commands, [1, 1, 1, 1], this.evenOdd, this.strokeWidth, round, this.feather, corner, false, this.fillDirection,
        this.smoothStroke ? 'smooth' : 'path', this.splitCoverage);
    }
    const output = new OffscreenCanvas(width, height);
    output.getContext('2d')!.drawImage(this.canvas, 0, 0, width, height);
    return output.transferToImageBitmap();
  }
  acquireTextureSnapshot(): AnimationTextBitmapSnapshot {
    const image = this.current;
    if (!image) throw new Error('Vector coverage requires a prepared viewport');
    const value = image.value;
    image.references++;
    let live = true;
    return {
      value,
      generation: this.textureVersion,
      bytes: value.width * value.height * 4,
      release: () => {
        if (!live) return;
        live = false;
        releaseImage(image);
      },
    };
  }
  private retire(): void {
    if (this.current) releaseImage(this.current);
    this.current = undefined;
  }
  destroy(): void {
    this.retire();
    if (!this.canvas) return;
    releaseOutlineSurface(this.canvas);
    this.canvas.width = this.canvas.height = 0;
  }
}
