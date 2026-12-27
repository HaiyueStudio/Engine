import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { capabilities } from '../scripts/capability-map.mjs';
import { inventory, main } from '../scripts/capabilities.mjs';
import { parseHeaders } from '../scripts/capability-scan.mjs';

const scan = JSON.parse(readFileSync(new URL('./evidence/capability-scan.json',import.meta.url)));
test('7.6 snapshot separates wire coverage, external fixtures and HYA diagnostics',()=>{
  const {summary,cases,rejected,sourceDigest}=JSON.parse(readFileSync(new URL('./evidence/format-76.json',import.meta.url)));
  assert.equal(sourceDigest,scan.sourceDigest);
  assert.equal(summary.count,644);
  assert.equal(summary.read+rejected.length,summary.count);
  assert.equal(cases.filter(c=>c.target).length,16);
  assert.equal(new Set(cases.map(c=>c.file)).size,99);
  for (const [version,count] of [['7.4',21],['7.5',32],['7.6',33]]) {
    assert.deepEqual(summary.versions[version],{read:count,rejected:0});
    assert.equal(cases.filter(c=>c.version===version).length,count);
  }
  assert(cases.every(c=>c.composition && !c.error && Number.isInteger(c.diagnostics)));
  assert(cases.some(c=>c.modules));
  assert(cases.filter(c=>c.modules).every(c=>c.canvas||c.diagnostics>0));
  assert.deepEqual(cases.filter(c=>c.canvas).map(c=>c.canvas).sort(),
    ['gpu-canvas.grid-v1','gpu-canvas.nested-v1','gpu-canvas.sample-v1']);
  assert.deepEqual(cases.filter(c=>c.external).map(c=>c.attachment.path).sort(),
    ['tests/unit_tests/assets/Montserrat.ttf','tests/unit_tests/assets/batdude.png']);
});
test('default artboards round-trip for every previously rejected format fixture',()=>{
  const rows = new Map(scan.fixtures.conversions.map(row => [row.file,row]));
  for (const file of [
    'follow_path_path_0_opacity','events_on_states','deterministic_mode','death_knight',
    'layout/text_layout_7_3','layout/text_layout_pre_7_3','semantic/data_binding_lists',
    'semantic/data_binding_lists_items','rewards_demo','bad_skin','layoutstest_8-planets-grid',
    'hunter_x_demo','bullet_man','multi_listeners','spotify_kids_demo','zombie_skins','car_widgets_v01',
  ]) {
    const row = rows.get(file+'.riv');
    assert.ok(row,file);
    assert.equal(row.error,undefined,file);
    assert.ok(Number.isInteger(row.diagnostics),file);
  }
});
test('each factory belongs to one reviewed feature, independently of sample coverage',()=>{
  const data = inventory(scan);
  assert(data.summary.observedTypes < data.types.length);
  assert(data.types.find(t=>t.name==='Artboard').propertyKeys.includes(4));
  assert(data.properties.some(f=>!f.serialized && !f.observed.length));
  const rows = structuredClone(capabilities);
  const [a,b] = rows.filter(r=>r.types.length);
  const name = a.types.pop();
  assert.throws(()=>inventory(scan,rows),/Incomplete registry classification/);
  a.types.push(name);
  b.types.push(name);
  assert.throws(()=>inventory(scan,rows),/Duplicate type/);
});
test('upstream scan includes abstract fields, rejects missing headers and duplicate IDs',()=>{
  const factory = 'return new Leaf();';
  const headers = ['class ParentBase : public Core','static const uint16_t typeKey = 1;',
    'static const uint16_t widthPropertyKey = 12;', 'class LeafBase : public Parent',
    'static const uint16_t typeKey = 2;'].join('\n');
  assert.deepEqual(parseHeaders(factory,headers),{
    objects:[{key:2,name:'Leaf'}],properties:[{key:12,name:'Parent.width'}]});
  assert.throws(()=>parseHeaders('return new Other();',headers),/Incomplete/);
  assert.throws(()=>parseHeaders(factory,headers+'\nstatic const uint16_t xPropertyKey = 12;'),/Duplicate/);
});
test('published snapshots match converter, corpus, diagnostics and rendered documentation',async()=>{
  for (const sample of scan.samples)
    for (const target of ['0.3.0','candidate']) assert.equal(sample.targets[target].composition,true,sample.id+' '+target);
  assert.ok(scan.fixtures.results['7.3'].read>0);
  assert.deepEqual(Object.keys(scan.fixtures.results['7.3']),['read']);
  const invalid=structuredClone(scan);
  invalid.fixtures.rejectedFields[0].version='7.3';
  assert.throws(()=>inventory(invalid),assert.AssertionError);
  assert.throws(()=>inventory({...scan,sourceDigest:'changed'}),/refresh/);
  const bad = structuredClone(scan);
  bad.samples[0].targets.candidate.bindingWarnings++;
  assert.throws(()=>inventory(bad),assert.AssertionError);
  const missing = structuredClone(scan);
  missing.fixtures.conversions.pop();
  assert.throws(()=>inventory(missing),assert.AssertionError);
  await main(['--check']);
});
