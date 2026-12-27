import test from 'node:test';
import assert from 'node:assert/strict';
import { readFrozenRiv } from '../dist/import/read-riv.js';
import { RIVE_IMPORT_HARD_LIMITS } from '../dist/import/index.js';
import { scalarBindings } from '../scripts/bound-properties.mjs';
import { compareNestedPaints, resolvePaintOwners, variantPaintOwners } from '../scripts/p1/paint-order.mjs';

test('selected and idle icon paints share an identity only inside their source placement',()=>{
  const root={id:'root',extensions:{collectionTemplates:[[{id:'stroke',components:[{}]}]]}};
  const slots=[{id:'one'},{id:'two'}];
  const hosts=slots.flatMap(s=>['on','off'].map(p=>({id:s.id+p,parent:s.id,
    extensions:{sourceIconInstance:s.id,collectionTemplate:0}})));
  const ids=variantPaintOwners({nodes:[root,...slots,...hosts]});
  assert.equal(ids['oneon::stroke'],ids['oneoff::stroke']);
  assert.notEqual(ids['oneon::stroke'],ids['twoon::stroke']);
});
import { passiveImageInput } from '../scripts/p1/image-order-witness.mjs';
import { nestedPaintWitness } from '../scripts/p1/nested-paint-witness.mjs';
import { makeTextPaintWitness } from '../scripts/p1/text-paint-witness.mjs';
import { compareCase } from '../scripts/p1/results.mjs';
import { paintProbe, textProbe } from './fixtures/paint-probe.mjs';
import { riveWriter } from './fixtures/authored-control.mjs';

test('unbound models expose only authored values, including a genuinely empty instance', () => {
  const row = (sourceName, fields) => ({visit:{sourceName}, fields});
  const rows = [row('ViewModel',{name:'Panel'}), row('ViewModelInstance',{name:'Settings'})];
  const doc = () => scalarBindings(rows,{unbound:true}).document;
  assert.deepEqual(doc().models,[{id:'Panel',defaultInstance:'Settings',properties:[]}]);
  assert.deepEqual(Object.keys(doc().instances[0].values),[]);
  rows.push(row('ViewModelPropertyNumber',{name:'brightness'}),row('ViewModelInstanceNumber',{propertyValue:0}));
  assert.deepEqual(doc().models[0].properties,[{id:'brightness',kind:'number',defaultValue:0}]);
  assert.equal(doc().instances[0].values.brightness,0);
});

test('paint markers preserve all geometry, text, clocks and source bytes', () => {
  const bytes = textProbe(true), original = Uint8Array.from(bytes);
  const tagged = makeTextPaintWitness(bytes);
  const withoutColor = input => readFrozenRiv(input,RIVE_IMPORT_HARD_LIMITS,{}).objects.map(o =>
    [o.source.name,o.properties.filter(p=>p.source.name!=='colorValue').map(p=>p.neutral)]);
  assert.deepEqual(bytes,original);
  assert.deepEqual(withoutColor(tagged.bytes),withoutColor(bytes));
  assert.deepEqual(Object.values(tagged.colors).map(c=>c.original).sort(),['#309080','#f0e8d4']);
});

test('nested markers preserve source properties and use board-qualified owners', () => {
  const bytes = Buffer.from(textProbe(true));
  const parse = input => readFrozenRiv(input, RIVE_IMPORT_HARD_LIMITS, {}).objects;
  const name = parse(bytes).find(o => o.source.name === 'Artboard').properties.find(p => p.source.name === 'name').stringValue;
  const witness = nestedPaintWitness(bytes, name);
  const unchanged = input => parse(input).map(o => [o.neutralObjectId,
    o.properties.filter(p => p.source.name !== 'colorValue').map(p => p.neutral)]);
  assert.deepEqual(unchanged(witness.bytes), unchanged(bytes));
  assert.equal(Object.keys(witness.colors).length, 2);
  assert.ok(Object.values(witness.colors).every(c => c.owner === c.template));
});

