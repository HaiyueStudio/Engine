// The original tessellator owns curves, dashes, caps, joins, holes and triangle emission.
// This port unions its overlapping coverage polygons once before alpha compositing.
// @ts-expect-error The dependency's ESM build has no adjacent declaration mapping.
import clipping from 'polygon-clipping/dist/polygon-clipping.esm.js';
import type {Polygon} from 'polygon-clipping';
import {shareStrokeTemplates, type AnimationStrokeCoveragePort} from '../AnimationPathTessellator.js';
const polygonClipping = clipping as typeof import('polygon-clipping');

function sweepFailure(error:unknown):error is Error {
  return error instanceof Error && (/^(?:Unable to find segment #.* in SweepLine tree[.]|Unable to complete output ring starting at |Infinite loop when passing sweep line over endpoints)/.test(error.message)
    || error instanceof RangeError && !!error.stack?.includes('isExteriorRing'));
}

function rounded(polygons:Polygon[], round:(value:number)=>number):Polygon[] {
  return polygons.map(polygon => polygon.map(ring =>
    ring.map(([x,y]): [number,number] => [round(x),round(y)])));
}

function retryUnion(polygons:Polygon[], error:Error):Polygon[] {
  if (!(error instanceof RangeError) && !error.message.startsWith('Infinite loop')) {
    const vertices=rounded(polygons,Math.fround);
    try {
      return polygonClipping.union(vertices[0]!,...vertices.slice(1));
    } catch (next) {
      if (!sweepFailure(next)) throw next;
    }
  }
  // Independent batches introduce new intersections between grid vertices.
  // Re-snap these before the final sweep so matching endpoints stay identical.
  const snap=(v:number)=>Math.round(v*4096)/4096;
  const vertices=rounded(polygons,snap);
  const blocks:Polygon[][]=[];
  for(let start=0;start<vertices.length;start+=32)
    blocks.push(polygonClipping.union(vertices[start]!, ...vertices.slice(start+1,start+32)));
  if(blocks.length===1) return blocks[0]!;
  const rings=blocks.map(block=>rounded(block,snap));
  return polygonClipping.union(rings[0]!,...rings.slice(1));
}
export const productionStrokeCoverage: AnimationStrokeCoveragePort = Object.freeze({union(contours: Parameters<AnimationStrokeCoveragePort['union']>[0]) {
  const polygons: Polygon[] = contours.filter(ring => ring.length >= 3 && Math.abs(ring.reduce((sum, point, index) => {const next = ring[(index + 1) % ring.length]!;return sum + point.x * next.y - next.x * point.y;}, 0)) > 1e-12)
    .map(ring => [ring.map(point => [point.x, point.y] as [number, number])]);
  if (!polygons.length) return Object.freeze([]);
  let merged;
  try {
    merged = polygonClipping.union(polygons[0]!, ...polygons.slice(1));
  } catch (error) {
    // Independently offset joins can meet a segment within a few double
    // ULPs. Retry sweep failures in vertex-buffer precision, or fixed point
    // for a runaway sweep where near-coincident intersections proliferate.
    // Preserve the union (including holes), and never draw overlapping
    // translucent strips independently or swallow a failed final sweep.
    if (!sweepFailure(error)) throw error;
    merged=retryUnion(polygons,error);
  }
  return Object.freeze(merged.map(polygon => Object.freeze({rings: Object.freeze(polygon.map(ring => Object.freeze(ring.slice(0, -1).map(([x, y]) => Object.freeze({x, y})))))})));
}});
shareStrokeTemplates(productionStrokeCoverage);
