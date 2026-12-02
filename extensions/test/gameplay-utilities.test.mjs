import test from 'node:test';
import assert from 'node:assert/strict';
import { InputActionMap } from '@haiyue/engine/input';
import { OwnerSafeAudioMixer } from '@haiyue/engine/audio';
import { ActionPrompts, createInputBindingProfile } from '@haiyue/extensions/input-actions';
import { InteractiveMusic, createGameAudio } from '@haiyue/extensions/audio';
import { BehaviorTree, recordBehaviorHistory } from '@haiyue/extensions/experimental/behavior-tree';
import { TileSet2D, Tilemap2DComponent } from '@haiyue/extensions/tilemap';
import { AudioContextAudit, audioBuffer } from '../../engine/test/owner-safe-audio-fixture.mjs';

test('prompts use the live binding, player slot, layout and deliberate edges', () => {
  const map = InputActionMap.standardGameplay(), profile = createInputBindingProfile({map});
  const prompts = new ActionPrompts(map, 1, (control, label) => ({control, label, icon: control + '.svg'}));
  const pad = (index, button = -1, axis = 0) => ({device:'gamepad', index, snapshot:{connected:true, axes:[axis],
    buttons:[0,1,2].map(i => ({pressed:i === button,value:Number(i === button)}))}});
  const current = () => prompts.forAction('Jump')[0]?.label;
  assert.equal(current(), 'Space');
  prompts.observe(pad(0, 0), true); prompts.observe(pad(1, -1, .22), true); assert.equal(current(), 'Space');
  profile.beginRebind('Jump','button'); profile.offer(pad(1)); profile.offer(pad(1,1));
  prompts.observe(pad(1,1),true); assert.equal(current(),'B');
  const saved = profile.exportData();
  profile.beginRebind('Jump','button'); profile.offer(pad(1)); profile.offer(pad(1,2));
  assert.equal(current(),'X'); profile.restore(saved); assert.equal(current(),'B');
  prompts.observe({device:'keyboard',code:'KeyP',down:true});
  prompts.observe(pad(1,1),true); assert.equal(current(),'Space');
  prompts.observe(pad(1)); prompts.observe(pad(1,-1,.72)); assert.equal(current(),'Button 1');
  assert.equal(prompts.forAction('Jump')[0].icon,'button:1.svg');
  prompts.observe({device:'gamepad',index:1,snapshot:{connected:false,axes:[],buttons:[]}});
  assert.equal(current(),'Space'); profile.dispose();
});

test('one terrain stroke resolves chunk boundaries and includes previously painted neighbors in undo', () => {
  const tiles = new TileSet2D(Array.from({length:16}, (_,edges)=>({id:edges+1, terrain:'road',edges})));
  const map = new Tilemap2DComponent({columns:64,rows:8,chunkSize:16});
  tiles.paint(map,15,2,'road'); const before = [...map.cells];
  const path = [[16,2],[16,2],[17,2],[17,3]].map(([column,row])=>({column,row}));
  assert.throws(()=>tiles.paintStroke(map,[...path,{column:99,row:0}],'road')); assert.deepEqual([...map.cells],before);
  const stroke = tiles.paintStroke(map,path,'road'), after = [...map.cells];
  assert.equal(stroke.changes.length,4);
  assert.deepEqual([15,16,17].map(x=>map.getCell(x,2)),[3,11,10]);
  assert.equal(map.getCell(17,3),5); stroke.undo(); assert.deepEqual([...map.cells],before);
  stroke.redo(); assert.deepEqual([...map.cells],after);
  map.setCell(17,3,9); assert.throws(()=>stroke.undo()); assert.equal(map.getCell(15,2),3);
});

test('behavior history retains ordered, bounded snapshots from the selected NPC and stops recording', () => {
  const board = { alert:false };
  const tree = new BehaviorTree({id:'root',kind:'selector',children:[
    {id:'chase',kind:'sequence',reactive:true,children:[{id:'seen',kind:'condition',test:b=>b.alert},
      {id:'run',kind:'action',tick:()=>'running'}]}, {id:'patrol',kind:'action',tick:()=>'running'}]},board);
  const history = recordBehaviorHistory(tree, ['alert'],2);
  tree.tick(1); board.alert=true;tree.tick(1);board.alert=false;tree.tick(1);
  const frames=history.frames();
  assert.deepEqual(frames.map(f=>[f.step,f.fields.alert]),[[2,true],[3,false]]);
  assert(frames[1].visits.some(v=>v.id==='run'&&v.status==='cancelled'));
  history.stop(); tree.reset(); assert.deepEqual(history.frames(),frames);
});

test('music follows the source clock, resumes once, crossfades and composes voice ducking', async t => {
  const context = new AudioContextAudit(), mixer = new OwnerSafeAudioMixer({context}), game=createGameAudio({mixer});
  t.after(()=>{game.dispose();mixer.dispose();});
  for(const id of ['calm','battle']) mixer.installBuffer(id,audioBuffer(id));
  const music=new InteractiveMusic(game,['calm','battle'].map(id=>({id,bufferId:id,bpm:120})));
  music.request('calm'); assert.equal(music.current,null); await mixer.unlock(); music.update();
  context.currentTime=.25; music.request('battle',{at:'next-bar',fadeMs:400});
  const unduck=music.duck(.5);
  await mixer.suspend();music.update();assert.equal(music.current,'calm');
  await mixer.resume(); context.currentTime=1.999;music.update(); assert.equal(context.sources.length,1);
  context.currentTime=2;music.request('battle',{at:'next-bar',fadeMs:400});music.update();music.update();assert.equal(music.current,'battle');assert.equal(mixer.stats.voices,2);
  const levels=context.sources.map(s=>s.connections[0].gain);
  context.currentTime=2.2;music.update();for(const level of levels)assert(Math.abs(level.value-.25)<1e-6);
  context.currentTime=2.41;music.update();assert.equal(mixer.stats.voices,1);assert.equal(levels[1].value,.5);
  unduck();assert.equal(levels[1].value,1);music.dispose();assert.equal(mixer.stats.voices,0);
});
