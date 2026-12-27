// Retain the source identities and clock readings behind audioSchedule
// without shipping the full replay archive or its embedded pixel buffers.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {compareCase} from '../p1/results.mjs';

const [kit,raw,out] = process.argv.slice(2);
const id='official-game-menu-ad-police-files';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const asset=JSON.parse(await readFile(join(kit,'site','cases',id,'asset.json')));
const fidelity=JSON.parse(await readFile(join(out,'fidelity.json')));
assert.equal(hash(await readFile(join(kit,'kit.json'))),fidelity.kitSha256);
assert.equal(asset.id,id);
assert.equal(asset.replays,2);
assert.equal(asset.steps.length,17);
const rows=[];
for (const browser of ['chrome','edge']) {
  const row=fidelity.samples.find(r=>r.browser===browser && r.asset===id);
  const file=row.raw.replays;
  assert.equal(file.path,browser+'-'+id+'-replays.json.gz');
  const bytes=await readFile(join(raw,file.path));
  assert.equal(hash(bytes),file.sha256);
  const {cases}=JSON.parse(gunzipSync(bytes));
  const result=compareCase({observations:cases},asset,['audioSchedule']).audioSchedule;
  assert.equal(result.status,'matched-observations');
  assert.equal(result.actionOutcomes.verifiedControlStarts,8);
  const replays=cases.official.map((run,i)=>({rive:run.audioSchedule,hya:cases.sdk[i].audioSchedule}));
  rows.push({browser,raw:file,result,replays});
}
await writeFile(join(out,'schedule.json'),JSON.stringify({
  kit:fidelity.kitSha256,id,scope:'Silent scenario and separate positive control in each realm. No acoustic latency measurement.',rows
},null,2)+'\n');
