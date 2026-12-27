import assert from 'node:assert/strict';
import test from 'node:test';
import { createHyaData } from '@haiyue/extensions/hya-data';
import { convert } from '../scripts/conversion.mjs';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../dist/convert/index.js';
import { scopedMachine } from './fixtures/scoped-machine.mjs';
import { liveList } from './fixtures/live-list.mjs';

test('only a resolved negation can write through an isolated listener in an incomplete nested machine',async()=>{
  for (const converter of [0,1]) {
    const result=await convert(scopedMachine(false,false,converter),{artboard:'Pair',stateMachine:'Pair machine'},'MIT','2.57.1','candidate');
    const files=decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
    const {parts}=JSON.parse(new TextDecoder().decode(files.find(f=>f.path==='composition.json').bytes));
    assert.ok(result.report.diagnostics.some(d=>d.message.includes('Nested machine playback is not projected')));
    const listeners=parts.find(p=>p.id==='interaction')?.document.listeners??[];
    if (converter) { assert.equal(listeners.length,0); continue; }
    assert.equal(listeners.length,2);
    const doc=parts.find(p=>p.id==='data-binding').document;
    assert.deepEqual(doc.converters.map(c=>c.operations),[[{op:'boolean-not'}]]);
    const data=createHyaData(doc);
    try {
      const [action]=listeners[0].actions;
      const toggle=()=>{
        const value=data.readBinding(action.value.binding);
        data.run(w=>w.setBinding(action.binding,value));
        data.advance(0);
      };
      toggle();
      assert.equal(data.read('Default',['left','on']),true);
      assert.equal(data.read('Default',['right','on']),false);
      toggle();
      assert.equal(data.read('Default',['left','on']),false);
    } finally { data.dispose(); }
  }
});
for (const initial of [[], [0, 1]])
  test(
    'authored list identities survive inserts, moves and replacements from ' + initial.length + ' rows',
    async () => {
      const result = await convert(liveList(initial), { artboard: 'Stage' }, 'MIT', '2.57.1', 'candidate');
      const files = decodeRiveHyaArchive(result.packageBytes, RIVE_CONVERSION_HARD_LIMITS);
      const { parts } = JSON.parse(
        new TextDecoder().decode(files.find((f) => f.path === 'composition.json').bytes),
      );
      const { nodes } = parts.find((p) => p.id === 'core').document;
      const descriptors = nodes.find((n) => n.extensions?.listSlots)?.extensions.listSlots;
      assert.equal(descriptors?.length, 3);
      const data = createHyaData(parts.find((p) => p.id === 'data-binding').document);
      try {
        const ids = descriptors.map((d) => d.item);
        const list = () => data.read('Default', ['items']);
        assert.deepEqual(
          list(),
          initial.map((i) => ids[i]),
        );
        const change = (fn) => {
          data.run(fn);
          data.advance(0);
        };
        if (!initial.length)
          change((w) => {
            w.insert('Default', ['items'], 0, ids[0]);
            w.insert('Default', ['items'], 1, ids[1]);
          });
        change((w) => w.move('Default', ['items'], 1, 0));
        assert.deepEqual(list(), [ids[1], ids[0]]);
        change((w) => {
          w.remove('Default', ['items'], 0);
          w.insert('Default', ['items'], 0, ids[2]);
        });
        assert.deepEqual(list(), [ids[2], ids[0]]);
        change((w) => w.set(ids[2], ['alpha'], 0.42));
        assert.equal(data.read(ids[2], ['alpha']), 0.42);
        assert.ok(Math.abs(data.read(ids[0], ['alpha']) - 1 / 3) < 1e-6);
      } finally {
        data.dispose();
      }
    },
  );

test('interactive list slots bind each shape and listener to its own item', async () => {
  const result = await convert(liveList([0,1], true),{artboard:'Stage',stateMachine:'Live'},'MIT','2.57.1','candidate');
  const files = decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const {parts} = JSON.parse(new TextDecoder().decode(files.find(f => f.path === 'composition.json').bytes));
  const {nodes} = parts.find(p => p.id === 'core').document;
  const interaction = parts.find(p => p.id === 'interaction').document;
  const slots = nodes.find(n => n.extensions?.listSlots).extensions.listSlots;
  const bindings = parts.find(p => p.id === 'data-binding').document.bindings;
  for (const {node,item} of slots) {
    const shapes = nodes.filter(n => n.parent === node);
    const refs = nodes.filter(n => shapes.some(s => n.parent === s.id)).flatMap(n => n.extensions?.listHitTargets ?? []);
    assert.equal(refs.length,1);
    const listeners = interaction.listeners.filter(l => l.target === refs[0].target);
    assert.deepEqual(listeners.map(l => l.event).sort(),['pointer-down','pointer-move']);
    for (const listener of listeners)
      assert.equal(bindings.find(b => b.id === listener.actions[0].binding).source.instance,item);
  }
  assert.ok(!result.report.diagnostics.some(d => d.message.includes('property 800, has no executable')));
});


