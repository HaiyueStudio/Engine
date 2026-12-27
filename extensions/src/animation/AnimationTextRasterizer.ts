import type {
  AnimationText2DComponent,
  AnimationTextAnimator,
  AnimationTextDocumentKeyframe,
  AnimationVectorValueTrack,
} from '@haiyue/animation-spec';
import { evaluateSafeExpression } from '@haiyue/animation-spec';
import {multisampleOutlines, paintGlyphCoverage, paintOutlineCoverage, type OutlineCommand} from './AnimationOutlineCoverage.js';
import {releaseOutlineSurface} from './AnimationOutlineSurface.js';
import {appendShapedCommands,shapedWinding,matchShapedRun,readShapedRuns,shapedCommands,shapedMetrics} from './AnimationShapedText.js';

const coverageContexts = new WeakSet<CanvasRenderingContext2D>();
const localGlyphContexts = new WeakSet<CanvasRenderingContext2D>();

/** Private drawing contract; published declarations do not require vendor types. */
export interface AnimationOutlineFont {
  readonly extendedPairAdvance?: (leftGlyph:number,rightGlyph:number)=>number;
  readonly tables?: {readonly os2?: {readonly fsSelection?:number;readonly sTypoAscender?:number;readonly sTypoDescender?:number}};
  readonly unitsPerEm?: number;
  readonly ascender?: number;
  readonly descender?: number;
  forEachGlyph?(text: string, x: number, y: number, size: number, options: OutlineOptions,
    callback: (glyph: OutlineGlyph, glyphX: number) => void): number;
  getAdvanceWidth?(text: string, fontSize: number, options: {kerning: boolean; features: {liga: boolean; rlig: boolean}}): number;
  readonly glyphs?: Readonly<{get(index: number): Readonly<{
    readonly advanceWidth?: number | undefined;
    getBoundingBox(): Readonly<{x1: number; y1: number; x2: number; y2: number}>;
    getPath(x: number, y: number, fontSize: number): AnimationOutlinePath;
  }>}>;
  getPath(text: string, x: number, y: number, fontSize: number,
    options: { kerning: boolean; features: { liga: boolean; rlig: boolean }; letterSpacing?: number }): AnimationOutlinePath;
}

type OutlineOptions = Parameters<AnimationOutlineFont['getPath']>[4];
interface OutlineGlyph {
  readonly index?: number;
  getPath(x:number,y:number,size:number,options:OutlineOptions):AnimationOutlinePath;
}

// Shape once with the leased font. Rive's HarfBuzz backend returns each shaped
// advance (including kerning) in 2048 units per em, then adds letter spacing.
function positionedGlyphs(font: AnimationOutlineFont, text:string, size:number, options:OutlineOptions,
  visit?: (glyph:OutlineGlyph,x:number)=>void): number {
  let last=0, x=0, count=0, previous:number|undefined;
  const advance=(position:number,extra=0)=>{ x += Math.round(position-last+extra)*size/2048; last=position; };
  const total=font.forEachGlyph!(text,0,0,2048,{...options,letterSpacing:0},(glyph,position)=>{
    const adjustment = previous !== undefined && glyph.index !== undefined && font.extendedPairAdvance && font.unitsPerEm
      ? font.extendedPairAdvance(previous,glyph.index)*2048/font.unitsPerEm : 0;
    advance(position,adjustment);
    previous=glyph.index;
    visit?.(glyph,x+count*(options.letterSpacing??0)*size);
    count++;
  });
  advance(total);
  return x;
}

interface AnimationOutlinePath {
  readonly commands: readonly {
    readonly type: string;
    readonly x?: number;
    readonly y?: number;
    readonly x1?: number;
    readonly y1?: number;
    readonly x2?: number;
    readonly y2?: number;
  }[];
}

export interface AnimationStateTextDocument {readonly paragraphSpacing?: number; readonly [key:`run.${number}.${'lineHeight'|'fontSize'|'tracking'}`]: number; readonly [key:`run.${number}.value`]: string; readonly [key:`run.${number}.color`]: readonly [number,number,number,number]; readonly value?: string; readonly fontSize?: number; readonly tracking?: number; readonly color?: readonly [number, number, number, number];}

type TextTexture = HTMLCanvasElement | ImageBitmap;
export interface AnimationTextBitmapSnapshot {
  readonly value: ImageBitmap; readonly generation: number; readonly bytes: number;
  /** One idempotent CPU bitmap lease; GPU ownership belongs to the draw/texture owner. */
  release(): void;
}
export class AnimationTextSnapshotPending extends Error {
  readonly code = 'E_HYA_RUNTIME_RESOURCE_PENDING'; readonly path = '$.core.text.bitmap';
  constructor(readonly ready: Promise<void>) {super('The latest core text bitmap is pending'); void ready.catch(() => {});}
}
interface RetainedBitmap {readonly value: ImageBitmap; readonly generation: number; readonly bytes: number; refs: number; retired: boolean;}

interface ResolvedTextDocument {
  readonly runRanges?: readonly {start:number;end:number}[];
  readonly fontResource?: string|undefined;
  readonly state?: AnimationStateTextDocument;
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: string | number;
  fontStyle: 'normal' | 'italic';
  lineHeight: number;
  tracking: number;
  textAlign: 'left' | 'center' | 'right';
  color: readonly [number, number, number, number];
}

interface GlyphState {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  opacity: number;
  tracking: number;
  color: [number, number, number, number];
}

interface ResolvedRunStyle extends Omit<ResolvedTextDocument, 'text' | 'textAlign'> {
  readonly key: number;
  readonly lineBackground?: NonNullable<Readonly<AnimationText2DComponent>['lineBackground']>;
}

interface StyledGlyph {
  readonly value: string;
  readonly style: ResolvedRunStyle;
}

interface StyledLine {
  readonly glyphs: readonly StyledGlyph[];
  readonly paragraphEnd: boolean;
}

interface StyledLineLayout {
  readonly line: StyledLine;
  readonly metrics: ReturnType<typeof measureStyledLine>;
  readonly x: number;
  readonly top: number;
  readonly baseline: number;
  readonly height: number;
}

interface BackgroundRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface SelectorIndexPlan {
  readonly indices: readonly number[];
  readonly count: number;
}

// One synchronous flow collection only. Share immutable dimensions, never
// a canvas, shaped glyph plan or a mutable rasterizer across list entries.
export class FlowTextMeasurements {
  private readonly byFont = new Map<AnimationOutlineFont,Map<string,readonly number[]>>();
  private entries = 0;
  private remaining = 512 * 1024;
  get(font: AnimationOutlineFont, key: string) {
    return this.byFont.get(font)?.get(key);
  }
  put(font: AnimationOutlineFont, key: string, size: readonly number[]): void {
    if (this.entries >= 256 || key.length * 2 > this.remaining) return;
    let sizes = this.byFont.get(font);
    if (!sizes) this.byFont.set(font, sizes = new Map());
    if (sizes.has(key)) return;
    sizes.set(key, size);
    this.entries++;
    this.remaining -= key.length * 2;
  }
}

/** Runtime-private deterministic grapheme shaper and Canvas atlas uploader. */
export class AnimationTextRasterizer {
  texture: TextTexture | null = null;
  textureVersion = 0;
  private emptyBitmap = false;
  get hasEmptyTextBitmap(): boolean {return this.emptyBitmap;}
  private readonly canvas: HTMLCanvasElement | null;
  private time = Number.NaN;
  private dirty = true;
  private updating = false;
  private destroyed = false;
  private readonly bitmapSnapshots = new Map<ImageBitmap, RetainedBitmap>();
  private updateToken = 0;
  private readonly animated: boolean;
  private readonly timeDependent: boolean;
  private readonly glyphOpacities=new Map<string,number>();
  setGlyphOpacities(values:ReadonlyMap<string,number>):void {
    let changed=false;
    for(const id of this.glyphOpacities.keys()){
      const value=values.get(id)??NaN;
      if(Object.is(value,this.glyphOpacities.get(id)))continue;
      this.glyphOpacities.set(id,value);changed=true;
    }
    if(changed){this.dirty=true;this.requestTexture();}
  }
  private readonly fittedLines = new Map<number, StyledLine[]>();
  private fitInputs: string | undefined;
  private readonly flowMeasurements = new Map<string, readonly number[]>();
  private rasterKey: string | undefined;
  private fontRevision = 0;
  private stateDocument: AnimationStateTextDocument = Object.freeze({});
  private stateDocumentKey = '{}';
  private textureFailure: unknown;
  private textureFailed = false;
  private readonly readyWaiters = new Set<{resolve(): void; reject(error: unknown): void}>();
  private readonly expressionData = new Map<string, unknown>();
  private readonly outlineFonts = new Map<string, PreparedAnimationFont>();

  private pixelGrid: readonly [number,number] | undefined;
  private alignedGrid: readonly [number,number,number,number] | undefined;
  readonly outlineCoverage: boolean;
  private readonly shapedRuns: ReturnType<typeof readShapedRuns>;
  private samplesCanvas?: HTMLCanvasElement;
  private layoutComponent?: Readonly<AnimationText2DComponent>;
  get component() { return this.layoutComponent ?? this.authored; }
  constructor(private readonly authored: Readonly<AnimationText2DComponent>, private readonly options: Readonly<{
    rasterize?: boolean; deferOutline?: boolean; outlineCoverage?: boolean|'msaa4'; shapedText?:unknown; resizePaintBox?: (width:number,height:number,x:number,y:number)=>void;
  }> = {}) {
    const component = authored;
    this.outlineCoverage = Boolean(options.outlineCoverage);
    this.shapedRuns = this.outlineCoverage && !component.animators?.length ? readShapedRuns(options.shapedText) : undefined;
    for(const run of this.shapedRuns?.values()??[])for(const group of run.opacityGroups??[])this.glyphOpacities.set(group.source,NaN);
    this.canvas = options.rasterize === false || typeof document === 'undefined' ? null : document.createElement('canvas');
    this.timeDependent = component.paragraphSpacingTrack !== undefined
      || (component.styleRuns ?? []).some(run => run.fontSizeTrack || run.lineHeightTrack || run.trackingTrack)
      || (component.animators ?? []).some(animator => hasAnimatedAnimator(animator));
    this.animated = component.expression !== undefined || (component.documents?.length ?? 0) > 1 || this.timeDependent;
    this.requestTexture();
  }

  /** Internal production bridge; the original document, shaper and glyph renderer remain authoritative. */
  setStateDocument(value: AnimationStateTextDocument): void {
    if (this.destroyed) return;
    const runColors:Record<string,readonly number[]>={};
    for(const [key,color] of Object.entries(value)) if(/^run\.(?:0|[1-9]\d*)\.color$/u.test(key)){
      if(!Array.isArray(color) || color.length!==4 || !color.every(Number.isFinite))
        throw new TypeError('Invalid production text run color');
      runColors[key]=Object.freeze([...color]);
    }
    const next = Object.freeze({...value,...runColors, ...(value.color ? {color: Object.freeze([...value.color]) as readonly [number, number, number, number]} : {})});
    if (Object.entries(next).some(([key,v]) => /^run\.(?:0|[1-9]\d*)\.value$/u.test(key) ? typeof v!=='string' || next.value!==undefined :
      !Object.hasOwn(runColors,key) && !['value','fontSize','tracking','color'].includes(key) && (!(key==='paragraphSpacing' || /^run\.(?:0|[1-9]\d*)\.(?:fontSize|lineHeight|tracking)$/u.test(key)) || !Number.isFinite(v))) || next.value !== undefined && typeof next.value !== 'string'
      || next.fontSize !== undefined && (!Number.isFinite(next.fontSize) || next.fontSize <= 0) || next.tracking !== undefined && !Number.isFinite(next.tracking)
      || next.color !== undefined && (next.color.length !== 4 || next.color.some(channel => !Number.isFinite(channel)))) throw new TypeError('Invalid production text document override');
    const key = JSON.stringify(next); if (key === this.stateDocumentKey) return;
    this.stateDocument = next; this.stateDocumentKey = key; this.textureFailure = undefined; this.textureFailed = false; this.dirty = true; this.requestTexture();
  }
  // Production resolves fonts, bindings, flow and device alignment in one
  // frame. Build only the final outline, before inspecting its revision.
  private requestTexture(): void {
    if (!this.options.deferOutline || !this.outlineCoverage || this.readyWaiters.size) this.flushPendingOutline();
  }
  flushPendingOutline(): void {
    if (this.dirty && !this.updating && this.canvas && !this.destroyed)
      void this.updateTexture().catch(() => {/* Reported by whenReady or the snapshot. */});
  }

