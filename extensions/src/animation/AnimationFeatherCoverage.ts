import type { OutlineCommand } from './AnimationOutlineCoverage.js';

/** Gaussian integral of a closed path. Coordinates are device pixels, Y down. */
type Point = readonly [number, number];
export interface OutlineFeather {
  readonly radius: ArrayLike<number>;
  readonly offset?: ArrayLike<number> | undefined;
}

// Unit Gaussian with finite, symmetric three-sigma support. Interpolating a
// small CDF table avoids repeated erf/exp evaluations across a straight edge.
// On the coherent WebGL path, the inverse winding passes through the
// half-float PLS plane before intersecting the clip. Retain full precision
// on older hosts that lack native binary16 rounding.
const roundCoverage = (Math as Math & {f16round?: (n: number) => number}).f16round ?? ((n: number) => n);
const resolution = 512;
function makeIntegral() {
  const table = new Float64Array(6 * resolution + 1);
  for (let i = 1; i < table.length; i++) {
    const t = (i - 0.5) / resolution - 3;
    table[i] = table[i - 1]! + Math.exp(-0.5 * t * t);
  }
  const total = table[table.length - 1]!;
  for (let i = 1; i < table.length; i++) table[i] = table[i]! / total;
  return (x: number) => {
    if (x <= -3) return 0;
    if (x >= 3) return 1;
    const p = (x + 3) * resolution,
      i = Math.min(table.length - 2, Math.floor(p));
    return table[i]! + (table[i + 1]! - table[i]!) * (p - i);
  };
}
let integral: ReturnType<typeof makeIntegral> | undefined;

// Rive's R16F texture covers six standard deviations in 512 texels.
// Integrate seven midpoints per texel, center the ramp about 1/2, then
// taper the end texels. Rounding the samples before interpolation matters
// when a corner combines two opposing edge winds.
function makeEdgeRamp() {
  const size = 512, step = 6 / size, f = Math.fround;
  const table = new Float32Array(size);
  const norm = f(1 / Math.sqrt(2 * Math.PI));
  let sum = 0;
  for (let i = 0; i < size; i++) {
    for (let k = -3; k <= 3; k++) {
      const z = f((f(i + f(k / 7)) - size / 2) * step);
      const density = f(f(f(Math.exp(f(-.5 * z * z))) * step) * norm);
      sum = f(sum + f(density / 7));
    }
    table[i] = sum;
  }
  const shift = .5 - f(table[size / 2 - 1]! + table[size / 2]!) / 2;
  for (let i = 0; i < size; i++) {
    const v = Math.min(1, Math.max(0, f(table[i]! + shift)));
    table[i] = roundCoverage(i < 8 ? v * i / 8 :
      i >= size - 8 ? v + (1 - v) * (i - size + 9) / 8 : v);
  }
  return (z: number) => {
    const x = (z + 3) / step - .5;
    if (x <= 0) return 0;
    if (x >= size - 1) return 1;
    const i = Math.floor(x);
    return table[i]! + (table[i + 1]! - table[i]!) * (Math.round((x - i) * 256) / 256);
  };
}
let edgeRamp: ReturnType<typeof makeEdgeRamp> | undefined;