test('blend markers preserve geometry, colors and clocks and identify each authored paint', () => {
  const {record, bytes} = riveWriter();
  record('Backboard');
  record('Artboard', {name:'Repeated fills'});
  record('Shape', {parentId:0});
  for (let i = 0; i < 17; i++) {
    record('Fill', {parentId:1, ...(i % 2 && {blendModeValue:17})});
    record('SolidColor', {parentId:2 + 2 * i, colorValue:0xff417137});
  }
  const original = Buffer.from(bytes);
  const witness = nestedPaintWitness(original, 'Repeated fills', true);
  assert.equal(witness.blendFiles.length, 2);
  const parse = input => readFrozenRiv(input, RIVE_IMPORT_HARD_LIMITS, {}).objects;
  const unchanged = input => parse(input).map(o => [o.neutralObjectId,
    o.properties.filter(p => p.source.name !== 'blendModeValue').map(p => p.neutral)]);
  assert.equal(witness.blendOwners.length, 17);
  witness.blendFiles.forEach((tagged, digit) => {
    assert.deepEqual(unchanged(tagged), unchanged(original));
    const records = new Map(parse(tagged).map(o => [o.neutralObjectId, o]));
    witness.blendOwners.forEach(({sourcePaint}, i) => {
      const mode = records.get(sourcePaint).properties.find(p => p.source.name === 'blendModeValue');
      assert.equal(mode.numberValue, 14 + Math.floor(i / 15 ** digit) % 15);
    });
  });
});

test('nested paint coverage retains ambiguous paints and detects an inverted pair among shared instances', () => {
  const paint = color => ({op:'fill',color,transform:[1,0,0,1,0,0],opacity:1});
  const colors = {a:{original:'pink',owner:'one::x',template:'x'},b:{original:'pink',owner:'two::y',template:'y'},
    c:{original:'pink',template:'z'}};
  const run = (samples, nodes) => compareNestedPaints(samples.map(()=>paint('pink')),samples.map(paint),
    colors,nodes.map(node=>({node})));
  assert.equal(run(['a','a','b'],['one::x','two::y']).status,'complete');
  assert.equal(run(['a','b'],['two::y','one::x']).status,'different');
  const partial = run(['a','c','b'],['two::y','many::z','one::x']);
  assert.equal(partial.status,'partial');
  assert.equal(partial.relative.status,'different');
  assert.equal(partial.templateRelative.status,'different');
  assert.equal(partial.instancePaints,2);
  assert.equal(partial.templatePaints,3);
  assert.equal(run(['a','c','a'],['one::x','many::z','one::x']).relative.status,'insufficient');
  assert.equal(run(['a','c','b'],['one::x','many::z','two::y']).relative.status,'matched');
  assert.equal(compareNestedPaints([paint('a')],[paint('a')],{a:{original:'a',owner:'x',template:'x'}},[]).instancePaints,0);
  assert.equal(compareNestedPaints([paint('pink')],[{...paint('a'),opacity:0.5}],colors,[]).status,'unobserved');
});

test('a shared or dynamically mountable child reports its template without guessing an instance', () => {
  function fixture(copies, dynamic, selected='Root') {
    const {record,bytes} = riveWriter();
    record('Backboard');
    record('Artboard',{name:'Root'});
    for (let i=0; i<copies; i++) record('NestedArtboard',{parentId:0,artboardId:1});
    if (dynamic) record('ScriptInputArtboard',{artboardId:1});
    record('Artboard',{name:'Child'});
    record('Shape',{parentId:0});
    record('Fill',{parentId:1});
    record('SolidColor',{parentId:2});
    return Object.values(nestedPaintWitness(Uint8Array.from(bytes),selected).colors)[0];
  }
  const isolated = fixture(2,true,'Child');
  assert.equal(isolated.owner,isolated.template);
  assert.match(fixture(1,false).owner,/::/);
  for (const paint of [fixture(2,false),fixture(1,true)]) {
    assert.ok(paint.template);
    assert.equal(paint.owner,undefined);
  }
});

test('a passive nested image inventory excludes authored listeners and unknown object types', () => {
  const check = names => passiveImageInput(names.map(name=>({source:{name}})));
  const passive = ['Backboard','ImageAsset','FileAssetContents','Artboard','NestedArtboard','Image'];
  assert.equal(check(passive),true);
  for (const extra of ['StateMachineListener','Script','Unknown']) assert.equal(check([...passive,extra]),false);
  assert.equal(check(['Artboard','Image']),false);
});

