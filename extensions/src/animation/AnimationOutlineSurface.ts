/** Shared, short-lived WebGL2 atlas scratch. Triangle winding and pixel-edge
 * offsets are evaluated by the same GPU that resolves the reference profile. */
import {capVertex,capFragment} from './AnimationStrokeCapShader.js';
const vertexSource = `#version 300 es
precision highp float;
layout(location=0) in vec2 pos;
layout(location=1) in vec2 tangent;
layout(location=2) in vec2 edge;
uniform vec2 size;
out float weight;
void main() {
  vec2 t=normalize(tangent);
  float theta=acos(clamp(t.x,-1.,1.));
  theta=mod(t.y>=0.?theta:-theta,6.283185307179586);
  vec2 normal=sign(vec2(sin(theta),-cos(theta)));
  vec2 px=pos+normal*(edge.x*.5);
  gl_Position=vec4(px/size*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
  weight=edge.y;
}`;
const maskSource = `#version 300 es
precision highp float;
in float weight;
out vec4 mask;
void main(){mask=vec4(gl_FrontFacing?-weight:weight,0.,0.,0.);}`;
// Rive's coherent WebGL profile rounds the signed winding after every
// fragment. Nearly cancelling edges of small glyphs depend on that rounding.
interface LocalStorageGL {
  isCoherent(): boolean;
  framebufferTexturePixelLocalStorageWEBGL(plane:number, texture:WebGLTexture, level:number, layer:number, usage:number):void;
  beginPixelLocalStorageWEBGL(load:number[]):void;
  endPixelLocalStorageWEBGL(store:number[]):void;
}
const loadZero = 0x96e3, storeResult = 0x96e6;
const localMaskSource = `#version 300 es
#extension GL_ANGLE_shader_pixel_local_storage:require
precision highp float;
layout(binding=0,r32ui) uniform highp upixelLocalANGLE coverage;
in float weight;
void main(){
  float w=unpackHalf2x16(pixelLocalLoadANGLE(coverage).x).x;
  w+=gl_FrontFacing?-weight:weight;
  pixelLocalStoreANGLE(coverage,uvec4(packHalf2x16(vec2(w,0.))));
}`;
const resolveVertex = `#version 300 es
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(2.*p-1.,0.,1.);
}`;
const resolveFragment = `#version 300 es
precision highp float;
#ifdef LOCAL_MASK
uniform highp usampler2D maskTexture;
#else
uniform highp sampler2D maskTexture;
#endif
#ifdef INNER_FEATHER
uniform highp sampler2D featherTexture;
#endif
uniform float fillDirection;
uniform vec4 color;
out vec4 paint;
void main(){
#ifdef LOCAL_MASK
  float winding=unpackHalf2x16(texelFetch(maskTexture,ivec2(gl_FragCoord.xy),0).r).x;
#else
  float winding=texelFetch(maskTexture,ivec2(gl_FragCoord.xy),0).r;
#endif
  float w=fillDirection==0. ? abs(winding) : max(0.,fillDirection*winding);
  float a=color.a*min(1.,w);
#ifdef INNER_FEATHER
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  pixel.y = textureSize(featherTexture,0).y - 1 - pixel.y;
  a = min(a, texelFetch(featherTexture, pixel, 0).a);
  // Keep the fractional edge until the compositor applies paint opacity.
  // Use an opaque payload so a canvas round trip preserves both bytes.
  paint=vec4(floor(a*255.)/255.,fract(a*255.),0.,1.);
#else
  paint=vec4(color.rgb*a,a);
#endif
}`;

function capacity(size: number, current: number): number {
  return size > 512 ? size : Math.max(current <= 512 ? current : 0, Math.ceil(size / 64) * 64);
}

