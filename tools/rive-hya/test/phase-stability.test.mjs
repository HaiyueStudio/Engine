import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sourceDigest} from '../scripts/capability-scan.mjs';
import {isFileAsset,modelCallbacks} from '../scripts/live-conditions.mjs';
import {compileGraph} from '../scripts/source-graph.mjs';
import {compileTextComponents} from '../scripts/evaluate.mjs';
import {numericExpression} from '../scripts/computed-numbers.mjs';
import {numberChain} from '../scripts/nested-bindings.mjs';

function factory() {
  let index=0;
  return (sourceName,fields={})=>({visit:{sourceName,neutralObjectId:'r'+index,sourceObjectIndex:index},index:index++,fields});
}

test('whole-corpus playback and interactive probes use the same candidate, with incomplete behavior reported separately',()=>{
  const evidence=name=>JSON.parse(readFileSync(new URL('./evidence/phase-'+name+'.json',import.meta.url)));
  const report=evidence('coverage'), routes=evidence('routes'), edges=evidence('edges');
  assert.equal(report.sourceDigest,sourceDigest());
  assert.equal(report.commit,routes.commit);
  assert.equal(report.player,routes.preview);
  assert.equal(report.player,edges.player);
  assert.equal(report.sourceDigest,edges.sourceDigest);
  const replay=evidence('replay');
  assert.equal(replay.sourceDigest,report.sourceDigest);
  assert.equal(replay.player,report.player);
  assert.equal(replay.cases.length,8);
  assert.equal(replay.cases.reduce((sum,c)=>sum+c.passed,0),274);
  assert(replay.cases.every(c=>c.passed===c.expected && c.resourcesClean && c.maxDelta<=2));
  assert.equal(report.files,644);
  assert.equal(report.passed,report.compositions);
  assert(report.passed>=614);
  assert.equal(report.files,report.compositions+Object.values(report.errors).reduce((n,v)=>n+v,0));
  assert.equal(new Set(report.remaining.map(r=>r.file)).size,report.remaining.length);
  for (const [key,field,previous] of [['missingBinding','bindings',417],['incompleteMachine','nested',59]]) {
    const affected=report.remaining.filter(r=>r[field]>0);
    const diagnostics=affected.reduce((n,r)=>n+r[field],0);
    assert(diagnostics<previous);
    assert.deepEqual(report.totals[key],{files:affected.length,diagnostics});
  }
  for(const id of ['Rotation','LastRow','ExitPulse']) {
    assert(routes.frames[id].length>1);
    assert(!report.remaining.some(r=>r.file.endsWith('/'+routes.sources[id].file+'.riv')));
  }
  assert.deepEqual(routes.frames.Rotation.map(f=>f.rotation).filter((v,i,a)=>v!==a[i-1]),[0,36,72]);
  assert.deepEqual(routes.frames.LastRow.map(f=>f.indices),[[1,2,3],[3,1,2],[1,2,3]]);
  assert.deepEqual(routes.frames.Globals[0].colors,routes.frames.Globals[2].colors);
  assert.notDeepEqual(routes.frames.Globals[0].colors,routes.frames.Globals[1].colors);
  assert.deepEqual(routes.frames.ExitPulse.at(-1).labels,['child-text','changed-from-child']);
  const frames=Object.values(edges.comparisons).flatMap(c=>c.frames);
  assert(frames.length>=30 && frames.every(f=>f.failedPixels===0 && f.max<=2));
});

test('Solo playback retains the last valid index and suppresses writes from collapsed boards',()=>{
  const {comparisons,solo}=JSON.parse(readFileSync(new URL('./evidence/phase-edges.json',import.meta.url)));
  assert.equal(comparisons.solo_nested_layout_switch.frames.length,3);
  assert.deepEqual(solo.solo_index_test.choices,[0,1,2,2,0,0,0,1,2,0]);
  assert.deepEqual(solo.layout_solos.choices,[8,10,1,8]);
  assert.deepEqual(solo.data_bind_solo.choices,[0,1,2,2,1,1,0]);
  assert.deepEqual(solo.collapsable_data_binding.choices,[0,1,0]);
  const {frames}=solo.collapsed_nested_databind;
  assert.deepEqual(frames.map(f=>f.values.echo),[777,777,25,25,41,41,41,41,41]);
  assert.equal(frames.at(-1).values.feed,63);
});