test('repeated list paints retain the live reference identity and compare SDK order independently', () => {
  const matrix = y => [1,0,0,1,0,y];
  const geometry = [0,10].map((y,i)=>({node:'row'+i+'::shape',matrix:matrix(y)}));
  const paints = [0,10].map((y,i)=>({op:'fill',livePaint:40+i,opacity:1,color:'#aa4488',blend:'source-over',
    transform:matrix(y).map(n=>n*2)}));
  const captures = [paints.map(p=>({...p,blend:'screen'}))];
  const proof = {owners:[{template:'shape',sourcePaint:'fill'}],geometry,captures,dpr:2,bindings:new Map()};
  const observe = (order,options=proof) => compareNestedPaints(paints,paints,{},order,options);
  assert.equal(observe(geometry).status,'complete');
  assert.equal(observe([...geometry].reverse()).status,'different');
  assert.deepEqual(observe(geometry).livePaints,{'40':'row0::shape','41':'row1::shape'});
  const extra={...geometry[0],node:'highlight::shape'};
  const splitGeometry={...proof,geometry:[...geometry,extra],bindings:new Map()};
  assert.equal(observe(geometry,splitGeometry).status,'partial');
  const partitioned={...splitGeometry,paintPartitions:{'highlight::shape':{only:['rim']}}};
  assert.equal(observe(geometry,partitioned).status,'complete');
  assert.equal(observe([...geometry].reverse(),partitioned).status,'different');
  assert.equal(observe(geometry,{...splitGeometry,paintPartitions:{'highlight::shape':{only:['fill']}}}).status,'partial');
  const swappedGeometry = geometry.map((d,i)=>({...d,matrix:geometry[1-i].matrix}));
  assert.equal(observe(geometry,{...proof,geometry:swappedGeometry}).reason,'live-paint-owner-changed');
  const overlap = geometry.map(d=>({...d,matrix:matrix(0)}));
  assert.equal(observe(geometry,{...proof,geometry:overlap}).instancePaints,0);
  const changed = [captures[0].map(p=>({...p,livePaint:p.livePaint+1}))];
  assert.equal(observe(geometry,{...proof,captures:changed}).instancePaints,0);
  const names = ['small','large'];
  const hosts = geometry.map((_,i)=>({id:'row'+i,extensions:{
    collectionVariants:names.map((node,value)=>({node,value}))}}));
  const branches = hosts.flatMap(h=>names.map(node=>({id:h.id+'::'+node,parent:h.id,extensions:{collectionTemplate:0}})));
  const variantOwners = variantPaintOwners({nodes:[{extensions:{collectionTemplates:[[{id:'shape',components:[{}]}]]}},...hosts,...branches]});
  const pose = name => geometry.map(g=>({...g,node:g.node.replace('::shape','::'+name+'::shape')}));
  const variants = {...proof,variantOwners,bindings:new Map()};
  const small = pose('small'), large = pose('large');
  assert.equal(observe(small,{...variants,geometry:small}).status,'complete');
  assert.equal(observe(large,{...variants,geometry:large}).status,'complete');
  assert.equal(observe([...large].reverse(),{...variants,geometry:large}).status,'different');
  assert.equal(observe([...large,small[0]],{...variants,geometry:large}).reason,'simultaneous-paint-variants');
  assert.equal(observe(large,{...variants,geometry:large.map((g,i)=>({...g,matrix:large[1-i].matrix}))}).reason,'live-paint-owner-changed');
  const secondHandle = {...paints[0],livePaint:99};
  const coincident = [paints[0],secondHandle];
  const duplicate = compareNestedPaints(coincident,coincident,{},[geometry[0]],{
    ...proof, geometry:[geometry[0]], bindings:new Map(),
    captures:[coincident.map(p=>({...p,blend:'screen'}))],
  });
  assert.equal(duplicate.reason,'ambiguous-live-instance');
});

test('a baked artboard-space stroke needs one geometrically matching instance',()=>{
  const paint={op:'stroke',livePaint:2,opacity:1,color:'#aa4488',blend:'source-over',
    transform:[1,0,0,1,100,0],pathBox:[10,5,18,9]};
  const row={node:'row::cross',matrix:[2,0,0,2,110,5]};
  const second={node:'other::cross',matrix:row.matrix};
  const part={only:['rim'],fixedPathBox:[0,0,4,2]};
  const observe=(geometry,box=paint.pathBox)=>{
    const ref={...paint,pathBox:box};
    return compareNestedPaints([ref],[ref],{},geometry,{dpr:1,geometry,bindings:new Map(),
      owners:[{template:'cross',sourcePaint:'rim'}],captures:[[{...ref,blend:'screen'}]],
      paintPartitions:{[row.node]:part,[second.node]:part}});
  };
  assert.equal(observe([row]).status,'complete');
  assert.equal(observe([row],[10,5,17,9]).status,'partial');
  assert.equal(observe([row,second]).status,'partial');
});

