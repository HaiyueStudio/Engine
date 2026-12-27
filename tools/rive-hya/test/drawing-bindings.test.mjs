import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHyaComposition, parseHyaDataBinding } from '@haiyue/animation-spec/hya-production';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../dist/convert/index.js';
import { convert } from '../scripts/conversion.mjs';
import { riveBindingPath, scalarBindings } from '../scripts/bound-properties.mjs';
import { applyViewModelText } from '../scripts/evaluate.mjs';
import { drawingInputs, frameStarts } from '../scripts/drawing-inputs.mjs';
import { textProbe } from './fixtures/paint-probe.mjs';
import { riveWriter } from './fixtures/authored-control.mjs';
import { createHyaPlayer } from '@haiyue/extensions/hya-player';

test('two nested instances render from independent, replaceable model paths', async () => {
  const {record,bytes} = riveWriter();
  record('Backboard');
  record('ViewModel',{name:'Badge'});
  record('ViewModelPropertyColor',{name:'ink'});
  for (const [i,color] of [0xffff0000,0xff0000ff].entries()) {
    record('ViewModelInstance',{name:'Color '+i,viewModelId:0});
    record('ViewModelInstanceColor',{propertyValue:color});
  }
  record('ViewModel',{name:'Pair'});
  for (const name of ['left','right']) record('ViewModelPropertyViewModel',{name,viewModelReferenceId:0});
  record('ViewModelInstance',{name:'Pair default',viewModelId:1});
  for (const i of [0,1]) record('ViewModelInstanceViewModel',{viewModelPropertyId:i,propertyValue:i});
  record('Artboard',{name:'Pair board',width:96,height:96,viewModelId:1});
  for (const i of [0,1]) record('NestedArtboard',{name:'Child '+i,parentId:0,artboardId:1,x:32*i,dataBindPathIds:[1,i]});
  record('Artboard',{name:'Child',width:24,height:32,viewModelId:0});
  record('Shape',{parentId:0,x:12,y:16});record('Ellipse',{parentId:1,width:18,height:18});
  record('Fill',{parentId:1});record('SolidColor',{parentId:3,colorValue:0xffffffff});
  record('DataBindContext',{propertyKey:37,sourcePathIds:[0,0]});
  const result = await convert(Uint8Array.from(bytes),{artboard:'Pair board'},'MIT','2.57.1','candidate');
  const files = decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const {document} = parseHyaComposition(files.find(f=>f.path==='composition.json').bytes);
  const data = document.parts.find(p=>p.id==='data-binding').document;
  assert.deepEqual(data.bindings.map(b=>b.source.path),[['left','ink'],['right','ink']]);
  assert.equal(new Set(data.bindings.map(b=>b.target)).size,2);
  const player = await createHyaPlayer(document,{mode:'evaluate',viewport:[96,96],host:{invalidate(){},
    capabilities:new Set(document.parts.flatMap(p=>[p.extension,...p.requires]))}});
  try {
    const owner=player.data, root='Pair default', frame=sequence=>player.advance({sequence,deltaSeconds:0,viewport:[96,96],dpr:1});
    assert.equal(frame(1).ready,true);
    assert.deepEqual(owner.read(root,['right','ink']),[0,0,1,1]);
    owner.run(w=>w.set(root,['left','ink'],[0,1,0,1]));
    assert.equal(frame(2).ready,true);
    assert.deepEqual(data.bindings.map(b=>owner.readBinding(b.id)),[[0,1,0,1],[0,0,1,1]]);
    owner.run(w=>w.set(root,['left'],owner.read(root,['right'])));
    assert.equal(frame(3).ready,true);
    assert.deepEqual(data.bindings.map(b=>owner.readBinding(b.id)),[[0,0,1,1],[0,0,1,1]]);
  } finally {player.dispose();}
});

test('a float32 sprite clock selects every recorded tile on the exact playback boundary', () => {
  for (const fps of [8, 12, 24, 30, 60, 120]) {
    let clock = 0;
    const starts = frameStarts(300, fps);
    for (const [index, time] of starts.entries()) {
      assert.equal(Math.fround(time), time);
      assert.ok(time <= clock && time <= index / fps);
      if (index) assert.ok(time > (index - 0.001) / fps);
      clock += 1 / fps;
    }
  }
});

test('initial text accepts only its own readable property and preserves a valid adjacent binding', () => {
  const encoded = (bytes) => ({ type: 'bytes', base64: Buffer.from(bytes).toString('base64') });
  const report = { objects: [{ sourceName: 'TextValueRun', neutralObjectId: 'run' }] };
  const objects = new Map();
  function binding(key, path, flags = 0) {
    const id = String(objects.size);
    const fields = { propertyKey: { value: key }, sourcePathIds: encoded(path), flags: { value: flags } };
    report.objects.push({
      sourceName: 'DataBindContext',
      neutralObjectId: id,
      properties: Object.keys(fields).map((name) => ({ sourceName: name, neutralFieldIds: [name] })),
    });
    objects.set(id, { properties: Object.entries(fields).map(([id, value]) => ({ id, value })) });
  }
  binding(999, [1, 1]);
  binding(268, [1, 0]);
  binding(268, [0, 1]);
  binding(268, [1, 0, 1]);
  binding(268, [1, 1], 1);
  const run = { sourceName: 'TextValueRun', objectId: 'run', fields: { text: 'authored' } };
  applyViewModelText(
    { entries: [run] },
    { label: 'correct', other: 'wrong' },
    report,
    objects,
    ['label', 'other'],
    1,
  );
  assert.equal(run.fields.text, 'correct');
  assert.deepEqual(riveBindingPath(encoded([0xff, 0xff, 0xff, 0xff, 0x1f])), []);
});