  /** Resolves after the latest queued bitmap generation, rather than the first in-flight bitmap. */
  whenReady(): Promise<void> {
    if (this.destroyed) return Promise.reject(new Error('Animation text rasterizer is disposed'));
    this.flushPendingOutline();
    if (this.textureFailed) return Promise.reject(this.textureFailure);
    if (!this.canvas || !this.updating && !this.dirty) return Promise.resolve();
    return new Promise((resolve, reject) => this.readyWaiters.add({resolve, reject}));
  }
  /** Capture only immutable, ready pixels. A mutable Canvas is never a production snapshot. */
  acquireTextureSnapshot(): AnimationTextBitmapSnapshot {
    if (this.destroyed) throw Object.assign(new Error('Animation text rasterizer is disposed'), {code: 'E_HYA_RUNTIME_DISPOSED', path: '$.core.text.bitmap'});
    this.flushPendingOutline();
    if (this.textureFailed) throw this.textureFailure;
    if (this.updating || this.dirty && this.canvas) throw new AnimationTextSnapshotPending(this.whenReady());
    const value = this.texture;
    if (!value || value === this.canvas || typeof (value as ImageBitmap).close !== 'function')
      throw Object.assign(new Error('Core text drawing needs an immutable bitmap host'), {code: 'E_HYA_RUNTIME_HOST_PORT', path: '$.core.text.bitmap'});
    const bitmap = value as ImageBitmap, bytes = bitmap.width * bitmap.height * 4;
    if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new RangeError('Core text bitmap needs finite positive dimensions');
    let retained = this.bitmapSnapshots.get(bitmap);
    if (!retained) {retained = {value: bitmap, generation: this.textureVersion, bytes, refs: 0, retired: false}; this.bitmapSnapshots.set(bitmap, retained);}
    retained.refs++; const owned = retained; let closed = false;
    return Object.freeze({value: bitmap, generation: owned.generation, bytes: owned.bytes, release: () => {
      if (closed) return; closed = true; owned.refs--;
      if (!owned.refs) {this.bitmapSnapshots.delete(bitmap); if (owned.retired) bitmap.close();}
    }});
  }
  private retireTexture(value: TextTexture | null): void {
    if (!value || value === this.canvas) return;
    const bitmap = value as ImageBitmap, retained = this.bitmapSnapshots.get(bitmap);
    if (retained) retained.retired = true; else closeTextTexture(value, this.canvas);
  }
  private settleReady(error?: unknown, failed = false): void {for (const waiter of this.readyWaiters) failed ? waiter.reject(error) : waiter.resolve(); this.readyWaiters.clear();}

  setTime(time: number): void {
    if (!this.animated) return;
    if (this.time === time && !this.dirty) return;
    this.time = time;
    this.dirty = true;
    this.requestTexture();
  }

  invalidateFont(): void {
    for (const prepared of this.outlineFonts.values()) measuredAdvances.delete(prepared);
    this.flowMeasurements.clear();
    this.fontRevision++;
    this.rasterKey = undefined;
    this.dirty = true;
    this.requestTexture();
  }

  setOutputDensity(x: number, y: number, origin?:readonly [number,number]): void {
    if (!this.outlineCoverage || !this.canvas || !Number.isFinite(x+y)) return;
    const ceiling = Math.max(1, Math.min(4, this.component.resolutionScale ?? 2));
    const pixels = (axis: number, scale: number) => Math.max(1, Math.round(Math.max(1,this.component.size[axis]!) * Math.min(ceiling,scale)));
    const width=pixels(0,x), height=pixels(1,y);
    const phase=(n:number)=>{const p=Math.round(n*65536)/65536;return Math.abs(n-Math.round(n))<0.0002?0:p-Math.floor(p);};
    const grid=origin && x>0 && y>0 && x<=ceiling+1e-6 && y<=ceiling+1e-6 ?
      [x,y,phase(origin[0]),phase(origin[1])] as const:undefined;
    if(this.pixelGrid?.[0] === width && this.pixelGrid[1] === height &&
      (grid ? grid.every((value,i)=>value===this.alignedGrid?.[i]) : !this.alignedGrid)) return;
    this.alignedGrid=grid;
    this.pixelGrid=[width,height];
    this.dirty=true;
    this.requestTexture();
  }

  setOutlineFont(family: string, style: 'normal' | 'italic', weight: string | number, font: AnimationOutlineFont | undefined, resource?:string, nativeFamily?:string): void {
    if (this.destroyed) return;
    if(font||nativeFamily){
      const value=Object.freeze({resource,outline:font,nativeFamily:nativeFamily??family,plans:this.shapedRuns}),key=outlineFontKey(family,style,weight,resource);
      this.outlineFonts.set(key,value);
      if(resource!==undefined){
        const familyKey=outlineFontKey(family,style,weight),previous=this.outlineFonts.get(familyKey);
        if(!previous||!previous.ambiguous&&previous.resource===resource)this.outlineFonts.set(familyKey,value);
        else this.outlineFonts.set(familyKey,Object.freeze({nativeFamily:family,ambiguous:true}));
      }
    }
    this.invalidateFont();
  }

  setExpressionData(resource: string, value: unknown): void {
    if (this.destroyed) return;
    this.expressionData.set(resource, value);
    this.dirty = true;
    this.requestTexture();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.settleReady(new Error('Animation text rasterizer is disposed'), true);
    this.dirty = false;
    this.updateToken++;
    this.retireTexture(this.texture);
    this.texture = null;
    this.flowMeasurements.clear();
    this.outlineFonts.clear();
    this.fittedLines.clear();
    this.expressionData.clear();
    if(this.canvas && this.outlineCoverage && !this.samplesCanvas)releaseOutlineSurface(this.canvas);
    if (this.samplesCanvas) this.samplesCanvas.width = this.samplesCanvas.height = 0;
  }

  private copyOutline(canvas: HTMLCanvasElement): ImageBitmap | undefined {
    const surface = new OffscreenCanvas(canvas.width, canvas.height);
    const ctx = surface.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(canvas, 0, 0);
    return surface.transferToImageBitmap();
  }

  async updateTexture(): Promise<void> {
    if (this.destroyed || !this.dirty || this.updating || !this.canvas) return;
    this.textureFailure = undefined; this.textureFailed = false;
    const token = ++this.updateToken;
    this.dirty = false;
    this.updating = true;
    try {
      const time = Number.isFinite(this.time) ? this.time : 0, document = this.evaluateDocument(time);
      // Authored keyframes and expressions are inputs to document resolution, not pixel identity.
      // Preserve time for continuous glyph/style animation, even when the text itself is stable.
      const key = JSON.stringify([document, {...this.component, documents: undefined, expression: undefined}, this.styleSample(time, document), this.fontRevision, this.pixelGrid,this.alignedGrid,[...this.glyphOpacities.values()]]);
      if (key === this.rasterKey) return;
      this.draw(this.canvas, time, document);
      // Only elide a resolved empty string. Whitespace and styled backgrounds may still paint.
      const component = this.component;
      this.emptyBitmap = document.text.length === 0 && !component.backgroundColor?.[3] &&
        !component.lineBackground && !component.styleRuns?.some(run => run.lineBackground);
      const previous = this.texture;
      this.texture = this.canvas;
      this.retireTexture(previous);
      this.textureVersion++;
      if (typeof createImageBitmap !== 'function') {this.rasterKey = key; return;}
      // A completed outline is already in device pixels. Transfer it before
      // this frame takes its immutable snapshot, without an async redraw.
      const bitmap = this.outlineCoverage && typeof OffscreenCanvas === 'function' &&
        typeof OffscreenCanvas.prototype.transferToImageBitmap === 'function'
        ? this.copyOutline(this.canvas) ?? await createImageBitmap(this.canvas, {colorSpaceConversion:'none'})
        : await createImageBitmap(this.canvas, {colorSpaceConversion:'none'});
      if (token !== this.updateToken) { bitmap.close(); return; }
      const retired = this.texture;
      this.texture = bitmap;
      this.textureVersion++;
      this.retireTexture(retired);
      this.rasterKey = key;
    } catch (error) {
      this.textureFailure = error; this.textureFailed = true; this.dirty = false; this.settleReady(error, true); throw error;
    } finally {
      this.updating = false;
      if (this.dirty) void this.updateTexture().catch(() => {/* Exposed by whenReady; callers of updateTexture still receive its rejection. */}); else this.settleReady(this.textureFailure, this.textureFailed);
    }
  }

  /** Shared CPU document resolution; raster drawing consumes this exact result too. */
  evaluateDocument(time: number, state = this.stateDocument): Readonly<ResolvedTextDocument> {
    if (this.destroyed) throw Object.assign(new Error('Animation text rasterizer is disposed'), {code: 'E_HYA_RUNTIME_DISPOSED', path: '$.core.text'});
    if (!Number.isFinite(time)) throw new RangeError('Text evaluation time must be finite');
    const resolved = resolveDocument(this.component, time, this.expressionData);
    const runs=this.component.styleRuns;
    let text=state.value??resolved.text,runRanges;
    if(runs?.length && Object.keys(state).some(key=>key.startsWith('run.') && key.endsWith('.value'))){
      let previous=0,output='';
      runRanges=runs.map((run,i)=>{
        output+=resolved.text.slice(previous,run.start);
        const start=output.length;
        output+=state[`run.${i}.value`]??resolved.text.slice(run.start,run.end);
        previous=run.end;return {start,end:output.length};
      });
      text=output+resolved.text.slice(previous);
    }else if(state.value!==undefined && runs?.length===1 && runs[0]!.start===0 && runs[0]!.end===this.component.text.length){
      runRanges=[{start:0,end:text.length}];
    }
    return Object.freeze({...resolved,text,...(runRanges && {runRanges}), ...(state.fontSize === undefined ? {} : {fontSize: state.fontSize, lineHeight: resolved.lineHeight / resolved.fontSize * state.fontSize}), ...(state.tracking === undefined ? {} : {tracking: state.tracking}), color: Object.freeze([...(state.color ?? resolved.color)]) as readonly [number, number, number, number], state});
  }

  /** A prepared original OpenType font supplies actual CPU metrics; unsupported hosts never synthesize them. */
  evaluateOutlineGlyphLayout(time:number):unknown {
    return this.evaluateGlyphLayout(time,this.measureOutline);
  }

  private readonly measureOutline: AnimationTextMeasure = (text,style)=>{
      const prepared=selectPreparedFont(this.outlineFonts,style);
      const shaped=matchShapedRun(prepared?.plans,text,style);
      if(shaped)return shapedMetrics(shaped,style.fontSize,style.tracking??0);
      const font=prepared?.outline;
      if(!font?.getAdvanceWidth||!font.unitsPerEm||!Number.isFinite(font.ascender)||!Number.isFinite(font.descender))throw Object.assign(new Error('Core glyph evaluation needs a prepared outline font and its actual metrics'),{code:'E_HYA_RUNTIME_HOST_PORT',path:'$.core.text.metrics'});
      const options = {kerning:true,features:{liga:true,rlig:true}};
      return {width:this.outlineCoverage && font.forEachGlyph ? measureOutlineAdvance(prepared!,text,style.fontSize) : font.getAdvanceWidth(text,style.fontSize,options),
        ...outlineVerticalMetrics(font, style.fontSize, this.outlineCoverage)};
  };

  /** Intrinsic measurement must not feed the last solved width back into the next frame. */
  get flowFontRevision(){return this.fontRevision;}
  get flowAnimated(){return this.timeDependent;}
  get flowUsesAuthoredMetrics(){return !this.animated && this.stateDocumentKey === '{}';}