function linkProgram(gl: WebGL2RenderingContext, v: string, f: string) {
    const p = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, v],
      [gl.FRAGMENT_SHADER, f],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(p);
    return p;
}
function queuePrograms(gl: WebGL2RenderingContext, canvas: HTMLCanvasElement) {
  // Queue the fixed programs together. Checking LINK_STATUS or looking up
  // uniforms here would serialize compilation with the rest of player setup.
  const mask = linkProgram(gl, vertexSource, maskSource);
  const caps = linkProgram(gl, capVertex, capFragment);
  const resolve = linkProgram(gl, resolveVertex, resolveFragment);
  const inner = linkProgram(gl, resolveVertex, resolveFragment.replace('#version 300 es','#version 300 es\n#define INNER_FEATHER'));
  gl.flush();
  return {gl, canvas, mask, caps, resolve, inner};
}
type PendingSurface = ReturnType<typeof queuePrograms>;

class OutlineSurface {
  private readonly buffer: WebGLBuffer;
  private readonly texture: WebGLTexture;
  private readonly frame: WebGLFramebuffer;
  private readonly caps: WebGLProgram;
  private readonly mask: WebGLProgram;
  private readonly resolve: WebGLProgram;
  private local?: {
    ext: LocalStorageGL;
    mask: WebGLProgram;
    resolve: WebGLProgram;
    frame: WebGLFramebuffer;
    texture?: WebGLTexture;
    width: number;
    height: number;
    size: WebGLUniformLocation | null;
    color: WebGLUniformLocation | null;
    fillDirection: WebGLUniformLocation | null;
  };
  private readonly size: WebGLUniformLocation | null;
  private readonly color: WebGLUniformLocation | null;
  private readonly fillDirection: WebGLUniformLocation | null;
  private readonly maxSize: number;
  private readonly inner?: {
    program: WebGLProgram;
    texture: WebGLTexture;
    color: WebGLUniformLocation | null;
    direction: WebGLUniformLocation | null;
  };
  private width = 0;
  private height = 0;
  constructor(
    private gl: WebGL2RenderingContext,
    readonly canvas: HTMLCanvasElement,
    programs: PendingSurface,
  ) {
    const checked = (p: WebGLProgram) => {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        gl.deleteProgram(p);
        throw Error('Outline coverage shader unavailable');
      }
      return p;
    };
    this.mask = checked(programs.mask);
    this.caps = checked(programs.caps);
    this.resolve = checked(programs.resolve);
    // The CPU computes the blurred inverse independently. Intersect it
    // with the path in the resolve pass, avoiding a blocking GPU readback.
    const texture = gl.createTexture();
    if (texture) {
      try {
        const pass = checked(programs.inner);
        gl.useProgram(pass);
        gl.uniform1i(gl.getUniformLocation(pass, 'featherTexture'), 1);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        this.inner = {program:pass, texture, color:gl.getUniformLocation(pass, 'color'),
          direction:gl.getUniformLocation(pass, 'fillDirection')};
      } catch { gl.deleteTexture(texture); }
    } else gl.deleteProgram(programs.inner);
    this.size = gl.getUniformLocation(this.mask, 'size');
    this.color = gl.getUniformLocation(this.resolve, 'color');
    this.fillDirection = gl.getUniformLocation(this.resolve, 'fillDirection');
    const ext = gl.getExtension('WEBGL_shader_pixel_local_storage') as LocalStorageGL | null;
    if (ext?.isCoherent?.() && ext.framebufferTexturePixelLocalStorageWEBGL?.length === 5) {
      let mask: WebGLProgram | undefined;
      try {
        mask = checked(linkProgram(gl, vertexSource, localMaskSource));
        const resolve = checked(linkProgram(gl, resolveVertex, resolveFragment.replace('#version 300 es','#version 300 es\n#define LOCAL_MASK')));
        this.local = {
          ext, mask, resolve, frame: gl.createFramebuffer()!, width: 0, height: 0,
          size: gl.getUniformLocation(mask,'size'), color: gl.getUniformLocation(resolve,'color'),
          fillDirection: gl.getUniformLocation(resolve,'fillDirection'),
        };
      } catch {
        if (mask) gl.deleteProgram(mask);
      }
    }
    this.maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.buffer = gl.createBuffer()!;
    this.texture = gl.createTexture()!;
    this.frame = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0);
  }
  get canResolveFeather(): boolean { return !!this.inner && !this.gl.isContextLost(); }
  draw(data: Float32Array, w: number, h: number, color: readonly number[], fillDirection = 0, glyph = false, inverse?: ImageData): boolean {
    const gl = this.gl;
    if (gl.isContextLost() || w > this.maxSize || h > this.maxSize) return false;
    const inner = inverse ? this.inner : undefined;
    if (inverse && (!inner || glyph || inverse.width !== w || inverse.height !== h)) return false;
    const local = glyph ? this.local : undefined;
    const currentWidth = local?.width ?? this.width, currentHeight = local?.height ?? this.height;
    const width = capacity(w, currentWidth), height = capacity(h, currentHeight);
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, local ? local.frame! : this.frame);
    if (currentWidth !== width || currentHeight !== height) {
      if (local) {
        if (local.texture) gl.deleteTexture(local.texture);
        local.texture = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, local.texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32UI, width, height);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        local.ext.framebufferTexturePixelLocalStorageWEBGL(0, local.texture, 0, 0, gl.NONE);
        gl.drawBuffers([gl.NONE]);
      } else {
        gl.bindTexture(gl.TEXTURE_2D, this.texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, width, height, 0, gl.RED, gl.FLOAT, null);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          this.width = this.height = 0;
          return false;
        }
      }
      if (local) {
        local.width = width;
        local.height = height;
      } else {
        this.width = width;
        this.height = height;
      }
    }
    gl.viewport(0, 0, w, h);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(local ? local.mask! : this.mask);
    gl.uniform2f(local ? local.size! : this.size, w, h);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 2, gl.FLOAT, false, 24, i * 8);
    }
    if (local) {
      gl.disable(gl.DITHER);
      local.ext.beginPixelLocalStorageWEBGL([loadZero]);
      // Keep opposite windings in separate passes in reference draw order.
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.drawArrays(gl.TRIANGLES, 0, data.length / 6);
      gl.cullFace(gl.FRONT);
      gl.drawArrays(gl.TRIANGLES, 0, data.length / 6);
      gl.disable(gl.CULL_FACE);
      local.ext.endPixelLocalStorageWEBGL([storeResult]);
      gl.enable(gl.DITHER);
    } else {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArrays(gl.TRIANGLES, 0, data.length / 6);
      gl.disable(gl.BLEND);
    }
    for (let i = 0; i < 3; i++) gl.disableVertexAttribArray(i);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, local ? local.texture! : this.texture);
    if (inner && inverse) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, inner.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, inverse.data);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.useProgram(inner?.program ?? (local ? local.resolve! : this.resolve));
    gl.uniform1f(inner ? inner.direction : local ? local.fillDirection! : this.fillDirection,fillDirection);
    gl.uniform4f(inner ? inner.color : local ? local.color! : this.color, color[0]!, color[1]!, color[2]!, color[3]!);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }
  drawSegments(lines:Float32Array,w:number,h:number,m:DOMMatrix,left:number,top:number,radius:number,color:readonly number[],roundSteps=0):boolean {
    const gl=this.gl;
    if(gl.isContextLost()||w>this.maxSize||h>this.maxSize)return false;
    const width=capacity(w,this.canvas.width), height=capacity(h,this.canvas.height);
    if(this.canvas.width!==width)this.canvas.width=width;
    if(this.canvas.height!==height)this.canvas.height=height;
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    const aw=2**Math.ceil(Math.log2(Math.max(256,left+w))), ah=2**Math.ceil(Math.log2(Math.max(256,top+h)));
    gl.viewport(-left,top+h-ah,aw,ah);
    gl.clearColor(0,0,0,0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.caps);
    const loc=(s:string)=>gl.getUniformLocation(this.caps,s);
    gl.uniformMatrix2fv(loc('linear'),false,[m.a,m.b,m.c,m.d]);
    gl.uniform2f(loc('translate'),m.e,m.f);
    gl.uniform2f(loc('atlas'),aw,ah);
    gl.uniform1f(loc('radius'),radius);
    gl.uniform1i(loc('roundSteps'),roundSteps);
    gl.uniform4f(loc('color'),color[0]!,color[1]!,color[2]!,color[3]!);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER,lines,gl.STREAM_DRAW);
    for(let i=0;i<4;i++){
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,2,gl.FLOAT,false,32,8*i);
      gl.vertexAttribDivisor(i,1);
    }
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.drawArraysInstanced(gl.TRIANGLES,0,roundSteps ? 12+6*roundSteps : 24,lines.length/8);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    for(let i=0;i<4;i++){gl.disableVertexAttribArray(i);gl.vertexAttribDivisor(i,0);}
    return true;
  }
  dispose(): void {
    this.gl.deleteProgram(this.caps);
    const gl = this.gl;
    if (this.local) {
      if (this.local.texture) gl.deleteTexture(this.local.texture);
      gl.deleteFramebuffer(this.local.frame);
      gl.deleteProgram(this.local.mask);
      gl.deleteProgram(this.local.resolve);
    }
    if (this.inner) {
      gl.deleteTexture(this.inner.texture);
      gl.deleteProgram(this.inner.program);
    }
    gl.deleteBuffer(this.buffer);
    gl.deleteTexture(this.texture);
    gl.deleteFramebuffer(this.frame);
    gl.deleteProgram(this.mask);
    gl.deleteProgram(this.resolve);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

interface SurfaceOwner {
  surfaces: Set<HTMLCanvasElement>;
  pending: PendingSurface | null;
  gpu: OutlineSurface | null;
  reservations: number;
}
const owners = new WeakMap<Document, SurfaceOwner>();

function beginSurface(doc: Document): SurfaceOwner {
  const owner: SurfaceOwner = {surfaces:new Set(), pending:null, gpu:null, reservations:0};
  const canvas = doc.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    alpha: true, depth: false, stencil: false, antialias: false, premultipliedAlpha: true,
  });
  if (gl) {
    try {
      if (gl.getExtension('EXT_color_buffer_float') && gl.getExtension('EXT_float_blend'))
        owner.pending = queuePrograms(gl, canvas);
    } catch {
      // Capability and shader failures use CPU coverage.
    } finally {
      if (!owner.pending) gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }
  owners.set(doc, owner);
  return owner;
}