// Rive's feather shader attenuates curvature before offsetting the strip.
// For quarter circles, the height maximum is at t=1/2. Resolve the angle
// spanned by one standard deviation there and invert the Gaussian coverage
// to get the control point contraction, in local coordinates.
function cornerStrip(radius:number,sigma:number,scale:number,cdf:(x:number)=>number) {
  const k=0.55228475, support=Math.max(sigma,1/(3*scale));
  const deviation=sigma/radius;
  let low=0,high=.5;
  const pos=(t:number)=>t*(3*k*(1-t)*(1-t)+t*(3-2*t));
  const velocity=(t:number)=>3*(1-t)*(k*(1-t)+2*(1-k)*t);
  for(let i=0;i<14;i++){
    const dt=.5*(low+high);
    if ((pos(.5+dt)-pos(.5-dt))*Math.SQRT2 < deviation) low=dt;
    else high=dt;
  }
  const rotation=2*Math.atan2(velocity(.5-low),velocity(.5+low))-Math.PI/2;
  const opacity=Math.min(.99,1-rotation/Math.PI)*.5;
  low=0; high=3;
  for(let i=0;i<15;i++){
    const z=(low+high)*.5;
    if(cdf(-z)>opacity)low=z;
    else high=z;
  }
  const height=(pos(.5)-.5)*Math.SQRT2;
  const softness=Math.min(1,low*deviation/height);
  const p=k*(1-softness)+softness/3,q=1-softness/3;
  const n=Math.min(1023,Math.ceil(Math.sqrt(3*scale*radius*Math.hypot(1-k,1-2*k))));
  const point=(t:number)=>radius*(1-t*(3*(1-t)*(p*(1-t)+q*t)+t*t));
  const tangent=(t:number)=>(1-t)*(p*(1-t)+2*(q-p)*t)+(1-q)*t*t;
  const normals: {x:number;y:number;nx:number;ny:number}[]=[];
  for(let i=0;i<=n;i++){
    const t=i/n,u=1-t,tx=tangent(u),ty=tangent(t),len=Math.hypot(tx,ty);
    normals.push({x:point(u),y:point(t),nx:ty/len,ny:tx/len});
  }
  return (x:number,y:number)=>{
    if(x>=radius || y>=radius)return cdf(-Math.min(x,y)/support);
    let a=normals[0]!;
    for(let i=1;i<normals.length;i++){
      const b=normals[i]!;
      if((x-b.x)*b.ny-(y-b.y)*b.nx<=0){
        const dx=b.x-a.x,dy=b.y-a.y;
        const dist=((x-a.x)*dy-(y-a.y)*dx)/(a.nx*dy-a.ny*dx);
        return cdf(-dist/support);
      }
      a=b;
    }
    return cdf(-y/support);
  };
}

// A notched layout may have extra line segments between the four arcs.
// Only replace the convolution inside a verified outer quarter circle.
function circularCorners(commands: readonly OutlineCommand[], m: DOMMatrix, feather: OutlineFeather,
  bounds: readonly [number,number,number,number], cdf: (x:number)=>number) {
  const sigma=feather.radius[0]!/2, scale=Math.max(m.a,m.d);
  if (commands[0]?.type!=='M' || commands.at(-1)?.type!=='Z' || m.b || m.c ||
      !(m.a>0 && Math.abs(m.a-m.d)<m.a*1e-5 && sigma>0) || feather.radius[0]!==feather.radius[1]) return;
  const [x0,y0,x1,y1]=bounds;
  const corners=new Map<number,{cx:number;cy:number;sx:number;sy:number;radius:number;edge:ReturnType<typeof cornerStrip>}>();
  for (let i=1;i<commands.length-1;i++) {
    const a=commands[i-1]!, b=commands[i]!;
    if (b.type==='L') continue;
    if (b.type!=='C') return;
    const horizontal=Math.abs(b.x1!-a.x!)>Math.abs(b.y1!-a.y!);
    const cx=horizontal?a.x!:b.x!, cy=horizontal?b.y!:a.y!;
    const dx=horizontal?b.x!-cx:a.x!-cx, dy=horizontal?a.y!-cy:b.y!-cy;
    const sx=Math.sign(dx), sy=Math.sign(dy), radius=(Math.abs(dx)+Math.abs(dy))/2;
    const key=sx+2*sy, k=0.55228475;
    if (!(radius>Math.max(3*sigma,1/scale) && radius*2<=Math.min(x1-x0,y1-y0)+0.001) ||
        corners.has(key) || Math.abs(Math.abs(dx)-Math.abs(dy))>0.002*radius ||
        Math.abs(cx+dx-(sx>0?x1:x0))>0.01*radius || Math.abs(cy+dy-(sy>0?y1:y0))>0.01*radius ||
        Math.hypot(b.x1!-a.x!-(horizontal?k*dx:0),b.y1!-a.y!-(horizontal?0:k*dy))>0.002*radius ||
        Math.hypot(b.x2!-b.x!-(horizontal?0:k*dx),b.y2!-b.y!-(horizontal?k*dy:0))>0.002*radius) return;
    corners.set(key,{cx,cy,sx,sy,radius,edge:cornerStrip(radius,sigma,scale,cdf)});
  }
  if (corners.size===4) return {corners,midX:(x0+x1)/2,midY:(y0+y1)/2};
}