  // Layout and paint share the resolved track values. A held key or a bound
  // override does not change pixels merely because the timeline is running.
  styleSample(time: number, document: Readonly<ResolvedTextDocument>) {
    if (!this.timeDependent) return null;
    const component = this.component, state = document.state;
    if (component.animators?.some(hasAnimatedAnimator)) return time;
    const values = [state?.paragraphSpacing ?? sampled(component.paragraphSpacingTrack, time, [component.paragraphSpacing ?? 0])[0]];
    for (const [i, run] of (component.styleRuns ?? []).entries()) {
      if (run.fontSizeTrack) values.push(state?.[`run.${i}.fontSize`] ?? state?.fontSize ?? sampled(run.fontSizeTrack, time, [run.fontSize ?? document.fontSize])[0]);
      if (run.lineHeightTrack) values.push(state?.[`run.${i}.lineHeight`] ?? sampled(run.lineHeightTrack, time, [run.lineHeight ?? 0])[0]);
      if (run.trackingTrack) values.push(state?.[`run.${i}.tracking`] ?? state?.tracking ?? sampled(run.trackingTrack, time, [run.tracking ?? document.tracking])[0]);
    }
    return values;
  }

  // Only a fully prepared, single-face paragraph can bypass per-instance
  // metrics. Native fallback, shaped runs and animated styles stay local.
  private flowFace(doc: Readonly<ResolvedTextDocument>): AnimationOutlineFont | undefined {
    const source = this.authored;
    if (this.shapedRuns || this.timeDependent || source.expression || source.documents?.length ||
        source.animators?.length || source.text.length > 2048 || (source.styleRuns?.length ?? 0) > 8) return;
    const face = this.outlineFonts.get(outlineFontKey(doc.fontFamily, doc.fontStyle, doc.fontWeight, doc.fontResource));
    const font = face?.outline;
    if (face?.ambiguous || !font?.getAdvanceWidth || !(font.unitsPerEm && font.unitsPerEm > 0) ||
        !Number.isFinite(font.ascender) || !Number.isFinite(font.descender)) return;
    for (const run of source.styleRuns ?? []) {
      const prepared = this.outlineFonts.get(outlineFontKey(run.fontFamily ?? doc.fontFamily,
        run.fontStyle ?? doc.fontStyle, run.fontWeight ?? doc.fontWeight, inheritedCoreFontResource(run,doc)));
      if (prepared?.ambiguous || prepared?.outline !== font) return;
    }
    return font;
  }

  measureFlow(time:number, initial:boolean, available?: number, shared?: FlowTextMeasurements) {
    const document = initial ? this.evaluateDocument(0,{}) : this.evaluateDocument(time);
    const source = this.authored;
    const width = available ?? 1_000_000;
    // Initial and live layout share measurements when both the resolved
    // document and its time-dependent style samples are identical.
    const key = JSON.stringify([width, available === undefined, document, this.styleSample(initial ? 0 : time, document)]);
    const cached = this.flowMeasurements.get(key);
    if (cached) return cached;
    const box: AnimationText2DComponent = {...source,size:[Math.max(1,width),1_000_000],
      ...(available===undefined ? {wrap:'none' as const} : {})};
    const context=this.canvas?.getContext('2d');
    const face = shared && key.length <= 8192 ? this.flowFace(document) : undefined;
    const signature = face && JSON.stringify([key, source, this.fontRevision, this.outlineCoverage,
      context ? (coverageContexts.has(context) ? 'coverage' : 'canvas') : 'cpu']);
    let size = face && signature ? shared!.get(face, signature) : undefined;
    if (!size) {
      const measure=context ? canvasTextMeasure(context,this.outlineFonts) : this.measureOutline;
      const result=snapshotCoreTextLayout(box,document,initial?0:time,measure,true) as {contentSize:readonly number[]};
      size = result.contentSize;
      if (face && signature && signature.length <= 16384) shared!.put(face, signature, size);
    }
    if (key.length <= 8192) {
      if (this.flowMeasurements.size >= 4) this.flowMeasurements.delete(this.flowMeasurements.keys().next().value!);
      this.flowMeasurements.set(key, size);
    }
    return size;
  }

  setFlowDelta(dw:number,dh:number) {
    const [w,h]=this.authored.size;
    const width=Math.max(1,w+dw),height=Math.max(1,h+dh);
    if (this.component.size[0]===width && this.component.size[1]===height) return;
    if (Math.max(width,height)>16384 || !Number.isFinite(width+height)) throw new RangeError('Text layout size exceeds limit');
    // Flow keeps the authored top-left corner. The coverage grid uses the
    // component center, so it must move by half the size delta as well.
    const [cx,cy]=this.authored.position ?? [0,0];
    this.layoutComponent={...this.authored,size:[width,height],position:[cx+(width-w)/2,cy+(height-h)/2]};
    this.options.resizePaintBox?.(width,height,0,0);
    this.dirty=true;
    this.requestTexture();
  }

  /** Internal CPU glyph layout; the real draw path consumes the same plain/styled plan. */
  evaluateGlyphLayout(time:number,measure:AnimationTextMeasure):unknown {return snapshotCoreTextLayout(this.component,this.evaluateDocument(time),time,measure);}

  private draw(canvas: HTMLCanvasElement, time: number, document = this.evaluateDocument(time)): void {
    const component = this.component;
    // Layout uses authored units. Only the backing bitmap needs integer pixels.
    const width = Math.max(1, component.size[0]);
    const height = Math.max(1, component.size[1]);
    const dpr = Math.max(1, Math.min(4, component.resolutionScale ?? 2));
    const factor=this.options.outlineCoverage==='msaa4'?2:1;
    const surface=factor===1 ? canvas : (this.samplesCanvas ??= canvas.ownerDocument.createElement('canvas'));
    if (!this.outlineCoverage) {
      canvas.width = Math.ceil(width*dpr);
      canvas.height = Math.ceil(height*dpr);
    }
    // The outline path composites GPU masks and never reads pixels back.
    const context = surface.getContext('2d', {willReadFrequently: !this.outlineCoverage});
    if (!context) return;
    if (this.outlineCoverage) coverageContexts.add(context);
    // Fitted and background-aligned runs construct paths before layout.
    // Preserve the existing positioned pen for ordinary text draws.
    if (component.fit === 'font-size' || component.lineBackground) localGlyphContexts.add(context);
    if (factor===2) multisampleOutlines.add(context);
    context.textRendering = 'geometricPrecision';
    context.fontKerning = 'normal';
    const padding = Math.max(0, component.padding ?? 0);
    const contentWidth = Math.max(1, width - padding * 2), contentHeight = Math.max(1, height - padding * 2);
    const hasRuns=Boolean(component.styleRuns?.length);
    // Breaks depend on resolved horizontal metrics. Re-evaluate line heights,
    // paint styles and paragraph spacing even if the same breaks still fit.
    let wraps: Map<number, StyledLine[]> | undefined;
    if (hasRuns && this.outlineCoverage && component.fit === 'font-size' &&
        document.text.length <= 512 && !component.animators?.length) {
      const {baseStyle,runStyles} = resolveRunStyles(component,document,time,1,false);
      const horizontal = (style: ResolvedRunStyle) => [style.fontResource,style.fontFamily,
        style.fontSize,style.fontWeight,style.fontStyle,style.tracking];
      const inputs = JSON.stringify([this.fontRevision,contentWidth,component.wrap,document.text,
        horizontal(baseStyle),runStyles.map(run => [run.start,run.end,horizontal(run.style)])]);
      if (inputs !== this.fitInputs) {
        this.fittedLines.clear();
        this.fitInputs = inputs;
      }
      wraps = this.fittedLines;
    }
    const plan=hasRuns ? evaluateStyledTextLayout(canvasTextMeasure(context,this.outlineFonts),component,document,time,padding,contentWidth,contentHeight,wraps) : undefined;
    let paintWidth=component.size[0], paintHeight=component.size[1];
    if (this.outlineCoverage && component.fit==='font-size' && plan && this.options.resizePaintBox) {
      // Rive still paints all lines if the minimum allowed font cannot fit.
      // Size the texture to the lines but keep line breaking and fitting in the authored box.
      for (const line of plan.layouts) {
        paintWidth=Math.max(paintWidth,line.x+line.metrics.width);
        paintHeight=Math.max(paintHeight,line.top+line.height);
      }
    }
    const px=this.pixelGrid?.[0] ?? Math.max(1,Math.ceil(width*dpr));
    const py=this.pixelGrid?.[1] ?? Math.max(1,Math.ceil(height*dpr));
    const baseX=this.pixelGrid && component.size[0]>0?px/component.size[0]:dpr;
    const baseY=this.pixelGrid && component.size[1]>0?py/component.size[1]:dpr;
    const [sx,sy,gridX,gridY]=this.alignedGrid??[baseX,baseY,0,0];
    let tx=gridX,ty=gridY;
    if (this.outlineCoverage && (!component.overflow || component.overflow==='visible') && plan && !plan.animators.length && this.options.resizePaintBox) {
      let left=0,top=0;
      for (const line of plan.layouts) {
        const glyphs=line.line.glyphs;
        for (let start=0,end=0;start<glyphs.length;start=end) {
          const style=glyphs[start]!.style;
          for(end=start+1;end<glyphs.length && glyphs[end]!.style.key===style.key;end++) {}
          const prepared=selectPreparedFont(this.outlineFonts,style);
          if (!prepared?.plans?.get(style.key ?? 0)?.transformedInk) continue;
          const text=glyphs.slice(start,end).map(glyph=>glyph.value).join('');
          const run=matchShapedRun(prepared.plans,text,style);
          if (!run?.transformedInk) continue;
          const outline=shapedCommands(run,line.x+line.metrics.offsets[start]!,line.baseline,style.fontSize,style.tracking);
          for (const command of outline) {
            for(const [x,y] of [[command.x,command.y],[command.x1,command.y1],[command.x2,command.y2]]) {
              if(x===undefined || y===undefined) continue;
              left=Math.min(left,x-1/sx); top=Math.min(top,y-1/sy);
              paintWidth=Math.max(paintWidth,x+1/sx); paintHeight=Math.max(paintHeight,y+1/sy);
            }
          }
        }
      }
      tx+=Math.ceil(-left*sx); ty+=Math.ceil(-top*sy);
    }
    const dimension=(extent:number,scale:number,offset:number)=>Math.max(1,Math.min(4096,Math.ceil(extent*scale+offset-0.0001)));
    if (this.outlineCoverage) {
      canvas.width=!tx && !this.alignedGrid && paintWidth===component.size[0]?px:dimension(paintWidth,sx,tx);
      canvas.height=!ty && !this.alignedGrid && paintHeight===component.size[1]?py:dimension(paintHeight,sy,ty);
    }
    const scaleX=(this.alignedGrid || tx) && paintWidth>0?Math.min(sx,(canvas.width-tx)/paintWidth):paintWidth===component.size[0]?baseX:canvas.width/paintWidth;
    const scaleY=(this.alignedGrid || ty) && paintHeight>0?Math.min(sy,(canvas.height-ty)/paintHeight):paintHeight===component.size[1]?baseY:canvas.height/paintHeight;
    if (this.outlineCoverage) this.options.resizePaintBox?.(canvas.width/scaleX,canvas.height/scaleY,-tx/scaleX,-ty/scaleY);
    if (factor===2) { surface.width=canvas.width*2; surface.height=canvas.height*2; }
    context.setTransform(factor*scaleX,0,0,factor*scaleY,factor*tx,factor*ty);
    // Ask the browser text shaper for geometric precision so Canvas does
    // not snap small embedded
    // fonts to the host platform's UI-text hinting grid.
    context.textRendering = 'geometricPrecision';
    context.fontKerning = 'normal';
    context.clearRect(0, 0, width, height);
    const background = component.backgroundColor;
    if (background && background[3] > 0) {
      context.fillStyle = cssColor(background);
      context.fillRect(0, 0, width, height);
    }
    if (plan) {
      drawStyledText(context, component, document, time, plan, this.outlineFonts,this.glyphOpacities);
      if (factor===2) canvas.getContext('2d')!.drawImage(surface,0,0,canvas.width,canvas.height);
      return;
    }
    const outlineFont=selectPreparedFont(this.outlineFonts,document)?.outline;
    const plain=evaluatePlainTextLayout(component,document,time,padding,contentWidth,contentHeight,canvasTextMeasure(context,this.outlineFonts));
    context.font=textFont({...document,fontSize:plain.fontSize},this.outlineFonts);context.textBaseline='alphabetic';context.textAlign='left';
    for(const layout of plain.layouts){
      if(component.lineBackground)drawJoinedLineBackground(context,component.lineBackground,[{left:layout.x,top:layout.top,right:layout.x+layout.width,bottom:layout.top+layout.height}]);
      if(plain.rendering==='run'){if(outlineFont)drawOpenTypeText(context,outlineFont,layout.line.join(''),layout.x,layout.baseline,plain.fontSize,document.color);else{context.fillStyle=cssColor(document.color);context.fillText(layout.line.join(''),layout.x,layout.baseline);}continue;}
      for(const glyph of layout.glyphs){
        const state=glyph.state;context.save();context.translate(glyph.centerX,glyph.baseline);context.rotate(state.rotation);context.scale(state.scaleX,state.scaleY);context.globalAlpha=state.opacity;context.fillStyle=cssColor(state.color);
        if(outlineFont)drawOpenTypeText(context,outlineFont,glyph.value,-glyph.advance/2,0,plain.fontSize,state.color);else context.fillText(glyph.value,-glyph.advance/2,0);context.restore();
      }
    }
    if (factor===2) canvas.getContext('2d')!.drawImage(surface,0,0,canvas.width,canvas.height);
  }
}