async function dataPart(bytes, artboard, target = 'candidate') {
  const conversion = await convert(bytes, { artboard }, 'MIT', '2.40.0', target);
  const archive = decodeRiveHyaArchive(conversion.packageBytes, RIVE_CONVERSION_HARD_LIMITS);
  const composition = archive.find((file) => file.path === conversion.manifest.composition);
  const { document } = parseHyaComposition(composition.bytes);
  return { data: document.parts.find((p) => p.id === 'data-binding')?.document, report: conversion.report };
}

test('string and color bindings address actual emitted components; multi-run writes need the supporting player', async () => {
  for (const multi of [false, true]) {
    const bytes = textProbe(false, { bindings: true, secondRun: multi });
    const { data, report } = await dataPart(bytes, 'Text probe');
    const paths = data.bindings.map((b) => b.targetPath.join('.'));
    assert.deepEqual(
      data.models[0].properties.map((p) => p.kind),
      ['string', 'color', 'boolean'],
    );
    assert.ok(paths.includes(multi ? 'components.0.text.run.0.value' : 'components.0.text.value'));
    assert.ok(paths.includes('components.0.paint.fill.color'));
    assert.equal(report.diagnostics.filter((d) => d.message.includes('no executable HYA mapping')).length, 0);
    if (multi) {
      const old = await dataPart(bytes, 'Text probe', '0.3.0');
      assert.deepEqual(
        old.data.bindings.map((b) => b.targetPath.join('.')),
        ['components.0.paint.fill.color'],
      );
      assert.equal(old.report.diagnostics.filter((d) => d.message.includes('property 268')).length, 1);
    }
  }
});

test('an unsupported neighbour cannot hide a bound initially transparent fill or claim its coverage', async () => {
  const { record, bytes } = riveWriter();
  record('Backboard');
  record('ViewModel', { name: 'Palette' });
  record('ViewModelPropertyColor', { name: 'tint' });
  record('ViewModelInstance', { name: 'Palette defaults', viewModelId: 0 });
  record('ViewModelInstanceColor', { propertyValue: 0 });
  record('Artboard', { name: 'Test', width: 80, height: 80, viewModelId: 0 });
  record('Shape', { parentId: 0 });
  record('Ellipse', { parentId: 1, width: 24, height: 24 });
  record('Fill', { parentId: 1 });
  record('SolidColor', { parentId: 3, colorValue: 0 });
  record('DataBindContext', { propertyKey: 37, sourcePathIds: [0, 0] });
  record('DataBindContext', { propertyKey: 999, sourcePathIds: [0, 0] });
  const { data, report } = await dataPart(Uint8Array.from(bytes), 'Test');
  assert.equal(data.bindings.length, 1);
  assert.deepEqual(data.instances[0].values.tint, [0, 0, 0, 0]);
  const warnings = report.diagnostics.filter((d) => d.message.includes('no executable HYA mapping'));
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].source.propertyKey, 999);
});

test('selected model and default instance resolve by their source indices', () => {
  const row = (sourceName, fields = {}) => ({ visit: { sourceName }, fields });
  const rows = [
    row('ViewModel', { name: 'First' }),
    row('ViewModelPropertyNumber', { name: 'unused' }),
    row('ViewModelInstance', { name: 'Other' }),
    row('ViewModel', { name: 'Selected' }),
    row('ViewModelPropertyString', { name: 'label' }),
    row('ViewModelInstance', { name: 'First instance' }),
    row('ViewModelInstanceString', { propertyValue: 'correct' }),
    row('ViewModelInstance', { name: 'Second instance' }),
    row('ViewModelInstanceString', { propertyValue: 'incorrect' }),
  ];
  const { document } = scalarBindings(rows, { unbound: true, partial: true, modelIndex: 1 });
  const parsed = parseHyaDataBinding(document);
  assert.equal(parsed.instances[0].model, 'Selected');
  assert.equal(parsed.instances[0].values.label, 'correct');
});

test('bounded drawings reject ambiguous frames and invalid input coordinates before launching Chrome', () => {
  const rows = [
    { frame: 1, inputs: [{ kind: 'pointer-down', pointerId: 1, point: [2, 3] }], data: { label: 'active' } },
  ];
  assert.deepEqual(drawingInputs(rows, 2), rows);
  assert.deepEqual(
    drawingInputs([{ frame: 0, data: { color: [0, 1, 1, 0.5] } }], 1)[0].data.color,
    [0, 1, 1, 0.5],
  );
  assert.throws(() => drawingInputs([{ frame: 0, data: { 'stateMachine.input': 1 } }], 1), /write/);
  assert.throws(() => drawingInputs(rows, 1), /frame/);
  assert.throws(() => drawingInputs([...rows, ...rows], 2), /frame/);
  assert.throws(
    () =>
      drawingInputs(
        [{ frame: 0, inputs: [{ kind: 'pointer-down', pointerId: 1, point: [0, Infinity] }] }],
        1,
      ),
    /pointer/,
  );
});
