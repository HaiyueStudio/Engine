import test from 'node:test';
import assert from 'node:assert/strict';
import { BehaviorTree } from '@haiyue/extensions/experimental/behavior-tree';

test('reactive guard cancels chase once, records the cause and starts patrol', () => {
  const root = { id:'root',kind:'selector',children:[
    { id:'if visible',kind:'sequence',reactive:true,children:[
      {id:'visible',kind:'condition',test:b=>b.visible},
      {id:'chase',kind:'action',tick:()=> 'running',cancel:b=>b.log.push('cancel chase')}]},
    {id:'patrol',kind:'action',tick:b=>{b.log.push('patrol');return 'running';},cancel:b=>b.log.push('cancel patrol')}]};
  const board = {visible:true,log:[]};
  const tree = new BehaviorTree(root,board);
  assert.equal(tree.tick(.1),'running'); board.visible=false; tree.tick(.1);
  assert.deepEqual(board.log,['cancel chase','patrol']);
  assert.deepEqual(tree.inspect().map(v=>[v.id,v.status]),[
    ['visible','failure'],['if visible','failure'],['chase','cancelled'],['patrol','running'],['root','running']]);
  tree.inspect()[0].id='modified'; assert.equal(tree.inspect()[0].id,'visible');
  tree.tick(.1); tree.reset(); tree.reset();
  assert.deepEqual(board.log,['cancel chase','patrol','patrol','cancel patrol']);
});
test('memory sequences resume running children and release them on failure', () => {
  let tests=0, ticks=0, cancels=0;
  const tree=new BehaviorTree({id:'root',kind:'sequence',children:[
    {id:'check',kind:'condition',test:()=>++tests>0},
    {id:'work',kind:'action',tick:()=>{if (++ticks===2) throw Error('stopped'); return 'running';},cancel:()=>++cancels}]},{});
  tree.tick(0); assert.throws(()=>tree.tick(0),/stopped/);
  assert.equal(tests,1); assert.equal(cancels,1); tree.tick(0); assert.equal(tests,2);
  assert.throws(()=>tree.tick(-1));
  assert.throws(()=>new BehaviorTree({id:'root',kind:'selector',children:[{id:'root',kind:'condition',test:()=>true}]},{}));
});

test('a failed higher-priority probe leaves the running fallback intact', () => {
  let cancelled=0;
  const tree=new BehaviorTree({id:'root',kind:'selector',children:[
    {id:'probe',kind:'action',tick:()=> 'failure'},
    {id:'patrol',kind:'action',tick:()=> 'running',cancel:()=>cancelled++}]},{});
  tree.tick(0); tree.tick(0);
  assert.equal(cancelled,0);
  tree.reset(); assert.equal(cancelled,1);
});

test('a speculative successful step does not cancel the incumbent when its sequence fails', () => {
  let cancels=0;
  const tree=new BehaviorTree({id:'root',kind:'selector',children:[
    {id:'probe',kind:'sequence',children:[{id:'prepare',kind:'action',tick:()=> 'success'},{id:'guard',kind:'condition',test:()=>false}]},
    {id:'patrol',kind:'action',tick:()=> 'running',cancel:()=>cancels++}]},{});
  tree.tick(0);tree.tick(0);
  assert.equal(cancels,0);
  tree.reset();assert.equal(cancels,1);
});

test('failed handoff releases both running actions exactly once', () => {
  const cancelled=[];
  const action=id=>({id,kind:'action',tick:()=> 'running',cancel(){cancelled.push(id);throw Error(id);}});
  const board={ready:false};
  const tree=new BehaviorTree({id:'root',kind:'selector',children:[
    {id:'probe',kind:'sequence',children:[{id:'ready',kind:'condition',test:b=>b.ready},action('new')]},action('old')]},board);
  tree.tick(0);board.ready=true;
  assert.throws(()=>tree.tick(0),error=>error instanceof AggregateError && error.errors.length===2);
  tree.reset();
  assert.deepEqual(cancelled,['old','new']);
});