// At a square join Rive mirrors the spoke into the first half of the
// corner. eval_feathered_fill integrates the shorter tail with four
// midpoint samples. Replace only the overlapping part of the two edge
// ramps. The rest of the silhouette still uses the scanline integral.
function squareJoinRows(ring: readonly Point[], sx: number, sy: number,
  x0: number, y0: number, width: number, cdf: (x: number) => number) {
  const joins: {x:number; y:number; ax:number; ay:number; bx:number; by:number; turn:number}[] = [];
  let area = 0;
  for (let i = 0; i < ring.length; ++i) {
    const p = ring[(i + ring.length - 1) % ring.length]!;
    const v = ring[i]!, q = ring[(i + 1) % ring.length]!;
    area += v[0]*q[1] - v[1]*q[0];
    const ax=(p[0]-v[0])/sx, ay=(p[1]-v[1])/sy;
    const bx=(q[0]-v[0])/sx, by=(q[1]-v[1])/sy;
    const a=Math.hypot(ax,ay), b=Math.hypot(bx,by);
    // Keep curved sections and edges shorter than the filter radius
    // on the ordinary winding path.
    if (a < 3 || b < 3 || Math.abs(ax*bx+ay*by) > .02*a*b) continue;
    joins.push({x:v[0]-x0,y:v[1]-y0,ax:ax/a,ay:ay/a,bx:bx/b,by:by/b,turn:Math.sign(ay*bx-ax*by)});
  }
  if (!joins.length || !area) return;
  const edge = edgeRamp ??= makeEdgeRamp();
  const row = new Float64Array(width);
  return (y:number) => {
    row.fill(0);
    for (const join of joins) {
      const dy=(y-join.y)/sy;
      if (Math.abs(dy)>3) continue;
      const end = Math.min(width-1,Math.floor(join.x+3*sx));
      for (let x=Math.max(0,Math.ceil(join.x-3*sx)); x<=end; ++x) {
        const dx=(x-join.x)/sx;
        const u=dx*join.ax+dy*join.ay, v=dx*join.bx+dy*join.by;
        const far=Math.max(Math.abs(u),Math.abs(v));
        if (u*v<=0 || far>=3) continue;
        const step=(3-far)/4;
        let mass=0;
        for (let i=0;i<4;i++) {
          const z=-3+step*(i+.5);
          mass+=Math.exp(-.5*z*z)*step/Math.sqrt(2*Math.PI);
        }
        const near=Math.min(Math.abs(u),Math.abs(v));
        // Replace the exact overlap with the mirrored four-bar integral.
        // On the inside both positive edge ramps contribute separately.
        // A quantized ramp does not satisfy F(z) == 1 - F(-z).
        const overlap = edge(-near) * mass - cdf(-near) * cdf(-far);
        const interior = u > 0 ? edge(near) + edge(far) - cdf(near) - cdf(far) : 0;
        row[x] = row[x]! + join.turn * Math.sign(area) * (overlap + interior);
      }
    }
    return row;
  };
}