test('Any State keeps the explicit entry and can switch in both directions without re-entering its destination',()=>{
  const r=factory();
  const records=[r('Artboard'),r('StateMachine',{name:'Menu'}),r('StateMachineNumber',{name:'page'}),
    r('StateMachineLayer'),r('EntryState'),r('StateTransition',{stateToId:2}),r('AnyState'),
    r('StateTransition',{stateToId:2}),r('TransitionNumberCondition',{inputId:0,value:0}),
    r('StateTransition',{stateToId:3}),r('TransitionNumberCondition',{inputId:0,value:1}),
    r('AnimationState',{animationId:0}),r('AnimationState',{animationId:1})];
  const clips=['One','Two'].map(name=>({name,duration:1,curves:[]}));
  const graph=compileGraph(records,clips,new Map(),{stateMachine:'Menu'},{},true);
  assert.deepEqual(graph.warnings,[]);
  const edges=graph.state.stateMachines[0].layers[0].transitions;
  assert.deepEqual(edges.map(e=>[e.from,e.to,e.conditionGroups[0]?.[0].value]),
    [['@entry','r11',undefined],['r12','r11',0],['r11','r12',1]]);
});

test('expanded Any State transitions keep their own model actions and completion timing',()=>{
  const r=factory(), trigger=r('StateMachineFireTrigger',{viewModelPathIds:[0,1],occursValue:1});
  const rows=[r('Artboard'),r('StateMachine',{name:'Panel'}),r('StateMachineBool',{name:'open'}),
    r('StateMachineLayer'),r('EntryState'),r('StateTransition',{stateToId:2}),r('AnyState'),
    r('StateTransition',{stateToId:3}),trigger,r('TransitionBoolCondition',{inputId:0}),
    r('AnimationState',{animationId:0}),r('AnimationState',{animationId:1}),r('AnimationState',{animationId:2})];
  const callbacks=new Map([[trigger,{kind:'model-write',pulse:true,property:'done',modelPath:[],type:'boolean',id:'pulse'}]]);
  const graph=compileGraph(rows,['A','B','C'].map(name=>({name,duration:1,curves:[]})),new Map(),
    {stateMachine:'Panel'},{},true,callbacks);
  assert.deepEqual(graph.warnings,[]);
  const edges=graph.state.stateMachines[0].layers[0].transitions.filter(t=>t.from!=='@entry');
  assert.equal(edges.length,2);
  assert.deepEqual(graph.modelActions.map(a=>[a.owner,a.when]),edges.map(t=>[t.id,'complete']));
});

test('global text paint keeps its own asset, colour and weight even when local component indices overlap',()=>{
  assert.equal(isFileAsset('ManifestAsset'),false);
  assert.equal(isFileAsset('FontAsset'),true);
  const entry=(sourceName,componentIndex,fields={},styleChildren)=>({scopeKey:'root',objectId:String(componentIndex),
    componentIndex,sourceName,fields,styleChildren});
  const globalPaint=entry('TextStylePaint',1,{fontAssetId:0,fontSize:20},[
    entry('Fill',2,{},[entry('SolidColor',3,{colorValue:[0,1,0,1]})]),
    entry('TextStyleAxis',4,{tag:0x77676874,axisValue:650})]);
  const entries=[entry('Text',1,{width:100,height:50}),
    entry('TextValueRun',2,{parentId:1,styleId:3,text:'Sample'}),
    {...entry('TextStyle',3,{parentId:1}),globalPaint}];
  const [text]=compileTextComponents({entries},new Map([[0,{resourceId:'font-0'}]])).get('1');
  assert.deepEqual([text.fontResource,text.fontWeight,text.fontSize,text.color],['font-0',650,20,[0,1,0,1]]);
});

test('system numeric operations use the serialized parameter in both binding directions',()=>{
  for(const [name,value] of [['DataConverterSystemNormalizer',0.01],['DataConverterSystemDegsToRads',Math.PI/180]]) {
    const records=[factory()(name,{operationType:2,operationValue:value})];
    const expr=numericExpression(records,records,[],0);
    const chain=numberChain(records,records,0);
    assert.deepEqual(expr.args.tokens,['input',value,'*']);
    assert.deepEqual(chain.forward,expr.args.tokens);
    assert.deepEqual(chain.inverse,['input',value,'/']);
    assert(Math.abs(chain.restore(100*value)-100)<0.001);
  }
});