export interface AnimationTextMetricStyle {
 readonly key?:number;readonly tracking?:number;
 readonly fontResource?:string|undefined;
 readonly fontFamily:string;readonly fontSize:number;readonly fontWeight:string|number;readonly fontStyle:'normal'|'italic';
}
export interface AnimationTextMetric {readonly width:number;readonly ascent:number;readonly descent:number;readonly clusterAdvances?:ReadonlyMap<number,number>;}
export type AnimationTextMeasure=(text:string,style:AnimationTextMetricStyle)=>AnimationTextMetric;

function outlineVerticalMetrics(font: AnimationOutlineFont, size: number, quantize: boolean) {
  // Rive shapes embedded fonts on HarfBuzz's 2048-unit normalized em grid.
  const scale = (units: number) => {
    const em = units / font.unitsPerEm!;
    return (quantize ? Math.round(em * 2048) / 2048 : em) * size;
  };
  const os2 = font.tables?.os2;
  if (quantize && ((os2?.fsSelection ?? 0) & 0x80) && Number.isFinite(os2?.sTypoAscender) && Number.isFinite(os2?.sTypoDescender))
    return {ascent:scale(os2!.sTypoAscender!),descent:-scale(os2!.sTypoDescender!)};
  return {ascent: scale(font.ascender!), descent: -scale(font.descender!)};
}

// Styled layout asks for whole runs and every prefix, often on multiple passes.
// Store only measured widths, never glyphs or live canvas state. Prepared faces
// keep distinct font resources and revisions separate, even with the same family.
const measuredAdvances = new WeakMap<PreparedAnimationFont, Map<string,number>>();
function measureOutlineAdvance(prepared:PreparedAnimationFont, text:string, size:number):number {
  const options={kerning:true,features:{liga:true,rlig:true}};
  if(text.length>256) return positionedGlyphs(prepared.outline!,text,size,options);
  // The same prefixes are measured at many sizes during font-size fitting.
  // Integer pixel sizes use exact multiples of 1/2048; preserve the original
  // per-glyph addition order for fractional sizes.
  const normalized=Number.isSafeInteger(size) && size>0 && size<=16384;
  const key=(normalized ? 'em' : size)+':'+text;
  let widths=measuredAdvances.get(prepared);
  const hit=widths?.get(key);
  if(hit!==undefined) return normalized ? hit*size/2048 : hit;
  const width=positionedGlyphs(prepared.outline!,text,normalized ? 2048 : size,options);
  if(!widths) measuredAdvances.set(prepared,widths=new Map());
  if(widths.size>=512) widths.delete(widths.keys().next().value!);
  widths.set(key,width);
  return normalized ? width*size/2048 : width;
}

/** Adapter to the existing real browser metric source; pure layout never needs a Canvas-shaped object. */
function canvasTextMeasure(context:CanvasRenderingContext2D,fonts?:ReadonlyMap<string,PreparedAnimationFont>):AnimationTextMeasure {
 return (text,style)=>{
  const prepared=fonts?selectPreparedFont(fonts,style):undefined;
  const shaped=matchShapedRun(prepared?.plans,text,style);
  if(shaped)return shapedMetrics(shaped,style.fontSize,style.tracking??0);
  const font=prepared?.outline;
  const options={kerning:true,features:{liga:true,rlig:true}};
  const browserMetrics=()=>{
    context.font=textFont(style,fonts);
    setCanvasLetterSpacing(context,0);
    return context.measureText(text);
  };
  const outlineWidth=coverageContexts.has(context) && font?.forEachGlyph
    ? measureOutlineAdvance(prepared!,text,style.fontSize)
    : font?.getAdvanceWidth?.(text,style.fontSize,options);
  const sample=outlineWidth===undefined ? browserMetrics() : undefined;
  const width=outlineWidth??sample!.width;
  if(!Number.isFinite(width)||width<0)throw new RangeError('Font advance must be finite and non-negative');
  // Use the same face metrics as outline evaluation. Browser text bounds can
  // vary with the active canvas transform and fallback font metrics.
  if (font?.unitsPerEm && font.unitsPerEm>0 && Number.isFinite(font.ascender) && Number.isFinite(font.descender)) {
    return {width,...outlineVerticalMetrics(font, style.fontSize, coverageContexts.has(context))};
  }
  const bounds=sample??browserMetrics();
  return {width,ascent:positiveMetric(bounds.fontBoundingBoxAscent,bounds.actualBoundingBoxAscent,style.fontSize*.8),descent:positiveMetric(bounds.fontBoundingBoxDescent,bounds.actualBoundingBoxDescent,style.fontSize*.2)};
 };
}

function evaluatePlainTextLayout(component:Readonly<AnimationText2DComponent>,document:ResolvedTextDocument,time:number,padding:number,contentWidth:number,contentHeight:number,metric:AnimationTextMeasure) {
 let fontSize=document.fontSize,lineHeight=document.lineHeight,tracking=document.tracking;
 let baselineOffset=0;
 const measure=(value:string)=>metric(value,{...document,fontSize}).width;
 const canShapeRun=()=>!(component.animators?.length)&&Math.abs(tracking)<1e-6;
 let lines=layoutTextLines(document.text,contentWidth,component.wrap??'none',tracking,measure,canShapeRun());
 if((component.fit==='scale'||component.fit==='font-size')&&lines.length>0){
  const measuredWidth=Math.max(...lines.map(line=>measuredLineWidth(line,tracking,measure,canShapeRun())),1),measuredHeight=Math.max(1,lines.length*lineHeight);
  const baseline=component.fit==='scale' && component.fitFromBaseline===true ? fontSize : 0;
  const continuousScale=uniformTextFit(measuredWidth,measuredHeight,contentWidth,contentHeight,baseline),scale=component.fit==='font-size'?Math.max(1,Math.floor(fontSize*continuousScale))/Math.max(1,fontSize):continuousScale;
  fontSize*=scale;lineHeight*=scale;tracking*=scale;
  baselineOffset=baseline*(1-scale);
  if (scale===0) lines=[];
  else if(component.fit==='font-size') lines=layoutTextLines(document.text,contentWidth,component.wrap??'none',tracking,measure,canShapeRun());
 }
 const animators=component.animators??[],selectorPlans=animators.map(animator=>createSelectorIndexPlan(lines,animator));
 lineHeight=Math.max(1,lineHeight);const textHeight=lines.length*lineHeight;let top=padding;
 const vertical=component.verticalAlign??'middle';if(vertical==='top')top+=baselineOffset;else if(vertical==='middle')top+=Math.max(0,(contentHeight-textHeight)/2);else if(vertical==='bottom')top+=Math.max(0,contentHeight-textHeight);
 let globalIndex=0;
 const layouts=lines.map((line,lineIndex)=>{
  const advances=line.map(measure),width=measuredLineWidth(line,tracking,measure,canShapeRun());let x=padding;
  if(document.textAlign==='center')x+=Math.max(0,(contentWidth-width)/2);else if(document.textAlign==='right')x+=Math.max(0,contentWidth-width);
  const baseline=top+lineIndex*lineHeight+fontSize,start=x;
  const glyphs=line.map((value,index)=>{
   const advance=advances[index]??0,state=resolveGlyphState(animators,selectorPlans,time,globalIndex++,document.color),glyph={value,advance,x,centerX:x+advance/2+state.x,baseline:baseline+state.y,state};x+=advance+tracking+state.tracking;return glyph;
  });
  return {line,glyphs,x:start,baseline,top:baseline-fontSize,height:lineHeight,width};
 });
 return {layouts,fontSize,lineHeight,tracking,animators,document,rendering:canShapeRun()?'run' as const:'glyphs' as const,contentSize:[Math.max(0,...layouts.map(line=>line.width)),textHeight] as const};
}

/** Produces an immutable logical plan; font metrics must come from an explicit real metric source. */
function snapshotCoreTextLayout(component:Readonly<AnimationText2DComponent>,document:ResolvedTextDocument,time:number,measure:AnimationTextMeasure,sizeOnly=false) {
 if(typeof measure!=='function')throw Object.assign(new Error('Core glyph layout requires a real font metric port'),{code:'E_HYA_RUNTIME_HOST_PORT',path:'$.core.text.metrics'});
 const metric:AnimationTextMeasure=(text,style)=>{const value=measure(text,Object.freeze({fontFamily:style.fontFamily,fontSize:style.fontSize,fontWeight:style.fontWeight,fontStyle:style.fontStyle,fontResource:style.fontResource,...(style.key!==undefined&&{key:style.key}),...(style.tracking!==undefined&&{tracking:style.tracking})}));if(!value||[value.width,value.ascent,value.descent].some(v=>!Number.isFinite(v)||v<0))throw Object.assign(new Error('Core text metrics must be finite and non-negative'),{code:'E_HYA_RUNTIME_TEXT',path:'$.core.text.metrics'});return value;};
 const width=Math.max(1,component.size[0]),height=Math.max(1,component.size[1]),padding=Math.max(0,component.padding??0),contentWidth=Math.max(1,width-padding*2),contentHeight=Math.max(1,height-padding*2);
 let output:unknown;
 if((component.styleRuns?.length??0)>0){
  // Intrinsic sizing needs the same wrapping, font fitting and block
  // metrics, but no glyph positions, selectors or serialized draw plan.
  if (sizeOnly) {
    const {metrics}=measureStyledContent(metric,component,document,time,contentWidth,contentHeight);
    return {contentSize:Object.freeze([metrics.width,metrics.height])};
  }
  const plan=evaluateStyledTextLayout(metric,component,document,time,padding,contentWidth,contentHeight);
  let index=0;
  output={kind:'styled',size:[width,height],contentSize:[plan.metrics.width,plan.metrics.height],lines:plan.layouts.map(layout=>{const glyphs=plan.glyphPlans.slice(index,index+layout.line.glyphs.length);index+=glyphs.length;return{x:layout.x,top:layout.top,width:layout.metrics.width,height:layout.height,baseline:layout.baseline,glyphs};})};
 }else{
  const plan=evaluatePlainTextLayout(component,document,time,padding,contentWidth,contentHeight,metric);
  if (sizeOnly) return {contentSize:Object.freeze([...plan.contentSize])};
  output={kind:'plain',rendering:plan.rendering,size:[width,height],contentSize:plan.contentSize,fontSize:plan.fontSize,lineHeight:plan.lineHeight,tracking:plan.tracking,lines:plan.layouts};
 }
 const copy=JSON.parse(JSON.stringify(output)) as unknown;
 const freeze=(value:unknown):void=>{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}};freeze(copy);return copy;
}

function uniformTextFit(width:number,height:number,availableWidth:number,availableHeight:number,baseline:number):number {
  const vertical = height <= availableHeight ? 1
    : height <= baseline ? 0 : (availableHeight - baseline) / (height - baseline);
  return Math.max(0,Math.min(1,availableWidth / Math.max(1,width),vertical));
}