export function applyInnerFeather(
  rings: readonly (readonly Point[])[],
  m: DOMMatrix,
  left: number,
  top: number,
  image: ImageData,
  feather: OutlineFeather,
  paintAlpha = 1,
  localBounds?: readonly [number, number, number, number],
  mode: 'inner' | 'fill' = 'inner',
  commands?: readonly OutlineCommand[],
): void {
  let rx = feather.radius[0]! / 2,
    ry = feather.radius[1]! / 2;
  // The reference limits the three-sigma support to at least one device
  // pixel. On orthogonal axes translate that floor back to local radii.
  // Under shear the normal depends on the edge, so retain the full covariance.
  const scaleX = Math.hypot(m.a, m.b), scaleY = Math.hypot(m.c, m.d);
  if (rx > 0 && ry > 0 && scaleX > 0 && scaleY > 0 &&
      Math.abs(m.a * m.c + m.b * m.d) <= 1e-7 * scaleX * scaleY) {
    rx = Math.max(rx, 1 / (3 * scaleX));
    ry = Math.max(ry, 1 / (3 * scaleY));
  }
  const ox = feather.offset?.[0] ?? 0,
    oy = feather.offset?.[1] ?? 0;
  const x0 = left + 0.5 - m.a * ox - m.c * oy,
    y0 = top + 0.5 - m.b * ox - m.d * oy;
  // Condition the projected Gaussian on y. This preserves both skew and
  // non-uniform scale without sampling a second rasterized alpha texture.
  const sy = Math.hypot(m.b * rx, m.d * ry);
  const sx = Math.abs((m.a * m.d - m.b * m.c) * rx * ry) / sy;
  if (!(sx > 0 && sy > 0 && Number.isFinite(sx + sy))) return;
  const cdf = (integral ??= makeIntegral());
  const tilt = (m.a * m.b * rx * rx + m.c * m.d * ry * ry) / (sy * sy);
  const { width: w, height: h, data } = image;
  // Rive feathers a padded rectangle minus a displaced hole. In local
  // coordinates the Gaussian is separable, even when the output is sheared.
  const det = m.a * m.d - m.b * m.c;
  const outer = localBounds && [
    localBounds[0] - 1.5 * feather.radius[0]!, localBounds[1] - 1.5 * feather.radius[1]!,
    localBounds[2] + 1.5 * feather.radius[0]!, localBounds[3] + 1.5 * feather.radius[1]!,
  ] as const;
  const arcs = commands && localBounds && mode==='inner' ?
    circularCorners(commands,m,feather,localBounds,cdf) : undefined;
  const corrections = mode === 'inner' && rings.length === 1 && !m.b && !m.c
    ? squareJoinRows(rings[0]!,sx,sy,x0,y0,w,cdf) : undefined;
  // DOMMatrix fields are browser accessors. The matrix and its inverse
  // do not change between pixels of the same coverage image.
  const {a:xx, b:yx, c:xy, d:yy, e:tx, f:ty} = m;
  const row = new Float64Array(w + 1);
  const edges = [];
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!,
        b = ring[(i + 1) % ring.length]!;
      if (a[1] === b[1]) continue;
      const sign = a[1] < b[1] ? 1 : -1;
      const lo = sign > 0 ? a : b,
        hi = sign > 0 ? b : a;
      edges.push({ lo, hi, sign, slope: (hi[0] - lo[0]) / (hi[1] - lo[1]) });
    }
  for (let y = 0; y < h; y++) {
    row.fill(0);
    const center = y + y0;
    for (const { lo, hi, sign, slope } of edges) {
      const start = Math.max(-3, (lo[1] - center) / sy),
        end = Math.min(3, (hi[1] - center) / sy);
      if (end <= start) continue;
      const dx = (slope - tilt) * sy;
      // Parallel edges integrate exactly. Else split the corner interval in
      // Gaussian space and integrate its normal mass, preserving winding.
      // Keep edge travel per integration step within 1/8 of the horizontal
      // Gaussian deviation. A half-deviation step shifts the coverage of
      // diagonal feather edges enough to survive RGBA8 compositing.
      const steps = Math.min(128, Math.max(1, Math.ceil((Math.abs(dx) * (end - start) * 8) / sx)));
      let previous = cdf(start);
      for (let j = 1; j <= steps; j++) {
        const t = start + ((end - start) * j) / steps,
          next = cdf(t);
        const weight = sign * (next - previous);
        previous = next;
        if (weight === 0) continue;
        const x = lo[0] + slope * (center - lo[1]) + dx * (t - (end - start) / (2 * steps)) - x0;
        const first = Math.min(w, Math.max(0, Math.ceil(x - 3 * sx)));
        const last = Math.min(w, Math.ceil(x + 3 * sx));
        // Accumulate differences. Only pixels within the edge ramp need a CDF lookup.
        let prior = weight;
        row[0] = row[0]! + weight;
        for (let col = first; col < last; col++) {
          const value = weight * cdf((x - col) / sx);
          row[col] = row[col]! + value - prior;
          prior = value;
        }
        row[Math.max(0, last)] = row[Math.max(0, last)]! - prior;
      }
    }
    const joins = corrections?.(y);
    let coverage = 0;
    const Y = top + y + 0.5 - ty, alongX = xy * Y, alongY = xx * Y;
    for (let x = 0; x < w; x++) {
      coverage += row[x]!;
      const index = 4 * (y * w + x) + 3;
      if (mode === 'fill') {
        data[index - 3] = data[index - 2] = data[index - 1] = 255;
        data[index] = 255 * paintAlpha * Math.min(1, Math.abs(coverage));
        continue;
      }
      // The original path clips its blurred inverse. Intersect the two
      // coverages before paint opacity, including at fractional edge pixels.
      if (!data[index]) continue;
      let outsideMass = 1, hole = Math.min(1, Math.abs(coverage));
      // The outer mass is at most one. A residual <= 2^-10 contributes
      // less than 0.25 of one alpha byte even after half-float rounding.
      // Corner and join corrections must still run before quantization.
      if (!arcs && !joins?.[x] && (hole === 1 || (paintAlpha <= 1 && hole >= 1 - 1/1024))) { data[index] = 0; continue; }
      if (outer) {
        const X = left + x + 0.5 - tx;
        const lx = (yy * X - alongX) / det, ly = (alongY - yx * X) / det;
        if (arcs) {
          const px=lx-ox, py=ly-oy;
          const corner=arcs.corners.get((px>arcs.midX?1:-1)+(py>arcs.midY?2:-2))!;
          const u=corner.sx*(px-corner.cx), v=corner.sy*(py-corner.cy);
          if (u >= 0 && v >= 0) hole = 1 - corner.edge(corner.radius - u, corner.radius - v);
          else if (u >= -3 * rx && v >= -3 * ry && Math.max(u, v) >= corner.radius - 3 * rx) {
            // On the straight side of a tangent, Rive's flat strip follows
            // the edge normal. A scanline convolution alone still sees the
            // adjacent arc and darkens the edge. Keep the clipped support
            // sharp, otherwise transition over one projected pixel.
            const distance = Math.min(u, v);
            const mix = rx * scaleX <= 1 / 3 + 1e-7 ? 1 : Math.min(1, -distance * scaleX);
            const flat = 1 - corner.edge(corner.radius - u, corner.radius - v);
            hole += mix * (flat - hole);
          }
        }
        if (lx - outer[0] < 3 * rx || outer[2] - lx < 3 * rx ||
            ly - outer[1] < 3 * ry || outer[3] - ly < 3 * ry) {
          outsideMass = (cdf((outer[2] - lx) / rx) - cdf((outer[0] - lx) / rx)) *
            (cdf((outer[3] - ly) / ry) - cdf((outer[1] - ly) / ry));
        }
      }
      if (joins) hole = Math.max(0,Math.min(1,hole+joins[x]!));
      const inverse = roundCoverage(Math.max(0, outsideMass - hole));
      data[index] = Math.min(data[index]!, inverse * paintAlpha * 255);
    }
  }
}


