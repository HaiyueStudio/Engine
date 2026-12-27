// Verify emitted model addresses, independently of full-frame fidelity.
// Run against the pinned git object database, including sparse checkouts.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {RIVE_READER_REGISTRY} from '../../dist/import/index.js';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {convert} from '../conversion.mjs';

async function projection(name) {
  const ref=RIVE_READER_REGISTRY.publicCommit+':tests/unit_tests/assets/'+name+'.riv';
  const bytes=execFileSync('git',['show',ref],{cwd:process.argv[2],maxBuffer:64*1024*1024});
  const out=await convert(bytes,{},'NOASSERTION','2.57.1','candidate');
  const rows=decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const file=rows.find(e=>e.path==='composition.json');
  const part=JSON.parse(new TextDecoder().decode(file.bytes)).parts.find(p=>p.document.bindings);
  const document=part.document;
  for(const binding of document.bindings) {
    if(binding.source.mode!=='explicit') continue;
    assert(document.instances.some(row=>row.id===binding.source.instance),name+' missing source '+binding.id);
    if(binding.converter)assert(document.converters.some(c=>c.id===binding.converter),name+' missing converter '+binding.id);
  }
  return document;
}

const focus=await projection('focusable_element');
const owners=Map.groupBy(focus.bindings.filter(b=>b.source.path.at(-1)==='isFocused'),b=>b.source.instance);
assert.equal(owners.size,5);
for (const links of owners.values()) assert.deepEqual(links.map(b=>b.direction).sort(),['read','write']);

const pointer=await projection('pointer_exit');
for (const parent of ['child','grand-child']) {
  const links=pointer.bindings.filter(b=>b.source.path.join('.')===parent+'.isOver');
  assert.deepEqual(links.map(b=>b.direction).sort(),['read','write']);
  assert(links.every(b=>b.source.instance===pointer.instances[0].id));
}

const image=await projection('image_binding_with_listener');
assert(image.bindings.some(b=>b.direction==='read'&&b.source.path[0]==='image1'&&b.targetPath[0]==='value'));
assert(image.bindings.some(b=>b.direction==='write'&&b.source.path[0]==='image2'));
const paint=await projection('color_passthrough_test');
const colors=paint.converters.flatMap(c=>c.operations.filter(op=>op.port==='rgba8'));
assert.equal(colors.length,2);
for (const op of colors) assert.deepEqual(op.arguments.refs.map(r=>r.path[0]),['red','green','blue','opacity']);
const timing=await projection('interpolation_zero_duration');
const operation=timing.converters.flatMap(c=>c.operations).find(op=>op.arguments?.motion);
assert.equal(operation.arguments.motion.duration,'ref0');
assert.deepEqual(operation.arguments.refs[0].path,['interpValue']);
console.log('Verified five official model projections, including five independent focus owners');