test('gradient attribution requires the same stops, order, geometry and alpha in both replays', () => {
  const fixture = nestedPaintWitness(Buffer.from(paintProbe()),'Paint probe');
  const stops = Object.entries(fixture.colors).filter(([,source]) => source.gradient);
  assert.equal(stops.length,2);
  assert.equal(stops[0][1].gradient,stops[1][1].gradient);
  const paint = colors => ({op:'fill',gradient:{kind:'createLinearGradient',coordinates:[0,0,10,0],
    stops:colors.map((color,offset)=>({offset,color}))},transform:[1,0,0,1,0,0],opacity:1});
  const original = paint(stops.map(([,s])=>s.original));
  const tagged = paint(stops.map(([marker])=>marker));
  const check = probe => compareNestedPaints([original],[probe],fixture.colors,[{node:stops[0][1].owner}]).status;
  assert.equal(check(tagged),'complete');
  const changed = structuredClone(tagged);
  changed.gradient.stops.reverse();
  assert.equal(check(changed),'unobserved');
  changed.gradient.stops.reverse();
  changed.gradient.coordinates[2]++;
  assert.equal(check(changed),'unobserved');
});

test('official actual paint order distinguishes owners sharing a color and preserves a returning owner', () => {
  const paint = color => ({op:'fill',color,transform:[1,0,0,1,0,0]});
  const colors = {a:{original:'pink',owner:'first'},b:{original:'pink',owner:'second'}};
  const original = Array.from({length:4},()=>paint('pink'));
  const tagged = ['b','a','a','b'].map(paint);
  assert.deepEqual(resolvePaintOwners(original,tagged,colors),['second','first','second']);
  assert.throws(()=>resolvePaintOwners(original,tagged.slice(1),colors),/Incomplete/);
  assert.throws(()=>resolvePaintOwners(original,[paint('x'),...tagged.slice(1)],colors),/index 0/);
  assert.throws(()=>resolvePaintOwners(original,[{...tagged[0],op:'stroke'},...tagged.slice(1)],colors),/index 0/);
});

test('translucent paint identification preserves alpha as well as RGB and transform', () => {
  const paint = color => ({op:'fill',color,transform:[1,0,0,1,0,0]});
  const colors = {'#000001':{original:'#ee0033',owner:'shape'}};
  const reference = [paint('rgba(238, 0, 51, 0.5)')];
  assert.deepEqual(resolvePaintOwners(reference,[paint('rgba(0, 0, 1, 0.5)')],colors),['shape']);
  assert.throws(() => resolvePaintOwners(reference,[paint('#000001')],colors),/index 0/);
  const transparent = (color, blend) => ({...paint(color), blend, opacity:1});
  const owners = (a,b) => resolvePaintOwners([transparent('rgba(238, 0, 51, 0)',a)],
    [transparent('rgba(0, 0, 1, 0)',b)],colors);
  assert.deepEqual(owners('source-over','source-over'),[]);
  assert.deepEqual(owners('copy','copy'),['shape']);
  assert.throws(() => owners('source-over','copy'), /index 0/);
});

test('absent input and model targets are distinct from dispatched, successful and unobserved actions', () => {
  const name = 'pointerKeyboardGamepadFocus', kinds = [name,'dataValues'];
  const pointer = {kind:'pointer-down',pointerId:1,point:[10,10],outcome:'no-receiver'};
  const step = {id:'0',input:[pointer],actions:[{id:'set',kind:'data-mutation',payload:{path:'missing'}}]};
  const captured = () => ({pointers:[{...pointer}],actions:[{id:'set',outcome:'missing-target'}],model:{}});
  const a = captured(), b = captured();
  const compare = () => compareCase({observations:{
    official:[{observations:[a]}],sdk:[{observations:[b]}]}},{steps:[step],replays:1},kinds);
  assert.deepEqual(compare()[name].actionOutcomes,{'no-receiver':1});
  assert.deepEqual(compare().dataValues.unexercisedActions,['set']);
  b.pointers[0].outcome = 'dispatched';
  b.actions[0] = {id:'set',outcome:'written',value:1};
  assert.equal(compare()[name].status,'different');
  assert.equal(compare().dataValues.status,'different');
  b.actions = [...a.actions,...a.actions];
  assert.equal(compare().dataValues.status,'different');
  b.pointers = []; b.actions = [];
  assert.equal(compare()[name].status,'unobserved');
  assert.equal(compare().dataValues.status,'unobserved');
});