/** Evaluate the two sides of a feathered layout stroke in the local path space.
 * Sampling the offscreen silhouette at the viewport edge would repeat its outermost texel. */
export function paintLayoutFeather(image: ImageData, values: Float32Array, rounded: boolean, feather: OutlineFeather,
  strokeWidth: number | undefined, matrix: readonly [number,number,number,number,number,number],
  penX: number, penShear: number, penY: number): void {
  const [a,b,c,d,e,f] = matrix, det = a*d-b*c;
  if (!det || strokeWidth === 0) return;
  const cdf = integral ??= makeIntegral();
  let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity;
  for (let i=0;i<values.length;i+=2) {
    left=Math.min(left,values[i]!); right=Math.max(right,values[i]!);
    top=Math.min(top,values[i+1]!); bottom=Math.max(bottom,values[i+1]!);
  }
  const midX=(left+right)/2, midY=(top+bottom)/2;
  const halfW=(right-left)/2, halfH=(bottom-top)/2;
  const radii=rounded ? [values[0]!-left,right-values[2]!,bottom-values[11]!,values[18]!-left] : [0,0,0,0];
  const sigma=feather.radius[0]! / 2, ox=feather.offset?.[0] ?? 0, oy=feather.offset?.[1] ?? 0;
  for (let y=0;y<image.height;y++) for (let x=0;x<image.width;x++) {
    const u=x+0.5-e, v=y+0.5-f;
    const px=(d*u-c*v)/det-ox, py=(a*v-b*u)/det-oy;
    const rx=px-midX, ry=py-midY;
    const radius=radii[ry<0 ? (rx<0 ? 0:1) : (rx<0 ? 3:2)]!;
    let coverage: number;
    if (strokeWidth === undefined && radius === 0) {
      coverage=(cdf((right-px)/sigma)-cdf((left-px)/sigma))*(cdf((bottom-py)/sigma)-cdf((top-py)/sigma));
    } else {
      const qx=Math.abs(rx)-halfW+radius, qy=Math.abs(ry)-halfH+radius;
      const edge=Math.hypot(Math.max(qx,0),Math.max(qy,0));
      const distance=edge+Math.min(Math.max(qx,qy),0)-radius;
      if (strokeWidth === undefined) coverage=cdf(-distance/sigma);
      else {
        const nx=(edge ? Math.max(qx,0)/edge : Number(qx>qy))*Math.sign(rx);
        const ny=(edge ? Math.max(qy,0)/edge : Number(qy>=qx))*Math.sign(ry);
        // Rive feathers the selected stroke path. For a fixed pen the width
        // and feather are both measured after the path transform.
        const normalScale=Math.hypot(nx/penX,(ny-penShear*nx/penX)/penY);
        const penDistance=distance/normalScale;
        coverage=cdf((strokeWidth/2-penDistance)/sigma)-cdf((-strokeWidth/2-penDistance)/sigma);
      }
    }
    if (coverage <= 0) continue;
    const i=(y*image.width+x)*4;
    image.data[i]=image.data[i+1]=image.data[i+2]=255;
    image.data[i+3]=255*coverage;
  }
}