test('nested machines read and write the enclosing enum even with a same-named local boolean', async () => {
  const result = await convert(scopedMachine(true), {artboard:'Pair', stateMachine:'Pair machine'}, 'MIT', '2.57.1', 'candidate');
  const files = decodeRiveHyaArchive(result.packageBytes, RIVE_CONVERSION_HARD_LIMITS);
  const {parts} = JSON.parse(new TextDecoder().decode(files.find(f => f.path === 'composition.json').bytes));
  const document = parts.find(p => p.id === 'data-binding').document;
  const links = document.bindings.filter(b => b.source.path.at(-1) === 'on');
  assert.equal(links.length, 4);
  assert.equal(links.filter(b => b.direction === 'write').length, 2);
  assert.ok(links.every(b => b.source.instance === 'Default' && b.source.path.length === 1));
  const data = createHyaData(document);
  try {
    data.run(write => write.setBinding(links.find(b => b.direction === 'write').id, 1));
    data.advance(0);
    assert.equal(data.read('Default', ['on']), 1);
    assert.equal(data.read('Default', ['left','on']), false);
    assert.equal(data.read('Default', ['right','on']), false);
  } finally { data.dispose(); }
});


test('a listener copies its own item property into the enclosing model with separate read and write bindings', async () => {
  const bytes = scopedMachine(true, true);
  for (const target of ['candidate','0.3.0']) {
    const result = await convert(bytes, {artboard:'Pair', stateMachine:'Pair machine'}, 'MIT', '2.57.1', target);
    const files = decodeRiveHyaArchive(result.packageBytes, RIVE_CONVERSION_HARD_LIMITS);
    const {parts} = JSON.parse(new TextDecoder().decode(files.find(f => f.path === 'composition.json').bytes));
    const actions = parts.find(p => p.id === 'interaction')?.document.listeners.flatMap(l => l.actions) ?? [];
    const copies = actions.filter(action => action.value?.source === 'data-binding');
    if (target !== 'candidate') { assert.equal(copies.length,0); continue; }
    const {bindings} = parts.find(p => p.id === 'data-binding').document;
    const sources = [];
    assert.equal(copies.length,2);
    for (const copy of copies) {
      const to = bindings.find(b => b.id === copy.binding);
      const from = bindings.find(b => b.id === copy.value.binding);
      assert.equal(to.direction,'write');
      assert.deepEqual(to.source,{mode:'explicit',instance:'Default',path:['on']});
      assert.equal(from.direction,'read');
      assert.equal(from.source.path.at(-1),'category');
      sources.push(from.source.path[0]);
    }
    assert.deepEqual(sources.sort(),['left','right']);
  }
});

test('candidate capacity compiles positional templates independently of authored row count',async()=>{
  const bytes=liveList([0,1],true,false,true);
  const build=n=>convert(bytes,{artboard:'Stage',stateMachine:'Live'},'MIT','2.40.0','candidate','webgl2',false,n);
  for (const capacity of [0,3]) {
    const result=await build(capacity);
    const files=decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
    const {parts}=JSON.parse(new TextDecoder().decode(files.find(f=>f.path==='composition.json').bytes));
    const host=parts.find(p=>p.id==='core').document.nodes.find(n=>n.extensions?.listSlots);
    assert.equal(Boolean(host.extensions.positionalList),Boolean(capacity));
    assert.equal(host.extensions.listSlots.length,capacity || 2);
    const data=parts.find(p=>p.id==='data-binding').document;
    assert.equal(data.instances.find(i=>i.id==='Default').values.items.length,2);
  }
  for (const n of [-1,0.5,257]) assert.throws(()=>build(n),/listCapacity/);
  assert.throws(()=>convert(bytes,{},'MIT','2.40.0','0.3.0','webgl2',false,3),/candidate/);
});