function measureStyledContent(measure:AnimationTextMeasure,component:Readonly<AnimationText2DComponent>,document:ResolvedTextDocument,time:number,contentWidth:number,contentHeight:number,wraps?:Map<number,StyledLine[]>) {
  const wrap = (size: number) => {
    const cached = wraps?.get(size);
    if (cached) {
      const {baseStyle,runStyles} = resolveRunStyles(component,document,time,size,false);
      const styles = [baseStyle,...runStyles.map(run => run.style)];
      return cached.map(line => ({...line, glyphs: line.glyphs.map(glyph =>
        ({...glyph, style: styles[glyph.style.key]!}))}));
    }
    const lines = layoutStyledText(measure, component, document, contentWidth, size, false, time);
    if (wraps) {
      if (wraps.size >= 16) wraps.delete(wraps.keys().next().value!);
      wraps.set(size, lines);
    }
    return lines;
  };
  let scale = 1;
  let scaleLineMetrics = false;
  let baselineOffset = 0;
  const paragraphSpacing = document.state?.paragraphSpacing ?? sampled(component.paragraphSpacingTrack, time, [component.paragraphSpacing ?? 0])[0] ?? 0;
  let lines = wrap(scale);
  if (component.fit === 'font-size' && lines.length > 0) {
    const maxFontSize = Math.max(document.fontSize, ...lines.flatMap(line => line.glyphs.map(glyph => glyph.style.fontSize)));
    let low = 1; let high = Math.max(1, Math.floor(maxFontSize)); let best = 1;
    while (low <= high) {
      const candidate = low + Math.floor((high - low) / 2);
      const candidateScale = candidate / Math.max(1, maxFontSize);
      const candidateLines = wrap(candidateScale);
      const candidateMetrics = measureStyledBlock(measure, candidateLines, document, paragraphSpacing, candidateScale, false);
      if (candidateMetrics.width <= contentWidth && candidateMetrics.height <= contentHeight) {
        best = candidate; low = candidate + 1;
      } else high = candidate - 1;
    }
    scale = best / Math.max(1, maxFontSize);
    // Font-size fitting preserves authored custom line boxes while
    // stepping the top font size; uniform scaling also scales line metrics.
    scaleLineMetrics = false;
    lines = wrap(scale);
  } else if (component.fit === 'scale' && lines.length > 0) {
    const metrics = measureStyledBlock(measure, lines, document, paragraphSpacing, scale, false);
    const baseline = component.fitFromBaseline === true
      ? measureStyledLine(measure,lines[0]!.glyphs,document,1,false).naturalAscent : 0;
    scale = uniformTextFit(metrics.width,metrics.height,contentWidth,contentHeight,baseline);
    baselineOffset = baseline * (1-scale);
    scaleLineMetrics = true;
    // A uniform fit transforms the already shaped lines; shrinking must not reflow words.
    const styles = new Map<ResolvedRunStyle,ResolvedRunStyle>();
    lines = scale===0 ? [] : lines.map(line => ({...line,glyphs:line.glyphs.map(glyph => {
      let style=styles.get(glyph.style);
      if (!style) {
        style=scaledRunStyle(glyph.style,glyph.style.lineBackground,glyph.style.key,scale);
        styles.set(glyph.style,style);
      }
      return {...glyph,style};
    })}));
  }
  const metrics = measureStyledBlock(measure, lines, document, paragraphSpacing, scale, scaleLineMetrics);
  return {lines, metrics, scale, scaleLineMetrics, baselineOffset, paragraphSpacing};
}

function evaluateStyledTextLayout(measure:AnimationTextMeasure,component:Readonly<AnimationText2DComponent>,document:ResolvedTextDocument,time:number,padding:number,contentWidth:number,contentHeight:number,wraps?:Map<number,StyledLine[]>) {
  const {lines, metrics, scale, scaleLineMetrics, baselineOffset, paragraphSpacing} =
    measureStyledContent(measure,component,document,time,contentWidth,contentHeight,wraps);
  let top = padding;
  const vertical = component.verticalAlign ?? 'middle';
  if (vertical === 'top') top += baselineOffset;
  else if (vertical === 'middle') top += Math.max(0, (contentHeight - metrics.height) / 2);
  else if (vertical === 'bottom') top += Math.max(0, contentHeight - metrics.height);
  const glyphLines = lines.map(line => line.glyphs.map(glyph => glyph.value));
  const animators = component.animators ?? [];
  const selectorPlans = animators.map(animator => createSelectorIndexPlan(glyphLines, animator));
  const layouts: StyledLineLayout[] = [];
  let firstLine = true;
  for (const line of lines) {
    const lineMetrics = measureStyledLine(measure, line.glyphs, document, scale, scaleLineMetrics);
    let x = padding;
    if (document.textAlign === 'center') x += Math.max(0, (contentWidth - lineMetrics.width) / 2);
    else if (document.textAlign === 'right') x += Math.max(0, contentWidth - lineMetrics.width);
    const lineHeight = firstLine
      ? lineMetrics.naturalAscent + lineMetrics.descent
      : lineMetrics.ascent + lineMetrics.descent;
    const baseline = top + (firstLine ? lineMetrics.naturalAscent : lineMetrics.ascent);
    layouts.push({ line, metrics: lineMetrics, x, top, baseline, height: lineHeight });
    top += lineHeight;
    if (line.paragraphEnd && line !== lines[lines.length - 1]) top += Math.max(0, paragraphSpacing) * (scaleLineMetrics ? scale : 1);
    firstLine = false;
  }

  let glyphIndex=0;
  const glyphPlans=layouts.flatMap(layout=>{let trackingOffset=0;return layout.line.glyphs.map((glyph,index)=>{const advance=layout.metrics.advances[index]??0,state=resolveGlyphState(animators,selectorPlans,time,glyphIndex++,glyph.style.color),x=layout.x+layout.metrics.offsets[index]!+trackingOffset;trackingOffset+=state.tracking;return {value:glyph.value,style:glyph.style,advance,x,centerX:x+advance/2+state.x,baseline:layout.baseline+state.y,state};});});
  return {layouts,metrics,animators,selectorPlans,glyphPlans};
}

function drawStyledText(
  context: CanvasRenderingContext2D,
  component: Readonly<AnimationText2DComponent>,
  document: ResolvedTextDocument,
  time: number,
  plan: ReturnType<typeof evaluateStyledTextLayout>,
  outlineFonts: ReadonlyMap<string, PreparedAnimationFont>,
  glyphOpacities:ReadonlyMap<string,number>,
): void {
  context.textBaseline = 'alphabetic';
  context.textAlign = 'left';
  const {layouts,animators,selectorPlans,glyphPlans}=plan;

  // Accumulate every glyph rectangle owned by a style, union
  // touching lines into one contour, and paint all backgrounds before any
  // glyph paths. Keeping the geometry grouped by style key preserves both the
  // stepped outline between unequal line widths and the background-before-glyph paint order.
  const backgroundGroups = new Map<number, {
    background: NonNullable<ResolvedRunStyle['lineBackground']>;
    rects: BackgroundRect[];
  }>();
  for (const layout of layouts) {
    const { line, metrics: lineMetrics, x } = layout;
    let segmentStart = 0;
    while (segmentStart < line.glyphs.length) {
      const style = line.glyphs[segmentStart]!.style;
      const background = style.lineBackground;
      let segmentEnd = segmentStart + 1;
      while (segmentEnd < line.glyphs.length
        && line.glyphs[segmentEnd]!.style.key === style.key) segmentEnd++;
      if (background) {
        const segmentX = x + lineMetrics.offsets[segmentStart]!;
        const segmentWidth = lineMetrics.offsets[segmentEnd]! - lineMetrics.offsets[segmentStart]!;
        const group = backgroundGroups.get(style.key) ?? { background, rects: [] };
        group.rects.push({
          left: segmentX,
          top: layout.top,
          right: segmentX + segmentWidth + (coverageContexts.has(context) ? style.tracking : 0),
          bottom: layout.top + layout.height,
        });
        backgroundGroups.set(style.key, group);
      }
      segmentStart = segmentEnd;
    }
  }
  for (const group of backgroundGroups.values()) {
    drawJoinedLineBackground(context, group.background, group.rects);
  }

  let globalIndex = 0;
  for (const layout of layouts) {
    const { line, metrics: lineMetrics, x, baseline } = layout;
    if (animators.length === 0) {
      // Rive builds the outline in line space, then applies horizontal
      // alignment. Baking the offset into the controls first changes
      // float32 tangent signs at nearly horizontal or vertical edges.
      const translate = x !== 0 && coverageContexts.has(context) && typeof context.translate === 'function';
      if (translate) {
        context.save();
        context.translate(x, 0);
      }
      try {
        drawShapedStyleSegments(context, line.glyphs, lineMetrics.offsets, translate ? 0 : x, baseline, outlineFonts, glyphOpacities);
      } finally {
        if (translate) context.restore();
      }
      globalIndex += line.glyphs.length;
    } else for (let glyphIndex = 0; glyphIndex < line.glyphs.length; glyphIndex++, globalIndex++) {
      const glyph = line.glyphs[glyphIndex]!;
      const advance = lineMetrics.advances[glyphIndex] ?? 0;
      const prepared = glyphPlans[globalIndex]!, state = prepared.state;
      const centerX = prepared.centerX;
      context.save();
      context.font = textFont(glyph.style,outlineFonts);
      context.translate(centerX, prepared.baseline);
      context.rotate(state.rotation);
      context.scale(state.scaleX, state.scaleY);
      context.globalAlpha = state.opacity;
      context.fillStyle = cssColor(state.color);
      context.fillText(glyph.value, -advance / 2, 0);
      context.restore();
    }
  }
}

function drawShapedStyleSegments(
  context: CanvasRenderingContext2D,
  glyphs: readonly StyledGlyph[],
  offsets: readonly number[],
  x: number,
  baseline: number,
  outlineFonts: ReadonlyMap<string, PreparedAnimationFont>,
  glyphOpacities:ReadonlyMap<string,number>,
): void {
  let start = 0;
  while (start < glyphs.length) {
    let end = start + 1;
    while (end < glyphs.length && glyphs[end]!.style.key === glyphs[start]!.style.key) end++;
    const style = glyphs[start]!.style;
    const text = glyphs.slice(start, end).map(glyph => glyph.value).join('');
    const prepared = selectPreparedFont(outlineFonts,style);
    const outlineFont=prepared?.outline, shaped=matchShapedRun(prepared?.plans,text,style);
    if(shaped?.opacityGroups?.length){
      const alphas=shaped.positions.map((_,index)=>shaped.opacityGroups!.reduce((alpha,group)=>{
        const live=glyphOpacities.get(group.source),v=live!==undefined && Number.isFinite(live)?live:group.base,t=group.weights[index]!;
        return group.invert?alpha*(1-t)+v*t:alpha*v*t;
      },1));
      const buckets=new Map<number,OutlineCommand[]>();
      appendShapedCommands(shaped,x+offsets[start]!,baseline,style.fontSize,style.tracking,i=>{
        const alpha=alphas[i]!;
        if(alpha<=0)return;
        let commands=buckets.get(alpha);
        if(!commands){commands=[];buckets.set(alpha,commands);}
        return commands;
      });
      for(const alpha of [...buckets.keys()].sort((a,b)=>a===1?-1:b===1?1:a-b)){
        const commands=buckets.get(alpha)!;
        paintGlyphCoverage(context,commands,[style.color[0],style.color[1],style.color[2],Math.round(Math.fround(255*Math.fround(style.color[3]*alpha)))/255],shaped.transformedInk,shapedWinding(shaped));
      }
    } else if (shaped) {
      paintGlyphCoverage(context,shapedCommands(shaped,x+offsets[start]!,baseline,style.fontSize,style.tracking),style.color,shaped.transformedInk,shapedWinding(shaped));
    } else if (outlineFont && (coverageContexts.has(context) || Math.abs(style.tracking) < 1e-6)) {
      drawOpenTypeText(context, outlineFont, text, x + offsets[start]!, baseline, style.fontSize, style.color, style.tracking);
    } else {
      context.font = textFont(style,outlineFonts);
      setCanvasLetterSpacing(context, style.tracking);
      context.fillStyle = cssColor(style.color);
      context.fillText(text, x + offsets[start]!, baseline);
    }
    start = end;
  }
  setCanvasLetterSpacing(context, 0);
}

