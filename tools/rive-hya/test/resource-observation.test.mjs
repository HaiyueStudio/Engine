import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createResourceObservation} from '../scripts/p1/resource-observation.mjs';
import {compareCase} from '../scripts/p1/results.mjs';

const hash = createHash('sha256').digest('hex');
const ref = {id:'slot', mimeType:'application/octet-stream', byteLength:0, sha256:hash, revision:'initial'};
const action = (id, resourceId, outcome, replacementSha256) => ({
  id, kind:'resource-replacement', payload:{resourceId,outcome,revision:id,expectedSha256:hash,replacementSha256},
});
test('replacement keeps the committed bytes and revision on missing and failed acquisitions', async () => {
  let held = 0, bytes = new Uint8Array();
  const slots = await createResourceObservation([ref], async () => {
    held++;
    return {value:bytes, release() {held--;}};
  });
  const put = action('set','slot','applied',hash);
  const installed = await slots.replace(put);
  assert.deepEqual(installed,{id:'set',scope:'workload-blob',outcome:'applied',revision:'set',sha256:hash});
  assert.equal((await slots.replace(action('absent','other','missing',null))).outcome,'missing');
  bytes = Uint8Array.of(3);
  assert.deepEqual(await slots.replace(put),{...installed,outcome:'integrity-failure'});
  assert.equal(held,1);
  slots.dispose();
  assert.equal(held,0);
});
test('two matching missing-target receipts cannot qualify a requested replacement', () => {
  const put = action('set','slot','applied',hash);
  const frame = {actions:[{id:'set',scope:'workload-blob',outcome:'missing'}]};
  const report = {observations:{official:[{resources:[],observations:[frame]}],sdk:[{embeddedImageHashes:[],observations:[frame]}]}};
  const result = compareCase(report,{initialResources:[ref],steps:[{id:'0',actions:[put]}],replays:1},['resourceReplacement']);
  assert.equal(result.resourceReplacement.status,'different');
});

test('live image replacements release superseded decodes and cannot install after disposal', async t => {
  const {openLiveSession} = await import('../scripts/live-script-session.mjs');
  const bytes = Uint8Array.of(1,2,3);
  const digest = createHash('sha256').update(bytes).digest('hex');
  Object.defineProperty(globalThis, 'createImageBitmap', {value: async () => ({close(){}}), configurable:true});
  t.after(() => delete globalThis.createImageBitmap);
  const file = {artboardByIndex:() => ({stateMachineByIndex:()=>({}), delete(){}}), viewModelCount:()=>0, unref(){}};
  const installed = [], released = [];
  let decode;
  const runtime = {
    CustomFileAssetLoader: class {constructor(callbacks){this.callbacks=callbacks;} delete(){}},
    StateMachineInstance: class {advanceAndApply(){} delete(){}},
    load(_bytes, loader) {
      loader.callbacks.loadContents({name:'logo', isImage:true, setRenderImage(image){installed.push(image.id);}});
      return file;
    },
    makeRenderer:() => ({delete(){}}),
    decodeImage(_bytes,ready){decode(ready);},
  };
  const session = await openLiveSession(runtime, {}, bytes, {});
  t.after(()=>session.dispose());
  async function begin() {
    const started = new Promise(resolve => {decode=resolve;});
    const result = session.replaceImage('logo', bytes, digest);
    const ready = await started;
    return {result,finish(id){ready({id,unref(){released.push(id);}});}};
  }
  const first = await begin(), second = await begin();
  second.finish(2);
  assert.equal(await second.result,'applied');
  first.finish(1);
  assert.equal(await first.result,'superseded');
  const last = await begin();
  session.dispose();
  last.finish(3);
  await assert.rejects(last.result,/session closed/);
  assert.deepEqual(installed,[2]);
  assert.deepEqual(released,[2,1,3]);
});
