import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sha, fileHashes, verifyKit } from '../scripts/p4/identity.mjs';
import { registerDevice } from '../scripts/p4/collect.mjs';

test('P4 slots require distinct hardware and the same candidate and kit', () => {
  const revision = '1'.repeat(40), kitSha = 'e'.repeat(64);
  const run = {kind:'rive-p4-device-run@1',revision,kitSha,slot:'a',machine:{machineId:'f'.repeat(64)}};
  const seen = new Map();
  registerDevice(seen,run,kitSha,revision);
  assert.throws(()=>registerDevice(seen,{...run,slot:'b'},kitSha,revision),/physical device/);
  assert.throws(()=>registerDevice(seen,run,kitSha,revision),/slot/);
  assert.throws(()=>registerDevice(new Map(),run,'c'.repeat(64),revision));
  assert.throws(()=>registerDevice(new Map(),run,kitSha,'2'.repeat(40)));
  registerDevice(seen,{...run,slot:'b',machine:{machineId:'a'.repeat(64)}},kitSha,revision);
  assert.equal(seen.size,2);
});

test('P4 integrity includes nested files and rejects modified or additional payloads',async () => {
  const root=await mkdtemp(join(tmpdir(),'rive-p4-test-'));
  try {
    await mkdir(join(root,'data'));
    await writeFile(join(root,'data','source'),'a');
    const manifest={kind:'rive-p4-device-kit@1',revision:'1'.repeat(40),files:await fileHashes(root)};
    await writeFile(join(root,'kit.json'),JSON.stringify(manifest));
    const digest=sha(await readFile(join(root,'kit.json')));
    assert.deepEqual(await verifyKit(root,digest),manifest);
    await writeFile(join(root,'data','new'),'a');
    await assert.rejects(verifyKit(root,digest),/contents changed/);
    await rm(join(root,'data','new'));
    await writeFile(join(root,'data','source'),'b');
    await assert.rejects(verifyKit(root,digest),/contents changed/);
    await assert.rejects(verifyKit(root,'a'.repeat(64)),/identity mismatch/);
  } finally {await rm(root,{recursive:true,force:true});}
});
