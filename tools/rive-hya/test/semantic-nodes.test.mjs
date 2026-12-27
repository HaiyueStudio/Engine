import assert from 'node:assert/strict';
import test from 'node:test';
import {riveWriter} from './fixtures/authored-control.mjs';
import {convert} from '../scripts/conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../dist/convert/index.js';
import {lowerSemanticNodes} from '../scripts/semantic-nodes.mjs';
import {editableField} from './fixtures/editable-field.mjs';

test('authored text field semantics reuse the admitted editable layout target',async()=>{
  const result=await convert(editableField(false,false,undefined,true),{artboard:'Editor',stateMachine:'Input'},'MIT','2.57.1','candidate');
  const files=decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const doc=JSON.parse(Buffer.from(files.find(f=>f.path==='composition.json').bytes));
  const layout=doc.parts.find(p=>p.id==='responsive-layout').document;
  const node=doc.parts.find(p=>p.id==='semantics').document.nodes[0];
  assert.equal(node.role,'textbox'); assert.equal(node.target,layout.textBlocks[0].id);
});

test('text field semantics require an admitted editor and never expose obscured values',()=>{
  const hierarchy={entries:[
    {sourceName:'TextInput',objectId:'field',fields:{obscured:true}},
    {sourceName:'SemanticData',objectId:'description',sourceObjectId:'source',fields:{role:6,label:'Password',value:'secret',stateFlags:4096}}
  ],parentNodeByObjectId:new Map([['description','field']])};
  const artifacts=[],warnings=[];
  lowerSemanticNodes(hierarchy,artifacts,new Map(),[],warnings,undefined,new Set(['field']));
  const [node]=artifacts[0].document.nodes;
  assert.equal(node.role,'textbox');
  assert.equal(node.value,undefined);
  assert.equal(node.state.obscured.value,true);
  const rejected=[];
  lowerSemanticNodes(hierarchy,[],new Map(),[],rejected);
  assert.equal(rejected.length,1);
});

test('an authored description stays attached to the nested visual owner in the packaged composition',async()=>{
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Info',width:80,height:40,styleId:1});
  record('LayoutComponentStyle',{parentId:0});
  record('Node',{parentId:0,name:'Group'});
  record('SemanticData',{parentId:2,role:9,label:'Card'});
  record('Node',{parentId:2,name:'Caption'});
  record('SemanticData',{parentId:4,role:7,label:'Inventory',hint:'Opens the item list'});
  const result=await convert(Uint8Array.from(bytes),{artboard:'Info'},'MIT','2.57.1','candidate');
  assert.deepEqual(result.report.diagnostics,[]);
  const files=decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const doc=JSON.parse(Buffer.from(files.find(f=>f.path==='composition.json').bytes));
  const [group,caption]=doc.parts.find(p=>p.id==='semantics').document.nodes;
  assert.equal(group.label.value,'Card');
  assert.equal(caption.parent,group.id);
  assert.equal(caption.hint.value,'Opens the item list');
  assert.deepEqual([group,caption].map(n=>doc.targets.find(t=>t.id===n.target).kind),['animation-node','animation-node']);
});

test('semantic headings and declared states survive the packaged HYA parser',async()=>{
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'States',width:80,height:40,styleId:1});
  record('LayoutComponentStyle',{parentId:0});
  record('Node',{parentId:0});
  record('SemanticData',{parentId:2,role:7,label:'Details',headingLevel:3});
  record('Node',{parentId:0});
  record('SemanticData',{parentId:4,role:14,label:'Inventory',traitFlags:36,stateFlags:2059});
  const result=await convert(Uint8Array.from(bytes),{artboard:'States'},'MIT','2.57.1','candidate');
  assert.deepEqual(result.report.diagnostics,[]);
  const files=decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const doc=JSON.parse(Buffer.from(files.find(f=>f.path==='composition.json').bytes));
  const [heading,dialog]=doc.parts.find(p=>p.id==='semantics').document.nodes;
  assert.deepEqual([heading.role,heading.headingLevel],['heading',3]);
  assert.equal(dialog.role,'dialog');
  assert.deepEqual(dialog.capabilities,{checkable:true,enablable:true});
  assert.deepEqual(Object.fromEntries(Object.entries(dialog.state).map(([k,v])=>[k,v.value])),
    {checked:false,mixed:true,disabled:false,modal:true});
});

test('a click and accessible step share the action with distinct source filters',async()=>{
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('Artboard',{name:'Stepper',width:80,height:40,styleId:5,defaultStateMachineId:0});
  record('Shape',{name:'Button',parentId:0});
  record('Rectangle',{parentId:1,width:50,height:30});
  record('SemanticData',{parentId:1,role:5,label:'Amount'});
  record('Event',{parentId:0,name:'stepped'});
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Idle',fps:60,duration:60});
  record('StateMachine',{name:'Controls'});record('StateMachineLayer');
  record('EntryState');record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});
  record('AnyState');record('ExitState');
  record('StateMachineListener',{targetId:1});
  record('ListenerInputType',{listenerTypeValue:6});
  record('ListenerInputTypeSemantic',{listenerTypeValue:16});
  record('SemanticInput',{actionType:1});
  record('SemanticInput',{actionType:1});
  record('ListenerFireEvent',{eventId:4});
  const r=await convert(Uint8Array.from(bytes),{artboard:'Stepper',stateMachine:'Controls'},'MIT','2.57.1','candidate');
  const files=decodeRiveHyaArchive(r.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const doc=JSON.parse(Buffer.from(files.find(f=>f.path==='composition.json').bytes));
  const listeners=doc.parts.find(p=>p.id==='interaction').document.listeners;
  assert.deepEqual(listeners.map(l=>[l.event,l.semanticAction]),[['click',undefined],['semantic-action','increase']]);
  assert.deepEqual(listeners.map(l=>l.actions.map(a=>a.name)),[['stepped'],['stepped']]);
  const [node]=doc.parts.find(p=>p.id==='semantics').document.nodes;
  assert.deepEqual(node.actions,['increase']);
  const alias=doc.targets.find(t=>t.id===node.target);
  assert.deepEqual([alias.kind,...alias.address],['interaction-target',listeners[1].target]);
});
