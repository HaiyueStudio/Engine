import { readFile } from 'node:fs/promises';
import { firstFrameTraceDifference } from './results.mjs';

const [before, after, asset, replayIndex = '0'] = process.argv.slice(2);
if (!before || !after || !asset || !/^\d+$/.test(replayIndex))
  throw Error('Usage: node scripts/p1/compare-traces.mjs <before.json> <after.json> <asset-id> [replay-index]');
async function readFrames(file) {
  const report = JSON.parse(await readFile(file, 'utf8'));
  return report.cases.find(c => c.id === asset)?.observations?.sdk[Number(replayIndex)]?.observations;
}
const result = firstFrameTraceDifference(...await Promise.all([readFrames(before), readFrames(after)]));
console.log(JSON.stringify({asset, replay:Number(replayIndex), ...result}, null, 2));
process.exitCode = result.status === 'matched-observations' ? 0 : 1;
