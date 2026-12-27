/** Linear part of node-to-artboard in authored (Y-down) coordinates.
 * Translation cancels when the stroked outline is returned to the node. Rotation
 * and reflection preserve pen width, so only the stretch and shear are needed. */
export function strokeSpaceBasis(chain: readonly ArrayLike<number>[]): readonly [number,number,number] {
  let a=1,b=0,c=0,d=1;
  for (const m of chain) {
    [a,b,c,d]=[m[0]!*a-m[4]!*b,-m[1]!*a+m[5]!*b,
      m[0]!*c-m[4]!*d,-m[1]!*c+m[5]!*d];
  }
  const x=Math.hypot(a,b), y=Math.abs(a*d-b*c)/x;
  // A collapsed node has no invertible local plane. Its ordinary mesh collapses too.
  if (!(x>0 && y>0 && Number.isFinite(y))) return [1,0,1];
  const shear=(a*c+b*d)/x;
  if (Math.abs(x-1)<1e-7 && Math.abs(y-1)<1e-7 && Math.abs(shear)<1e-7) return [1,0,1];
  return [x,shear,y];
}