function outlineFontKey(family: string, style: 'normal' | 'italic', weight: string | number,resource?:string): string {
  return JSON.stringify([resource??null,family,style,String(weight)]);
}
interface PreparedAnimationFont {
 readonly plans?: ReturnType<typeof readShapedRuns>;
 readonly resource?:string|undefined;
 readonly outline?:AnimationOutlineFont|undefined;
 readonly nativeFamily:string;
 readonly ambiguous?:boolean;
}
type CoreFontSelection=Pick<AnimationTextMetricStyle,'fontFamily'|'fontWeight'|'fontStyle'> & {readonly fontResource?:string|undefined};
function selectPreparedFont(fonts:ReadonlyMap<string,PreparedAnimationFont>,style:CoreFontSelection):PreparedAnimationFont|undefined {
 const value=fonts.get(outlineFontKey(style.fontFamily,style.fontStyle,style.fontWeight,style.fontResource));
 if(value?.ambiguous)throw Object.assign(new Error('Core font family resolves to multiple resources; declare the active fontResource'),{code:'E_HYA_RUNTIME_HOST_PORT',path:'$.core.text.fontResource',capability:'core-text'});
 return value;
}
function inheritedCoreFontResource(value:Readonly<{fontResource?:string|undefined;fontFamily?:string|undefined;fontStyle?:'normal'|'italic'|undefined;fontWeight?:string|number|undefined}>,base:CoreFontSelection):string|undefined {
 if(value.fontResource!==undefined)return value.fontResource;
 if((value.fontFamily??base.fontFamily)!==base.fontFamily||(value.fontStyle??base.fontStyle)!==base.fontStyle||String(value.fontWeight??base.fontWeight)!==String(base.fontWeight))return undefined;
 return base.fontResource;
}


// Convert quadratic outlines in the glyph's local em square. Elevating
// after adding a large baseline loses the small differences that determine
// the tangent at a horizontal edge.
function appendOutlineGlyph(commands: OutlineCommand[], path: AnimationOutlinePath,
  left: number, baseline: number, size: number, units = 1): void {
  const f = Math.fround;
  // The font backend scales integer design coordinates with a single
  // precision reciprocal before converting quadratics into cubic segments.
  // A double division can move a horizontal handle to the other AA corner.
  const reciprocal = f(1 / units);
  const em = (v: number) => f(v * reciprocal);
  const control = (end: number, handle: number) => f(em(end) + f(f(em(handle) - em(end)) * f(2 / 3)));
  const x = (v: number) => f(f(left) + f(v * size));
  const y = (v: number) => f(f(baseline) + f(v * size));
  let previous: OutlineCommand | undefined;
  for (const op of path.commands) {
    if (op.type === 'Z') { commands.push(op); previous = undefined; continue; }
    const end = {x:x(em(op.x!)), y:y(em(op.y!))};
    if (op.type === 'Q' && previous) {
      commands.push({type:'C', ...end,
        x1:x(control(previous.x!,op.x1!)), y1:y(control(previous.y!,op.y1!)),
        x2:x(control(op.x!,op.x1!)), y2:y(control(op.y!,op.y1!))});
    } else if (op.type === 'C') {
      commands.push({type:'C', ...end, x1:x(em(op.x1!)), y1:y(em(op.y1!)), x2:x(em(op.x2!)), y2:y(em(op.y2!))});
    } else commands.push({type:op.type,...end});
    previous = op;
  }
}

// Determine the outer contour per glyph, including implicit closing lines.
// A font may use either orientation. Mixed runs retain nonzero winding.
function outlineDirection(commands: OutlineCommand[], start: number): number {
  let x=0, y=0, area=0, outer=0, x0=0, y0=0;
  for (let i=start;i<commands.length;i++) {
    const op=commands[i]!;
    if (op.type==='M') { x=x0=op.x!; y=y0=op.y!; area=0; continue; }
    if (op.type==='Z') {
      area+=x*y0-y*x0;
      if (Math.abs(area)>Math.abs(outer)) outer=area;
      continue;
    }
    area+=x*op.y!-y*op.x!;
    x=op.x!; y=op.y!;
  }
  return Math.sign(outer);
}

function drawOpenTypeText(
  context: CanvasRenderingContext2D,
  font: AnimationOutlineFont,
  text: string,
  x: number,
  baseline: number,
  fontSize: number,
  color: readonly [number, number, number, number],
  tracking = 0,
): void {
  const options = { kerning: true, features: { liga: true, rlig: true }, ...(tracking !== 0 && {letterSpacing: tracking/fontSize}) };
  if (coverageContexts.has(context) && font.forEachGlyph) {
    const commands: OutlineCommand[] = [];
    let winding=0, mixed=false;
    positionedGlyphs(font,text,fontSize,options,(glyph,offset)=>{
      const start=commands.length;
      if (font.unitsPerEm || localGlyphContexts.has(context)) {
        const units = font.unitsPerEm || 1;
        appendOutlineGlyph(commands, glyph.getPath(0,0,units,options), x+offset, baseline, fontSize, units);
      }
      else for (const op of glyph.getPath(x+offset,baseline,fontSize,options).commands) commands.push(op);
      const sign=outlineDirection(commands,start);
      if (sign && winding && sign!==winding) mixed=true;
      winding ||= sign;
    });
    paintGlyphCoverage(context,commands,color,false,mixed?0:winding);
    return;
  }
  const path = font.getPath(text, x, baseline, fontSize, options);
  if (coverageContexts.has(context)) {paintOutlineCoverage(context, path.commands, color);return;}
  drawOpenTypePath(context, path);
  context.fillStyle = cssColor(color);
  context.fill('nonzero');
}

function drawOpenTypePath(context: CanvasRenderingContext2D, path: AnimationOutlinePath): void {
  context.beginPath();
  for (const command of path.commands) switch (command.type) {
    case 'M': context.moveTo(command.x!, command.y!); break;
    case 'L': context.lineTo(command.x!, command.y!); break;
    case 'C': context.bezierCurveTo(command.x1!, command.y1!, command.x2!, command.y2!, command.x!, command.y!); break;
    case 'Q': context.quadraticCurveTo(command.x1!, command.y1!, command.x!, command.y!); break;
    case 'Z': context.closePath(); break;
  }
}

function resolveRunStyles(component: Readonly<AnimationText2DComponent>, document: ResolvedTextDocument,
                          time: number, fontScale: number, scaleLineMetrics: boolean) {
  const baseStyle = scaledRunStyle(document, component.lineBackground, 0, fontScale, scaleLineMetrics);
  const runStyles = (component.styleRuns ?? []).map((run, index) => ({
    start: document.runRanges?.[index]?.start ?? run.start,
    end: document.runRanges?.[index]?.end ?? run.end,
    style: scaledRunStyle({
      fontResource: inheritedCoreFontResource(run,document),
      fontFamily: run.fontFamily ?? document.fontFamily,
      fontSize: document.state?.[`run.${index}.fontSize`] ?? document.state?.fontSize ?? sampled(run.fontSizeTrack, time, [run.fontSize ?? document.fontSize])[0] ?? run.fontSize ?? document.fontSize,
      fontWeight: run.fontWeight ?? document.fontWeight,
      fontStyle: run.fontStyle ?? document.fontStyle,
      // Zero is runtime-private shorthand for automatic line height;
      // it is resolved from the loaded font metrics in measureStyledLine.
      lineHeight: document.state?.[`run.${index}.lineHeight`] ?? sampled(run.lineHeightTrack, time, [run.lineHeight ?? 0])[0] ?? run.lineHeight ?? 0,
      tracking: document.state?.[`run.${index}.tracking`] ?? document.state?.tracking ?? sampled(run.trackingTrack, time, [run.tracking ?? document.tracking])[0] ?? run.tracking ?? document.tracking,
      color: document.state?.[`run.${index}.color`] ?? document.state?.color ?? run.color ?? document.color,
    }, run.lineBackground ?? component.lineBackground, index + 1, fontScale, scaleLineMetrics),
  }));
  return {baseStyle,runStyles};
}

function layoutStyledText(
  measure: AnimationTextMeasure,
  component: Readonly<AnimationText2DComponent>,
  document: ResolvedTextDocument,
  width: number,
  fontScale: number,
  scaleLineMetrics: boolean,
  time: number,
): StyledLine[] {
  const {baseStyle,runStyles} = resolveRunStyles(component,document,time,fontScale,scaleLineMetrics);
  const paragraphs: StyledGlyph[][] = [];
  const breakPattern = /\r\n|\r|\n/gu;
  let cursor = 0;
  for (const match of document.text.matchAll(breakPattern)) {
    paragraphs.push(styledGlyphs(document.text.slice(cursor, match.index), cursor, baseStyle, runStyles));
    cursor = (match.index ?? cursor) + match[0].length;
  }
  paragraphs.push(styledGlyphs(document.text.slice(cursor), cursor, baseStyle, runStyles));
  const output: StyledLine[] = [];
  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex++) {
    const paragraph = paragraphs[paragraphIndex]!;
    const words = styledWords(paragraph);
    let line: StyledGlyph[] = [];
    for (const candidateWord of words) {
      const candidate = [...line, ...candidateWord];
      if (component.wrap === 'word' && line.length > 0
        && measureStyledLine(measure, candidate, document, fontScale, scaleLineMetrics, true).width > width) {
        output.push({ glyphs: line, paragraphEnd: false });
        line = [...candidateWord];
      } else line = candidate;
      if (component.wrap === 'word' && line.length > 1
        && measureStyledLine(measure, line, document, fontScale, scaleLineMetrics, true).width > width) {
        const pending = [...line]; line = [];
        for (const glyph of pending) {
          const forced = [...line, glyph];
          if (line.length > 0 && measureStyledLine(measure, forced, document, fontScale, scaleLineMetrics, true).width > width) {
            output.push({ glyphs: line, paragraphEnd: false }); line = [glyph];
          } else line = forced;
        }
      }
    }
    output.push({ glyphs: line, paragraphEnd: true });
  }
  return output;
}

function styledWords(glyphs: readonly StyledGlyph[]): StyledGlyph[][] {
  if (glyphs.length === 0) return [[]];
  const text = glyphs.map(glyph => glyph.value).join('');
  const boundaries = new Set<number>();
  if (typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
    for (const segment of segmenter.segment(text)) boundaries.add(segment.index + segment.segment.length);
  } else {
    let offset = 0;
    for (const match of text.matchAll(/\S+\s*|\s+/gu)) { offset += match[0].length; boundaries.add(offset); }
  }
  const words: StyledGlyph[][] = []; let word: StyledGlyph[] = []; let offset = 0;
  for (const glyph of glyphs) {
    word.push(glyph); offset += glyph.value.length;
    // Word segmentation separates punctuation, but it must travel with
    // the adjacent word during wrapping, including across style runs.
    if (!boundaries.has(offset)) continue;
    // ICU versions disagree about boundaries inside dotted abbreviations.
    if (glyph.value === '.' && offset > 1 && /[a-z0-9]/iu.test(text[offset-2]!) &&
        offset < text.length && /[a-z0-9]/iu.test(text[offset]!)) continue;
    if (offset < text.length && !/\s/u.test(glyph.value) &&
        (/[.,;:!?%。，、；：！？…\p{Pe}\p{Pf}]/u.test(text[offset]!) || /[\p{Ps}\p{Pi}]/u.test(glyph.value))) continue;
    words.push(word); word = [];
  }
  if (word.length > 0) words.push(word);
  return words;
}

function styledGlyphs(
  text: string,
  baseOffset: number,
  baseStyle: ResolvedRunStyle,
  runStyles: readonly { start: number; end: number; style: ResolvedRunStyle }[],
): StyledGlyph[] {
  const output: StyledGlyph[] = [];
  let offset = baseOffset;
  for (const value of splitGraphemes(text)) {
    const run = runStyles.find(candidate => offset >= candidate.start && offset < candidate.end);
    output.push({ value, style: run?.style ?? baseStyle });
    offset += value.length;
  }
  return output;
}

function scaledRunStyle(
  source: Omit<ResolvedTextDocument, 'text' | 'textAlign'>,
  lineBackground: NonNullable<Readonly<AnimationText2DComponent>['lineBackground']> | undefined,
  key: number,
  fontScale: number,
  scaleLineMetrics = true,
): ResolvedRunStyle {
  const metricScale = scaleLineMetrics ? fontScale : 1;
  return {
    key,
    fontResource: source.fontResource,
    fontFamily: source.fontFamily,
    fontSize: source.fontSize * fontScale,
    fontWeight: source.fontWeight,
    fontStyle: source.fontStyle,
    // Apply one uniform fit scale to font size, custom line height,
    // letter spacing and line background geometry.
    lineHeight: source.lineHeight * metricScale,
    tracking: source.tracking * metricScale,
    color: source.color,
    ...(lineBackground ? {
      lineBackground: {
        ...lineBackground,
        ...(lineBackground.strokeWidth === undefined ? {} : { strokeWidth: lineBackground.strokeWidth * metricScale }),
        ...(lineBackground.cornerRadius === undefined ? {} : { cornerRadius: lineBackground.cornerRadius * metricScale }),
        ...(lineBackground.padding === undefined ? {} : { padding: lineBackground.padding * metricScale }),
      },
    } : {}),
  };
}

