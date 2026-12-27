import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../dist/convert/index.js';
import { parseHyaComposition } from '@haiyue/animation-spec/hya-production';
import { convert } from '../scripts/conversion.mjs';
import { orderEntriesForRiveDrawStack, curveAt, resolveNestedLeafFitTransforms } from '../scripts/evaluate.mjs';
import { compileGraph, entryAnimations } from '../scripts/source-graph.mjs';
import { authoredControl, labels } from './fixtures/authored-control.mjs';
import { observeLayerChanges, observableLayers } from '../scripts/p1/layer-state-observation.mjs';

test('an entry targets the indexed animation even when another clip has the same name', () => {
  const row=(sourceName,fields={})=>({visit:{sourceName},fields});
  const clips=[{name:'LightBottom',duration:1},{name:'LightTop',duration:1},{name:'LightBottom',duration:2}];
  const rows=[row('Artboard'),row('StateMachine',{name:'Lights'}),row('StateMachineLayer'),
    row('EntryState'),row('StateTransition',{stateToId:1}),row('AnimationState',{animationId:2})];
  assert.deepEqual(entryAnimations(rows,clips,'Lights'),[clips[2]]);
});

test('an authored inert entry waits for Any State and cannot repeatedly re-enter its destination', () => {
  let index = 0;
  const r = (name, fields = {}) => ({visit:{sourceName:name, neutralObjectId:'r'+index++}, fields});
  const records = [r('Artboard'),r('StateMachine',{name:'Selector'}),r('StateMachineNumber',{name:'index'}),
    r('StateMachineLayer'),r('EntryState'),r('AnyState'),r('StateTransition',{stateToId:2}),
    r('TransitionNumberCondition',{inputId:0,value:1}),r('AnimationState',{animationId:0})];
  const graph = compileGraph(records,[{name:'First',duration:1,curves:[]}],new Map(),{stateMachine:'Selector'},{},true);
  assert.deepEqual(graph.warnings,[]);
  const layer = graph.state.stateMachines[0].layers[0];
  assert.deepEqual(layer.transitions.map(t => [t.from,t.to]),[['r4','r8'],['@entry','r4']]);
  assert.deepEqual(layer.transitions[0].conditionGroups,[[{kind:'input',input:'index',comparator:'equal',value:1}]]);
  const idle = graph.state.clips.find(c => c.id === layer.states.find(s=>s.id==='r4').motion.clip);
  assert.deepEqual([idle.duration,idle.tracks],[0,[]]);
});

test('multi-layer observation keeps entry until a named change and rejects an ambiguous trace', () => {
  const step = observeLayerChanges([['Near','Far'],['Left','Right']]);
  assert.deepEqual(step(['Near']),['Near','entry']);
  assert.deepEqual(step([]),['Near','entry']);
  assert.deepEqual(step(['Right','Far']),['Far','Right']);
  assert.equal(step(['unknown']),undefined);
  assert.equal(step([]),undefined);
  const obj = (name, fields={}) => ({source:{name,lineage:name==='AnimationState'?['LayerState']:[]},
    properties:Object.entries(fields).map(([key,v])=>({source:{name:key},stringValue:typeof v==='string'?v:undefined,numberValue:typeof v==='number'?v:undefined}))});
  const layer = i => [obj('StateMachineLayer'),obj('EntryState'),obj('AnimationState',{animationId:i})];
  const common = [obj('Artboard',{name:'board'}),obj('LinearAnimation',{name:'A'}),obj('LinearAnimation',{name:'B'}),obj('StateMachine',{name:'machine'})];
  assert.deepEqual(observableLayers([...common,...layer(0),...layer(1)],'board','machine'),[['A'],['B']]);
  assert.equal(observableLayers([...common,...layer(0),...layer(0)],'board','machine'),undefined);
});

test('a nested leaf can resolve an enclosing layout through Solo and Bone and honor alignment or fit layout',()=>{
  const entries=['LayoutComponent','Solo','Bone','NestedArtboardLeaf','Artboard']
    .map((sourceName,i)=>({sourceName,objectId:String(i),fields:{},instanceDepth:1}));
  const hierarchy={entries,parentNodeByObjectId:new Map(entries.slice(1).map((e,i)=>[e.objectId,String(i)]))};
  entries[0].fields={width:120,height:60};
  const leaf=entries[3].fields={fit:1,alignmentX:1};
  const child=entries[4].fields={width:20,height:20};
  resolveNestedLeafFitTransforms(hierarchy);
  assert.equal(child.scaleX,1);
  leaf.fitToLayoutParent=true;
  resolveNestedLeafFitTransforms(hierarchy);
  assert.deepEqual([child.x,child.y,child.scaleX,child.scaleY],[60,0,3,3]);
  leaf.fit=7;
  resolveNestedLeafFitTransforms(hierarchy);
  assert.deepEqual([child.width,child.height,child.x,child.y,child.scaleX,child.scaleY],[120,60,0,0,1,1]);
});