test('distinct converted reads of one nested property keep separate state inputs and reject unresolved operands',()=>{
  const r=factory();
  const condition=index=>[r('TransitionViewModelCondition'),r('BindablePropertyNumber'),
    r('DataBindContext',{propertyKey:636,converterId:index}),r('TransitionPropertyViewModelComparator'),
    r('TransitionValueNumberComparator',{value:3})];
  const a=condition(0),b=condition(1),c=condition(2);
  const rows=[r('Artboard'),r('StateMachine',{name:'Counter'}),r('StateMachineLayer'),r('EntryState'),
    r('StateTransition',{stateToId:1}),r('AnimationState',{animationId:0}),
    r('StateTransition',{stateToId:2}),...a,r('AnimationState',{animationId:1}),
    r('StateTransition',{stateToId:1}),...b];
  const source={entries:[],document:{models:[{properties:[]}]}};
  const resolve=()=>({kind:'number',property:'speed',modelPath:['row',0]});
  const callbacks=modelCallbacks([...rows,...c],source,new Map(),false,resolve,[],true,[],
    i=>i<2?{operations:[{op:'multiply',value:i+1}],related:['operand'+i]}:undefined);
  assert(!callbacks.has(c[0]));
  assert.deepEqual(callbacks.get(a[0]).related,['operand0']);
  const graph=compileGraph(rows,['A','B'].map(name=>({name,duration:1,curves:[]})),new Map(),
    {stateMachine:'Counter'},{},true,callbacks);
  assert.deepEqual(graph.warnings,[]);
  assert.deepEqual(graph.modelLinks.map(l=>[l.modelPath,l.operations[0].value,l.write]),
    [[['row',0],1,false],[['row',0],2,false]]);
  assert.notEqual(graph.modelLinks[0].input,graph.modelLinks[1].input);
});

test('list length can drive a blend without changing the underlying list into a writable number',()=>{
  const r=factory();
  const rows=[r('BindablePropertyNumber'),r('DataBindContext',{propertyKey:636,converterId:0}),r('BlendState1DViewModel')];
  const resolve=()=>({kind:'list',property:'items',modelPath:[]});
  const source={entries:[],document:{models:[{properties:[]}]}};
  const callback=()=>modelCallbacks(rows,source,new Map(),false,resolve,[],true,['DataConverterListToLength']).get(rows[2]);
  assert.deepEqual(callback().operations,[{op:'list-length'}]);
  rows[1].fields.flags=1;
  assert.equal(callback(),undefined);
});

test('a computed row index stays tied to its list and is evaluated before the numeric operation',()=>{
  const r=factory();
  const op={op:'custom',protocol:'org.haiyue.list-index',port:'item',arguments:{item:'row2'}};
  const rows=[r('TransitionViewModelCondition'),r('BindablePropertyNumber'),
    r('DataBindContext',{propertyKey:636,converterId:0,sourcePathIds:'index'}),
    r('TransitionPropertyViewModelComparator'),r('BindablePropertyNumber'),
    r('DataBindContext',{propertyKey:636,converterId:1,sourcePathIds:'length'}),
    r('TransitionPropertyViewModelComparator')];
  const resolve=path=>({property:'rows',modelPath:[],declaration:{kind:'list'},
    ...(path==='index'?{kind:'number',indexOperation:op,readOnly:true}:{kind:'list'})});
  const plus={op:'custom',protocol:'org.haiyue.formula-f32',port:'evaluate',arguments:{tokens:['input',1,'+'],refs:[]}};
  const predicate=()=>modelCallbacks(rows,{entries:[],document:{models:[{properties:[]}]}},new Map(),
    false,resolve,[],true,['DataConverterOperationValue','DataConverterListToLength'],()=>({operations:[plus]})).get(rows[0]);
  assert.deepEqual(predicate().left.operations,[op,plus]);
  assert.deepEqual(predicate().right.operations,[{op:'list-length'}]);
  rows[2].fields.flags=1;
  assert.equal(predicate(),undefined);
});

test('listener copies read the converted operand once and never apply the offset twice',()=>{
  const r=factory(), rows=[r('BindablePropertyNumber'),r('DataBindContext',{propertyKey:636,flags:1}),
    r('DataBindContext',{propertyKey:636,converterId:0}),r('ListenerViewModelChange')];
  const source={entries:[],document:{models:[{properties:[]}]}};
  const resolve=()=>({kind:'number',property:'rotation',modelPath:[]});
  const copy=reader=>modelCallbacks(rows,source,new Map(),false,resolve,[],true,[{add:36}],reader).get(rows[3]);
  const operations=[{op:'custom',protocol:'org.haiyue.formula-f32',port:'evaluate',arguments:{tokens:['input',36,'+'],refs:[]}}];
  const action=copy(()=>({operations}));
  assert.equal(action.add,0);
  assert.deepEqual(action.from.operations,operations);
  assert.equal(action.to.operations,undefined);
  assert.equal(copy(()=>undefined),undefined);
});