function measureStyledBlock(
  measure: AnimationTextMeasure,
  lines: readonly StyledLine[],
  document: ResolvedTextDocument,
  paragraphSpacing: number,
  fontScale: number,
  scaleLineMetrics: boolean,
): { width: number; height: number } {
  let width = 0; let height = 0; let firstLine = true;
  for (const line of lines) {
    const metrics = measureStyledLine(measure, line.glyphs, document, fontScale, scaleLineMetrics);
    width = Math.max(width, metrics.width);
    height += firstLine ? metrics.naturalAscent + metrics.descent : metrics.ascent + metrics.descent;
    if (line.paragraphEnd && line !== lines[lines.length - 1]) height += Math.max(0, paragraphSpacing) * (scaleLineMetrics ? fontScale : 1);
    firstLine = false;
  }
  return { width, height };
}

function measureStyledLine(
  measure: AnimationTextMeasure,
  glyphs: readonly StyledGlyph[],
  document: ResolvedTextDocument,
  fontScale: number,
  scaleLineMetrics = true,
  widthOnly = false,
): { width: number; ascent: number; descent: number; naturalAscent: number; advances: number[]; offsets: number[] } {
  const advances: number[] = [];
  const offsets = [0];
  let width = 0;
  let ascent = 0; let descent = 0; let naturalAscent = 0;
  const sourceGlyphs = glyphs.length > 0
    ? glyphs
    : [{ value: 'Mg', style: scaledRunStyle(document, undefined, 0, fontScale, scaleLineMetrics) }];
  let start = 0;
  while (start < sourceGlyphs.length) {
    let end = start + 1;
    while (end < sourceGlyphs.length && sourceGlyphs[end]!.style.key === sourceGlyphs[start]!.style.key) end++;
    const style = sourceGlyphs[start]!.style;
    const sample = measure(sourceGlyphs.slice(start, end).map(glyph => glyph.value).join(''),style);
    // Only a final run advance is needed to test a break. Shaped runs
    // still accumulate cluster advances in their original order.
    if (widthOnly && !sample.clusterAdvances) {
      width = width + sample.width + (end - start - 1) * style.tracking;
      offsets.push(width);
      start = end;
      continue;
    }
    const fontAscent = sample.ascent, fontDescent = sample.descent;
    const metricHeight = Math.max(1e-6, fontAscent + fontDescent);
    const customHeight = style.lineHeight > 0 ? style.lineHeight : metricHeight;
    ascent = Math.max(ascent, customHeight * fontAscent / metricHeight);
    descent = Math.max(descent, customHeight * fontDescent / metricHeight);
    naturalAscent = Math.max(naturalAscent, fontAscent);
    let prefix = '';
    for (let index = start; index < end; index++) {
      if (sample.clusterAdvances && glyphs.length) {
        const advance=sample.clusterAdvances.get(prefix.length)??0;
        advances.push(advance);
        offsets.push(offsets[offsets.length-1]!+advance);
        prefix+=sourceGlyphs[index]!.value;
        continue;
      }
      prefix += sourceGlyphs[index]!.value;
      const prefixWidth = measure(prefix,style).width + Math.max(0, index - start) * style.tracking;
      const offset = width + prefixWidth;
      if (glyphs.length > 0) {
        advances.push(offset - offsets[offsets.length - 1]!);
        offsets.push(offset);
      }
    }
    width = offsets[offsets.length - 1] ?? width;
    start = end;
  }
  return { width, ascent, descent, naturalAscent, advances, offsets };
}

function positiveMetric(primary: number | undefined, secondary: number | undefined, fallback: number): number {
  return Number.isFinite(primary) && primary! > 0 ? primary!
    : Number.isFinite(secondary) && secondary! > 0 ? secondary! : fallback;
}

function setCanvasLetterSpacing(context: CanvasRenderingContext2D, value: number): void {
  if ('letterSpacing' in context) context.letterSpacing = `${value}px`;
}

function textFont(style: AnimationTextMetricStyle,fonts?:ReadonlyMap<string,PreparedAnimationFont>): string {
  const family=fonts?selectPreparedFont(fonts,style)?.nativeFamily??style.fontFamily:style.fontFamily;
  return `${style.fontStyle} ${style.fontWeight} ${style.fontSize}px ${quoteFont(family)}`;
}

function layoutTextLines(
  text: string,
  width: number,
  wrap: 'none' | 'word',
  tracking: number,
  measure: (value: string) => number,
  wholeRun = false,
): string[][] {
  if (wrap === 'none') return text.split(/\r?\n/).map(splitGraphemes);
  const output: string[][] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.match(/\S+\s*/gu) ?? [''];
    let line: string[] = [];
    for (const word of words) {
      const glyphs = splitGraphemes(word);
      const candidate = [...line, ...glyphs];
      if (line.length > 0 && measuredLineWidth(candidate, tracking, measure, wholeRun) > width) {
        output.push(line);
        line = glyphs;
      } else line = candidate;
    }
    output.push(line);
  }
  return output;
}

function measuredLineWidth(line: readonly string[], tracking: number, measure: (value: string) => number, wholeRun = false): number {
  if(wholeRun)return measure(line.join(''));
  return line.reduce((sum, glyph) => sum + measure(glyph), 0)
    + Math.max(0, line.length - 1) * tracking;
}

function drawJoinedLineBackground(
  context: CanvasRenderingContext2D,
  background: NonNullable<Readonly<AnimationText2DComponent>['lineBackground']>,
  sourceRects: readonly BackgroundRect[],
): void {
  const padding = Math.max(0, background.padding ?? 0);
  const strokeWidth = Math.max(0, background.strokeWidth ?? 0);
  const rects = sourceRects.map(rect => ({
    left: rect.left - padding,
    top: rect.top - padding,
    right: rect.right + padding,
    bottom: rect.bottom + padding,
  })).filter(rect => rect.right > rect.left && rect.bottom > rect.top);
  if (rects.length === 0) return;
  context.save();
  context.beginPath();
  const contours = unionRectContours(rects), radius = Math.max(0, background.cornerRadius ?? 0);
  if (coverageContexts.has(context)) {
    const commands: OutlineCommand[] = [];
    const path = {moveTo:(x:number,y:number)=>commands.push({type:'M',x,y}),
      lineTo:(x:number,y:number)=>commands.push({type:'L',x,y}),
      bezierCurveTo:(x1:number,y1:number,x2:number,y2:number,x:number,y:number)=>commands.push({type:'C',x1,y1,x2,y2,x,y}),
      closePath:()=>commands.push({type:'Z'})};
    for(const contour of contours) roundedContour(path,contour,radius);
    // A single union contour has no holes. Use the same GPU tangent
    // calculation as glyph fills. Multiple contours still need parity.
    paintOutlineCoverage(context,commands,background.fill,contours.length!==1);
    if (background.stroke && strokeWidth > 0) {
      if (radius>0 && !multisampleOutlines.has(context)) {
        paintOutlineCoverage(context,commands,background.stroke,false,strokeWidth);
        context.restore();
        return;
      }
      drawOpenTypePath(context,{commands});
    }
  } else {
    for(const contour of contours) roundedContour(context,contour,radius);
    context.fillStyle = cssColor(background.fill);
    context.fill('evenodd');
  }
  if (background.stroke && strokeWidth > 0) {
    context.strokeStyle = cssColor(background.stroke);
    context.lineWidth = strokeWidth;
    context.stroke();
  }
  context.restore();
}

function unionRectContours(rects: readonly BackgroundRect[]): [number, number][][] {
  const xs = [...new Set(rects.flatMap(rect => [rect.left, rect.right]))].sort((a, b) => a - b);
  const ys = [...new Set(rects.flatMap(rect => [rect.top, rect.bottom]))].sort((a, b) => a - b);
  const columns = Math.max(0, xs.length - 1);
  const rows = Math.max(0, ys.length - 1);
  const covered = Array.from({ length: rows }, () => Array<boolean>(columns).fill(false));
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const centerX = (xs[x]! + xs[x + 1]!) / 2;
    const centerY = (ys[y]! + ys[y + 1]!) / 2;
    covered[y]![x] = rects.some(rect => centerX >= rect.left && centerX < rect.right
      && centerY >= rect.top && centerY < rect.bottom);
  }
  const edges: { start: [number, number]; end: [number, number] }[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    if (!covered[y]![x]) continue;
    const left = xs[x]!; const right = xs[x + 1]!; const top = ys[y]!; const bottom = ys[y + 1]!;
    if (y === 0 || !covered[y - 1]![x]) edges.push({ start: [left, top], end: [right, top] });
    if (x === columns - 1 || !covered[y]![x + 1]) edges.push({ start: [right, top], end: [right, bottom] });
    if (y === rows - 1 || !covered[y + 1]![x]) edges.push({ start: [right, bottom], end: [left, bottom] });
    if (x === 0 || !covered[y]![x - 1]) edges.push({ start: [left, bottom], end: [left, top] });
  }
  const outgoing = new Map<string, number[]>();
  for (let index = 0; index < edges.length; index++) {
    const indices = outgoing.get(pointKey(edges[index]!.start)) ?? [];
    indices.push(index); outgoing.set(pointKey(edges[index]!.start), indices);
  }
  const used = new Set<number>();
  const contours: [number, number][][] = [];
  for (let seed = 0; seed < edges.length; seed++) {
    if (used.has(seed)) continue;
    const contour: [number, number][] = [];
    let edgeIndex = seed;
    const start = edges[seed]!.start;
    for (let guard = 0; guard <= edges.length; guard++) {
      const edge = edges[edgeIndex]!;
      used.add(edgeIndex);
      contour.push(edge.start);
      if (samePoint(edge.end, start)) break;
      const next = (outgoing.get(pointKey(edge.end)) ?? []).find(index => !used.has(index));
      if (next === undefined) break;
      edgeIndex = next;
    }
    const simplified = simplifyOrthogonalContour(contour);
    if (simplified.length >= 4) contours.push(signedArea(simplified) < 0 ? [...simplified].reverse() : simplified);
  }
  return contours;
}

function simplifyOrthogonalContour(points: readonly [number, number][]): [number, number][] {
  const output = [...points];
  let changed = true;
  while (changed && output.length >= 4) {
    changed = false;
    for (let index = 0; index < output.length; index++) {
      const previous = output[(index + output.length - 1) % output.length]!;
      const current = output[index]!;
      const next = output[(index + 1) % output.length]!;
      if ((previous[0] === current[0] && current[0] === next[0])
        || (previous[1] === current[1] && current[1] === next[1])) {
        output.splice(index, 1); changed = true; break;
      }
    }
  }
  return output;
}

const quarterCircleHandle = Math.fround(Math.fround(4/3) * Math.fround(Math.tan(Math.fround(Math.PI/8))));

