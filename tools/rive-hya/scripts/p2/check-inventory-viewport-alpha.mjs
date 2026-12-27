import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
assert.equal(report.scope, 'Inventory paired backing surface diagnostic');
const [row] = report.cases;
assert.equal(row.id, 'official-inventory-demo-v2');
assert.equal(row.observations.official.length, 2);
assert.equal(row.observations.sdk.length, 2);
let maxAlphaDelta = 0, pixelsOverBudget = 0, samples = 0;
for (const [i, replay] of row.observations.official.entries()) {
  const sdk = row.observations.sdk[i];
  assert.equal(replay.observations.length, 17);
  assert.equal(sdk.observations.length, 17);
  for (const [j, reference] of replay.observations.entries()) {
    const frame = sdk.observations[j];
    assert.equal(frame.id, reference.id);
    assert.deepEqual(frame.surface, reference.surface);
    assert.ok(reference.atlas?.width >= reference.surface[0] && reference.atlas?.height >= reference.surface[1]);
    assert.deepEqual(frame.atlas, reference.atlas);
    const a = Buffer.from(reference.image.rgba, 'base64'), b = Buffer.from(frame.image.rgba, 'base64');
    assert.equal(a.length, 64*64*4);
    assert.equal(b.length, a.length);
    for (let k=3; k<a.length; k+=4) {
      const delta = Math.abs(a[k]-b[k]);
      samples++;
      maxAlphaDelta = Math.max(maxAlphaDelta, delta);
      if (delta>2) pixelsOverBudget++;
    }
  }
}
console.log(JSON.stringify({samples, maxAlphaDelta, pixelsOverBudget}));
assert.equal(pixelsOverBudget, 0, 'Padded viewport changed opacity beyond the original 2/255 budget');
