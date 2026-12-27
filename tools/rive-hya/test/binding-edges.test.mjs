import test from 'node:test';
import assert from 'node:assert/strict';
import {modelCallbacks} from '../scripts/live-conditions.mjs';
import {lowerBoundCore} from '../scripts/bound-properties.mjs';
import {materializeBoundRuns} from '../scripts/evaluate.mjs';

const row=(name,id,fields={})=>({visit:{sourceName:name,neutralObjectId:id},fields});
const source={document:{models:[{properties:[]}]},entries:[],writes:[]};
const operand=property=>({property,kind:'boolean',modelPath:[],declaration:{kind:'boolean'}});

test('repeated boolean reads are folded once, mismatched aliases and duplicate writers stay unresolved',()=>{
  const action=row('ListenerViewModelChange','change');
  const read=(id,property)=>row('DataBindContext',id,{propertyKey:634,sourcePathIds:property,converterId:0});
  const write=row('DataBindContext','dest',{propertyKey:634,sourcePathIds:'b',flags:1});
  const compile=last=>modelCallbacks([row('BindablePropertyBoolean','owner'),read('read','a'),write,last,action],
    source,new Map(),false,operand,[],true,['DataConverterBooleanNegate']).get(action);
  const copy=compile(read('mirror','a'));
  assert.equal(copy.from.property,'a');
  assert.equal(copy.from.negate,true);
  assert.equal(copy.to.property,'b');
  assert.deepEqual(copy.from.related,['mirror']);
  assert.equal(compile(read('other','b')),undefined);
  assert.equal(compile(write),undefined);
});

test('typed comparisons preserve literal values, exact ordered operands, and reject cross-type comparisons',()=>{
  const compile=(type,kind,key,op,value)=>{
    const condition=row('TransitionViewModelCondition','when',{opValue:op});
    const inputs=[condition,row('BindableProperty'+type,'source'),row('DataBindContext','id',{propertyKey:key,sourcePathIds:'x'}),
      row('TransitionPropertyViewModelComparator','left'),row('TransitionValue'+type+'Comparator','right',{value})];
    return modelCallbacks(inputs,source,new Map(),false,property=>({property,kind,modelPath:[]}),[],true).get(condition);
  };
  assert.equal(compile('String','string',635,0,'').literal,'');
  const color=compile('Color','color',638,1,[1,0,0,1]);
  assert.equal(color.equal,false);
  assert.deepEqual(color.literal,[1,0,0,1]);
  assert.equal(compile('Color','string',638,0,'blue'),undefined);
  assert.equal(compile('String','string',635,4,'x'),undefined);
});

test('empty multi-run slots rebase adjacent text and style bindings only after admission',()=>{
  const runs=['','x','',''].map((text,i)=>({sourceName:'TextValueRun',sourceObjectId:'r'+i,
    fields:{parentId:0,text},emptySpanStyle:{fontSize:10+i}}));
  const slots=new Map([[0,{objectId:'t'}],...runs.map((n,i)=>[i+1,n])]);
  const texts=new Map([['t',[{text:'x',styleRuns:[{start:0,end:1,fontSize:11}]}]]]);
  const bindings=[{target:'t',targetPath:['components','0','text','run','0','fontSize']}];
  const entries=runs.slice(0,3).map((n,i)=>({owner:row(n.sourceName,n.sourceObjectId),key:268,
    kind:'string',property:'v'+i,record:row('DataBindContext','b'+i)}));
  assert.equal(lowerBoundCore({entries,bind(id,property,target,targetPath){bindings.push({target,targetPath});}},
    slots,new Map(),texts,true).size,3);
  materializeBoundRuns({bindingScopes:[{slots}]},texts,{artifacts:[{capability:'data-binding',document:{bindings}}]});
  assert.deepEqual(bindings.map(b=>b.targetPath[4]),['1','0','1','2']);
  assert.deepEqual(texts.get('t')[0].styleRuns.map(r=>[r.start,r.end,r.fontSize]),[[0,1,10],[1,2,11],[2,3,12]]);
});

test('paint coordinates and sorted stop identities resolve to their gradient and reject unsafe alpha copies',()=>{
  const slots=new Map(),targets=new Map(),entries=[],paths=[];
  for(const [i,key] of [42,33,34,35,38,39,38].entries()) {
    const id='n'+i,name=i<4?'LinearGradient':'GradientStop';
    slots.set(i,{objectId:id,sourceObjectId:id,sourceName:name,fields:{}});
    targets.set(id,{owner:{objectId:'shape'},index:1,kind:'fill',...(i>=4&&{slot:2,opacity:i===6?0.5:1})});
    entries.push({key,kind:key===38?'color':'number',owner:row(name,id),record:row('DataBindContext','b'+i)});
  }
  lowerBoundCore({entries,bind(id,property,target,path){paths.push(path.slice(5).join('.'));}},
    slots,targets,new Map(),true);
  assert.deepEqual(paths,['start.0','start.1','end.0','end.1','stop.2.color','stop.2.offset']);
});
