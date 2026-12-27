// Shared wire contract for the composition planner and model evaluator.
export const computedNumberPort = 'derive';
export function isFloat32Formula(op:Readonly<Record<string,unknown>>):boolean {
  return op.op==='custom' && op.protocol==='org.haiyue.formula-f32' && (op.port==='evaluate'||op.port==='format'||op.port===computedNumberPort||op.port==='rgba8'||op.port==='number');
}
