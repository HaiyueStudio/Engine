import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { convert, readRiv, sha256 } from '../conversion.mjs';
import { buildPlayerPreview } from './player-preview.mjs';
import { createPackageResources } from '../../consumer/package-resources.mjs';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../../dist/convert/index.js';

const [input, reference, engine] = process.argv.slice(2);
if (!input || !reference || !engine) throw Error('Supply the Inventory .riv, live-inventory JSON and Engine checkout');
const bytes = await readRiv(input);
const oracle = JSON.parse(await readFile(reference));
assert.equal(oracle.sourceSha256, sha256(bytes));
assert.deepEqual(oracle.runs.map(r => r.gesture),
  ['idle','drop','drop','cancel','release-outside','store-left','store-right','cancel-loaded','outside-loaded']);
const selection = {artboard:'Inventory', stateMachine:'State Machine 1'};
const converted = await convert(bytes, selection, 'MIT', '2.57.1', 'candidate');
const files = new Map(decodeRiveHyaArchive(converted.packageBytes, RIVE_CONVERSION_HARD_LIMITS).map(f => [f.path, f.bytes]));
const document = JSON.parse(new TextDecoder().decode(files.get('composition.json')));
const core = document.parts.find(p => p.id === 'core').document;
const data = document.parts.find(p => p.id === 'data-binding').document;
const root = data.instances[0].id;
const preview = await mkdtemp(resolve('artifacts/inventory-candidate-'));
let bundle, createHyaPlayer;
try {
  bundle = await buildPlayerPreview(resolve(engine), preview);
  ({createHyaPlayer} = await import(pathToFileURL(bundle.file)));
} finally {
  // mkdtemp created a dedicated child of the local artifacts directory.
  await rm(preview, {recursive:true,force:true});
}
const routesInput = document.parts.some(p => p.id === 'interaction');
const resources = createPackageResources(converted.manifest, core, new URL('https://archive.invalid/'), url => {
  const file = files.get(url.pathname.slice(1));
  if (!file) throw Error('Missing archive resource ' + url.pathname);
  return new Response(file);
});
const host = {resources:resources.port, invalidate() {},
  capabilities:new Set(document.parts.map(p => p.document.extension).filter(Boolean).concat('org.haiyue.animation-core@1','org.haiyue.vector-shape@1'))};
const tilePaths = {bottom:['propertyOfEquipment','bottomList'], weapon:['propertyOfEquipment','weaponList'],
  backpack:['propertyOfBackpackHealth','backpackList'], medical:['propertyOfBackpackHealth','medicalList']};
const signature = ({name, category, inactive, position}) => ({name, category, inactive, position});
function expected(snapshot) {
  return {mode:snapshot.mode, grid:snapshot.grid.map(signature), ...Object.fromEntries(
    Object.keys(tilePaths).map(key => [key,snapshot[key].map(tile => ({
      position:tile.position, items:tile.items.map(signature),
    }))]))};
}
function actual(owner) {
  const read = (id, path) => owner.data.read(id,path);
  const position = id => ['numPositionX','numPositionY','numScaleX','numScaleY'].map(k => read(id,[k]));
  const item = id => ({name:read(id,['itemName']), category:read(id,['itemCategory']),
    inactive:read(id,['isDeactivate']), position:position(id)});
  const result = {mode:read(root,['mode']), grid:read(root,['propertyOfItemGrid','itemList']).map(item)};
  for (const [key,path] of Object.entries(tilePaths)) {
    try {
      result[key] = read(root,path).map(id => ({
        position:position(id), items:read(id,['vmPropertyList']).map(item),
      }));
    }
    catch (error) {
      if (error.code !== 'E_DATA_RUNTIME_PATH') throw error;
      result[key] = {unresolvedPath:path};
    }
  }
  return result;
}

function sharesSourceItem(owner, index) {
  try {
    const grid = owner.data.read(root, ['propertyOfItemGrid', 'itemList']);
    const slots = owner.data.read(root, tilePaths.bottom);
    if (!grid.length || !slots[index]) return null;
    const items = owner.data.read(slots[index], ['vmPropertyList']);
    return items.length ? items[0] === grid[0] : null;
  } catch (error) {
    if (error.code === 'E_DATA_RUNTIME_PATH') return null;
    throw error;
  }
}

const runs = [];
for (const run of oracle.runs) {
  assert.ok(run.inputs?.length > 0);
  assert.equal(run.inputs.length,run.models.length);
  const viewport = [core.canvas.width,core.canvas.height], scale = Math.min(256/viewport[0],160/viewport[1]);
  const owner = await createHyaPlayer(document,{host, viewport, mode:'evaluate'});
  const frames = [];
  let firstDifference;
  let identity;
  try {
    for (const [i,inputs] of run.inputs.entries()) {
      const events = inputs.map(e => ({...e, consumed:false, kind:e.kind === 'pointer-exit' ? 'pointer-cancel' : e.kind,
        ...(e.point && {point:e.point.map((v,axis) => (v - ((axis ? 160 : 256) - viewport[axis]*scale)/2)/scale)})}));
      const request = {sequence:i+1,deltaSeconds:i ? 1/12 : 0,viewport,dpr:1,input:routesInput ? events : []};
      const deadline = performance.now()+12000;
      while (!owner.advance(request).ready) {
        if (performance.now()>deadline) throw Error('HYA resources unavailable on frame ' + i);
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      const rive = expected(run.models[i]), hya = actual(owner);
      for (const key of Object.keys(rive)) if (!isDeepStrictEqual(rive[key],hya[key]))
        firstDifference ??= {frame:i,field:key,expected:rive[key],actual:hya[key]};
      frames.push({rive,hya, undispatchedInputs:routesInput ? [] : events.map(e => e.kind)});
    }
    if (run.gesture.startsWith('store-')) {
      assert.equal(typeof run.sharesSourceItem, 'boolean', 'Recapture the reference with the item identity probe');
      identity = {rive:run.sharesSourceItem, hya:sharesSourceItem(owner, run.gesture === 'store-left' ? 0 : 1)};
      if (identity.rive !== identity.hya)
        firstDifference ??= {frame:frames.length - 1,field:'sharesSourceItem',expected:identity.rive,actual:identity.hya};
    }
  } finally { owner.dispose(); }
  runs.push({gesture:run.gesture, frames, firstDifference, identity});
}
assert.equal(resources.stats.leases,0);
const status = runs.some(r => r.firstDifference || r.frames.some(f => f.undispatchedInputs.length)) ? 'different' : 'passed';
const out = resolve('artifacts/inventory-native-' + Date.now() + '.json');
await writeFile(out,JSON.stringify({status,sourceSha256:oracle.sourceSha256,referenceSha256:sha256(await readFile(reference)),
  archiveSha256:sha256(converted.packageBytes),playerSha256:bundle.evidence.sha256,runs}));
console.log(status,out);
if (status === 'different') process.exitCode = 1;