test('converted listeners, states and view-model bindings use the installed public composition contract', async () => {
  const n = labels('unrelated'),
    bytes = authoredControl(n);
  const result = await convert(bytes, {
    artboard: n.board,
    animation: n.animations[0],
    stateMachine: n.machine,
  });
  assert.deepEqual(result.report.diagnostics, []);
  const files = decodeRiveHyaArchive(result.packageBytes, RIVE_CONVERSION_HARD_LIMITS);
  const { document } = parseHyaComposition(files.find((f) => f.path === 'composition.json').bytes);
  const part = (id) => document.parts.find((p) => p.id === id);
  const state = part('state-machine').document;
  assert.equal(state.stateMachines[0].layers[0].states.length, 3);
  assert.equal(state.clips.length, 3);
  assert.deepEqual(
    part('interaction').document.listeners.map((l) => [l.event, l.actions[0].machine, l.actions[0].value]),
    [
      ['pointer-enter', n.machine, true],
      ['pointer-exit', n.machine, false],
    ],
  );
  assert.ok(part('interaction').dependencies.includes('state-machine'));
  assert.deepEqual(part('data-binding').document.bindings[0].targetPath, ['opacity']);
  assert.equal(
    part('core').document.tracks.some((t) => t.property === 'position'),
    false,
  );
  assert.doesNotMatch(JSON.stringify(document), /org\.haiyue\.rive-/);
});

test('nested instances draw in their own host slots even with identical source names', () => {
  const entries = [
    ['root', 'root', 'Artboard', 0],
    ['hostA', 'root', 'NestedArtboard', 1],
    ['between', 'root', 'Shape', 2],
    ['hostB', 'root', 'NestedArtboard', 3],
    ['a', 'a', 'Artboard', 0],
    ['ai', 'a', 'Shape', 1],
    ['b', 'b', 'Artboard', 0],
    ['bi', 'b', 'Shape', 1],
  ].map(([objectId, scopeKey, sourceName, componentIndex]) => ({
    objectId,
    scopeKey,
    sourceName,
    componentIndex,
    sourceObjectId: sourceName === 'Shape' ? 'ink' : objectId,
  }));
  const sorted = orderEntriesForRiveDrawStack(
    entries,
    new Map([['root', 0], ['a', 1], ['b', 2], ['ink', 3]]),
    new Map([
      ['a', 'hostA'],
      ['b', 'hostB'],
    ]),
  );
  assert.deepEqual(
    sorted.filter((e) => e.sourceName === 'Shape').map((e) => e.objectId),
    ['bi', 'between', 'ai'],
  );
  assert.deepEqual(sorted.map((e) => e.objectId), ['root', 'hostB', 'b', 'bi', 'between', 'hostA', 'a', 'ai']);
});

test('an unsupported scripted condition cannot turn a conditional transition into an unconditional jump', () => {
  let next = 0;
  const r = (name, fields = {}) => ({ visit: { sourceName: name, neutralObjectId: 'r' + next++ }, fields });
  const records = [
    r('Artboard'),
    r('StateMachine', { name: 'machine' }),
    r('StateMachineLayer'),
    r('EntryState'),
    r('StateTransition', { stateToId: 1 }),
    r('AnimationState', { animationId: 0 }),
    r('StateTransition', { stateToId: 2 }),
    r('ScriptedTransitionCondition'),
    r('AnimationState', { animationId: 0 }),
    r('AnimationState'),
  ];
  const graph = compileGraph(
    records,
    [{ name: 'clip', duration: 1, curves: [] }],
    new Map(),
    { stateMachine: 'machine' },
    {},
  );
  assert.equal(graph.state.stateMachines[0].layers[0].transitions.length, 1);
  assert.ok(graph.warnings.some((w) => w.objectId === records[6].visit.neutralObjectId));
  assert.ok(graph.warnings.some((w) => w.objectId === records[9].visit.neutralObjectId));
  assert.equal(graph.state.stateMachines[0].layers[0].states.length, 2);
});

test('a hold curve uses the new value on its exact key frame', () => {
  const curve = {
    keys: [
      { time: 0, value: 3, interpolationType: 0 },
      { time: 1, value: 12 },
    ],
  };
  assert.equal(curveAt(curve, 0.99, 0), 3);
  assert.equal(curveAt(curve, 1, 0), 12);
});

test('reported events resolve ids inside their own board and ignore absent ids without guessing names',()=>{
  const slot=(objectId,componentIndex,sourceName='Event')=>({sourceName,componentIndex,objectId,fields:{name:'same'}});
  const child=new Map([[0,slot('child',0,'Artboard')],[1,slot('nested',1)]]);
  const slots=new Map([[0,slot('root',0,'Artboard')],[1,slot('first',1)],[2,slot('second',2)],
    [3,{...slot('host',3,'NestedArtboard'),eventSlots:child}]]);
  let id=0;
  const row=(sourceName,fields={})=>({visit:{sourceName,neutralObjectId:'r'+id++},fields});
  const single=(targetId,eventId)=>[row('StateMachineListenerSingle',{targetId,listenerTypeValue:5,name:'same',eventId}),
    row('ListenerFireEvent',{eventId:2})];
  const records=[row('Artboard'),row('StateMachine',{name:'M'}),row('StateMachineLayer'),
    row('EntryState'),row('StateTransition',{stateToId:1}),row('AnimationState',{animationId:0}),
    ...single(0,undefined),...single(3,1),row('StateMachineListener',{targetId:0}),
    ...[undefined,1,2,1].map(eventId=>row('ListenerInputTypeEvent',{listenerTypeValue:5,eventId})),
    row('ListenerFireEvent',{eventId:2})];
  const graph=compileGraph(records,[{name:'A',duration:1,curves:[]}],slots,{stateMachine:'M'},{},true);
  assert.deepEqual(graph.warnings,[]);
  assert.deepEqual(graph.interaction.listeners.map(l=>l.target),['rive-event/nested','rive-event/first','rive-event/second']);
  assert(graph.interaction.listeners.every(l=>l.actions[0].payload.target==='rive-event/second'));
  const broken=compileGraph([...records,...single(0,500)],[{name:'A',duration:1,curves:[]}],slots,{stateMachine:'M'},{},true);
  assert(broken.warnings.some(w=>w.message.includes('Unmapped listener')));
});