function roundedContour(
  context: Pick<CanvasRenderingContext2D, 'moveTo'|'lineTo'|'bezierCurveTo'|'closePath'>,
  contour: readonly [number, number][],
  radius: number,
): void {
  if (contour.length < 2) return;
  const corner = (index: number) => {
    const previous = contour[(index + contour.length - 1) % contour.length]!;
    const position = contour[index]!;
    const next = contour[(index + 1) % contour.length]!;
    const previousLength = Math.hypot(previous[0] - position[0], previous[1] - position[1]);
    const nextLength = Math.hypot(next[0] - position[0], next[1] - position[1]);
    const renderRadius = Math.min(previousLength / 2, nextLength / 2, radius);
    const toPrevious: [number, number] = [
      (previous[0] - position[0]) / previousLength,
      (previous[1] - position[1]) / previousLength,
    ];
    const toNext: [number, number] = [
      (next[0] - position[0]) / nextLength,
      (next[1] - position[1]) / nextLength,
    ];
    return { position, toPrevious, toNext, renderRadius };
  };
  if (radius <= 0) {
    context.moveTo(contour[0]![0], contour[0]![1]);
    for (let index = 1; index < contour.length; index++) context.lineTo(contour[index]![0], contour[index]![1]);
    context.closePath();
    return;
  }
  const first = corner(0);
  context.moveTo(
    first.position[0] + first.toPrevious[0] * first.renderRadius,
    first.position[1] + first.toPrevious[1] * first.renderRadius,
  );
  for (let index = 0; index < contour.length; index++) {
    const { position, toPrevious, toNext, renderRadius } = corner(index);
    // The pen computes the quarter-circle handle in single precision
    // before subtracting it from the radius. This affects AA tangent ties.
    const controlDistance = Math.fround(renderRadius * quarterCircleHandle);
    if (index > 0) context.lineTo(
      position[0] + toPrevious[0] * renderRadius,
      position[1] + toPrevious[1] * renderRadius,
    );
    context.bezierCurveTo(
      position[0] + toPrevious[0] * (renderRadius - controlDistance),
      position[1] + toPrevious[1] * (renderRadius - controlDistance),
      position[0] + toNext[0] * (renderRadius - controlDistance),
      position[1] + toNext[1] * (renderRadius - controlDistance),
      position[0] + toNext[0] * renderRadius,
      position[1] + toNext[1] * renderRadius,
    );
  }
  context.closePath();
}

function pointKey(point: readonly [number, number]): string { return `${point[0]}\0${point[1]}`; }
function samePoint(left: readonly [number, number], right: readonly [number, number]): boolean {
  return left[0] === right[0] && left[1] === right[1];
}
function signedArea(points: readonly [number, number][]): number {
  let area = 0;
  for (let index = 0; index < points.length; index++) {
    const current = points[index]!; const next = points[(index + 1) % points.length]!;
    area += current[0] * next[1] - next[0] * current[1];
  }
  return area / 2;
}

function resolveDocument(
  component: Readonly<AnimationText2DComponent>,
  time: number,
  expressionData: ReadonlyMap<string, unknown>,
): ResolvedTextDocument {
  let keyframe: Readonly<AnimationTextDocumentKeyframe> | undefined;
  for (const candidate of component.documents ?? []) {
    if (candidate.time > time) break;
    keyframe = candidate;
  }
  const resolved: ResolvedTextDocument = {
    text: keyframe?.text ?? component.text,
    fontResource: inheritedCoreFontResource(keyframe??{},{fontFamily:component.fontFamily??'sans-serif',fontStyle:component.fontStyle??'normal',fontWeight:component.fontWeight??400,fontResource:component.fontResource}),
    fontFamily: keyframe?.fontFamily ?? component.fontFamily ?? 'sans-serif',
    fontSize: keyframe?.fontSize ?? component.fontSize ?? 28,
    fontWeight: keyframe?.fontWeight ?? component.fontWeight ?? 400,
    fontStyle: keyframe?.fontStyle ?? component.fontStyle ?? 'normal',
    lineHeight: keyframe?.lineHeight ?? component.lineHeight ?? (keyframe?.fontSize ?? component.fontSize ?? 28) * 1.2,
    tracking: keyframe?.tracking ?? component.tracking ?? 0,
    textAlign: keyframe?.textAlign ?? component.textAlign ?? 'center',
    color: keyframe?.color ?? component.color,
  };
  if (component.expression) {
    try {
      resolved.text = evaluateSafeExpression(component.expression, {
        time,
        text: resolved.text,
        data: expressionData,
      });
    } catch {
      // The authored/keyframed document is the deterministic permissive-mode fallback.
    }
  }
  return resolved;
}

function resolveGlyphState(
  animators: readonly Readonly<AnimationTextAnimator>[],
  selectorPlans: readonly SelectorIndexPlan[],
  time: number,
  index: number,
  baseColor: readonly [number, number, number, number],
): GlyphState {
  const state: GlyphState = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, tracking: 0, color: [...baseColor] };
  for (let animatorIndex = 0; animatorIndex < animators.length; animatorIndex++) {
    const animator = animators[animatorIndex]!;
    const plan = selectorPlans[animatorIndex]!;
    const weight = selectorWeight(animator, time, plan.indices[index] ?? 0, plan.count);
    if (Math.abs(weight) < 1e-6) continue;
    const position = sampled(animator.positionTrack, time, animator.position ?? [0, 0]);
    const scale = sampled(animator.scaleTrack, time, animator.scale ?? [1, 1]);
    const rotation = sampled(animator.rotationTrack, time, [animator.rotation ?? 0])[0] ?? 0;
    const opacity = sampled(animator.opacityTrack, time, [animator.opacity ?? 1])[0] ?? 1;
    const tracking = sampled(animator.trackingTrack, time, [animator.tracking ?? 0])[0] ?? 0;
    const color = sampled(animator.fillColorTrack, time, animator.fillColor ?? state.color);
    state.x += (position[0] ?? 0) * weight;
    state.y += (position[1] ?? 0) * weight;
    state.scaleX *= mix(1, scale[0] ?? 1, weight);
    state.scaleY *= mix(1, scale[1] ?? 1, weight);
    state.rotation += rotation * weight;
    state.opacity *= mix(1, opacity, weight);
    state.tracking += tracking * weight;
    for (let channel = 0; channel < 4; channel++) state.color[channel] = mix(state.color[channel]!, color[channel] ?? state.color[channel]!, weight);
  }
  state.opacity = clamp(state.opacity, 0, 1);
  return state;
}

function selectorWeight(animator: Readonly<AnimationTextAnimator>, time: number, index: number, count: number): number {
  const selector = animator.selector;
  const units = selector.units ?? 'percent';
  const coordinate = units === 'index' ? index + 0.5 : (index + 0.5) / Math.max(1, count);
  const start = sampled(selector.startTrack, time, [selector.start])[0] ?? selector.start;
  const end = sampled(selector.endTrack, time, [selector.end])[0] ?? selector.end;
  const offset = sampled(selector.offsetTrack, time, [selector.offset ?? 0])[0] ?? selector.offset ?? 0;
  const amount = sampled(selector.amountTrack, time, [selector.amount ?? 1])[0] ?? selector.amount ?? 1;
  const low = Math.min(start + offset, end + offset);
  const high = Math.max(start + offset, end + offset);
  const span = Math.max(1e-6, high - low);
  const progress = clamp((coordinate - low) / span, 0, 1);
  let weight = coordinate >= low && coordinate <= high ? 1 : 0;
  switch (selector.shape ?? 'square') {
    case 'ramp-up': weight = progress; break;
    case 'ramp-down': weight = 1 - progress; break;
    case 'triangle': weight = 1 - Math.abs(progress * 2 - 1); break;
    case 'round': weight = Math.sqrt(Math.max(0, 1 - (progress * 2 - 1) ** 2)); break;
    case 'smooth': weight = progress * progress * (3 - 2 * progress); break;
  }
  if (selector.easing) weight = cubicBezierYForX(weight, ...selector.easing);
  const smoothness = selector.smoothness ?? 1;
  if (smoothness < 1) {
    const width = Math.max(0.01, smoothness);
    const edge = 0.5 - width * 0.5;
    weight = clamp((weight - edge) / width, 0, 1);
  }
  return clamp(weight * amount, -1, 1);
}

function createSelectorIndexPlan(
  lines: readonly (readonly string[])[],
  animator: Readonly<AnimationTextAnimator>,
): SelectorIndexPlan {
  const basedOn = animator.selector.basedOn ?? 'characters';
  const indices: number[] = [];
  let group = 0;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex]!;
    for (let glyphIndex = 0; glyphIndex < line.length; glyphIndex++) {
      const glyph = line[glyphIndex]!;
      indices.push(basedOn === 'lines' ? lineIndex : group);
      if (basedOn === 'characters') group++;
      else if (basedOn === 'characters-excluding-spaces' && glyph !== ' ') group++;
      else if (basedOn === 'words' && (glyph === ' ' || glyphIndex === line.length - 1)) group++;
    }
  }
  const count = Math.max(1, basedOn === 'lines' ? lines.length : group);
  const seed = animator.selector.randomSeed;
  if (seed === undefined || count < 2) return { indices, count };
  const permutation = Array.from({ length: count }, (_, index) => index);
  let randomState = seed >>> 0;
  for (let index = permutation.length - 1; index > 0; index--) {
    randomState = deterministicRandom(randomState);
    const swap = randomState % (index + 1);
    [permutation[index], permutation[swap]] = [permutation[swap]!, permutation[index]!];
  }
  return { indices: indices.map(index => permutation[index] ?? index), count };
}

function deterministicRandom(state: number): number {
  let value = state || 0x6d2b79f5;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  return value >>> 0;
}

function sampled(track: Readonly<AnimationVectorValueTrack> | undefined, time: number, fallback: readonly number[]): readonly number[] {
  if (!track || track.times.length === 0) return fallback;
  let frame = 0;
  while (frame + 1 < track.times.length && track.times[frame + 1]! <= time) frame++;
  const next = Math.min(frame + 1, track.times.length - 1);
  let progress = 0;
  if (next !== frame && track.interpolation !== 'step') {
    progress = clamp((time - track.times[frame]!) / Math.max(1e-8, track.times[next]! - track.times[frame]!), 0, 1);
    if (track.interpolation === 'cubic-bezier' && track.easings) {
      const offset = frame * 4;
      progress = cubicBezierYForX(progress, track.easings[offset]!, track.easings[offset + 1]!, track.easings[offset + 2]!, track.easings[offset + 3]!);
    }
  }
  const result = new Array<number>(track.valueSize);
  for (let index = 0; index < track.valueSize; index++) {
    const from = track.values[frame * track.valueSize + index] ?? 0;
    result[index] = mix(from, track.values[next * track.valueSize + index] ?? from, progress);
  }
  return result;
}

function splitGraphemes(text: string): string[] {
  const result: string[] = [];
  for (const codePoint of Array.from(text)) {
    if (codePoint === '\u200D' && result.length > 0) {
      result[result.length - 1] += codePoint;
    } else if (result.length > 0 && (/\p{Mark}/u.test(codePoint) || codePoint === '\uFE0F' || result[result.length - 1]!.endsWith('\u200D'))) {
      result[result.length - 1] += codePoint;
    } else result.push(codePoint);
  }
  return result;
}

function hasAnimatedAnimator(animator: Readonly<AnimationTextAnimator>): boolean {
  return animator.positionTrack !== undefined || animator.scaleTrack !== undefined || animator.rotationTrack !== undefined
    || animator.opacityTrack !== undefined || animator.fillColorTrack !== undefined || animator.trackingTrack !== undefined
    || animator.selector.startTrack !== undefined || animator.selector.endTrack !== undefined
    || animator.selector.offsetTrack !== undefined || animator.selector.amountTrack !== undefined;
}

function cubicBezierYForX(x: number, x1: number, y1: number, x2: number, y2: number): number {
  let low = 0; let high = 1; let t = x;
  for (let iteration = 0; iteration < 10; iteration++) {
    const estimate = cubic(t, 0, x1, x2, 1);
    if (estimate < x) low = t; else high = t;
    t = (low + high) * 0.5;
  }
  return cubic(t, 0, y1, y2, 1);
}

function cubic(t: number, a: number, b: number, c: number, d: number): number {
  const inverse = 1 - t;
  return inverse ** 3 * a + 3 * inverse ** 2 * t * b + 3 * inverse * t ** 2 * c + t ** 3 * d;
}

function cssColor(color: readonly number[]): string {
  return `rgba(${Math.round(clamp(color[0] ?? 0, 0, 1) * 255)},${Math.round(clamp(color[1] ?? 0, 0, 1) * 255)},${Math.round(clamp(color[2] ?? 0, 0, 1) * 255)},${clamp(color[3] ?? 1, 0, 1)})`;
}

function quoteFont(value: string): string { return `"${value.replace(/["\\]/g, '')}"`; }
function closeTextTexture(texture: TextTexture | null, canvas: HTMLCanvasElement | null): void {
  if (texture && texture !== canvas && typeof (texture as ImageBitmap).close === 'function') (texture as ImageBitmap).close();
}
function mix(a: number, b: number, t: number): number { return a + (b - a) * t; }
function clamp(value: number, minimum: number, maximum: number): number { return Math.max(minimum, Math.min(maximum, value)); }