function retire(doc: Document, owner: SurfaceOwner): void {
  if (owner.surfaces.size || owner.reservations) return;
  owners.delete(doc);
  owner.pending?.gl.getExtension('WEBGL_lose_context')?.loseContext();
  owner.gpu?.dispose();
}

// A player can fail, be cancelled or never paint. Its reservation owns
// pending work even before a real mask canvas exists.
export function primeOutlineSurface(doc: Document): () => void {
  const owner = owners.get(doc) ?? beginSurface(doc);
  owner.reservations++;
  let live = true;
  return () => {
    if (!live) return;
    live = false;
    owner.reservations--;
    retire(doc, owner);
  };
}

export function acquireOutlineSurface(context: CanvasRenderingContext2D): OutlineSurface | null {
  const doc = context.canvas.ownerDocument;
  if (!doc || typeof WebGL2RenderingContext === 'undefined') return null;
  const owner = owners.get(doc) ?? beginSurface(doc);
  owner.surfaces.add(context.canvas);
  const pending = owner.pending;
  if (pending) {
    owner.pending = null;
    try {
      owner.gpu = new OutlineSurface(pending.gl, pending.canvas, pending);
    } catch {
      pending.gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }
  return owner.gpu;
}
export function releaseOutlineSurface(canvas: HTMLCanvasElement): void {
  const owner = owners.get(canvas.ownerDocument);
  if (owner?.surfaces.delete(canvas)) retire(canvas.ownerDocument, owner);
}
