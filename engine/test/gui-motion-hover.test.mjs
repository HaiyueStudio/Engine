import test from 'node:test';
import assert from 'node:assert/strict';
import {importEngineSource} from './helpers/internal-source.mjs';
const load=path=>importEngineSource('gui/'+path+'.ts');
const modules=Object.fromEntries(await Promise.all(['GuiRoot','GuiElement','GuiButton','GuiInput','GuiLabel','GuiTree','GuiModal','GuiScrollView','GuiSelect'].map(async name=>[name,(await load('components/'+name))[name]])));
const {GuiRoot,GuiButton,GuiInput,GuiLabel,GuiTree,GuiModal,GuiScrollView,GuiSelect}=modules;
const {GuiFocusManager}=await load('input/GuiFocusManager'),{GuiRenderer}=await load('rendering/GuiRenderer'),{GuiSystem}=await load('systems/GuiSystem');
const {serializeGuiRoot,deserializeGuiRoot}=await load('GuiSerialization');
const children=()=>[{key:'a',label:'A',children:[{key:'x',label:'Child X'},{key:'y',label:'Child Y'}]},{key:'b',label:'B'}];
const paint=(renderer,root)=>{const cache=renderer.getRootCache(root);renderer.rebuildRoot(root,cache);root.clearDirty();return cache;};
const step=(control,ms)=>control.advanceAnimation(ms);
const event=(x,y,type='mouse')=>({type:'pointermove',x,y,routed:true,stopped:false,nativeEvent:{pointerType:type},stopPropagation(){this.stopped=true;},preventDefault(){}});

test('Tree defaults remain immediate; opt-in expansion reveals clipped rows and moves following siblings',()=>{
 const root=new GuiRoot(),tree=root.add(new GuiTree({x:10,y:10,width:240,height:200,nodes:children(),animationMs:200})),system=new GuiSystem({});system.roots.add(root);root.layout(400,280);
 try{
  const sibling=()=>tree.visibleNodes.find(row=>row.node.key==='b').rowRect.y;
  assert.equal(sibling(),38);tree.setExpanded('a',true);assert(tree.animating);assert(system.animating);
  step(tree,100000);assert.equal(sibling(),38,'first idle delta cannot skip the animation');
  step(tree,50);assert(sibling()>38&&sibling()<94);
  const child=tree.visibleNodes.find(row=>row.node.key==='y');assert(child);
  step(tree,150);assert.equal(sibling(),94);assert(!tree.animating);assert(!system.animating);
  tree.animationMs=0;tree.setExpanded('a',false);assert.equal(sibling(),38);assert.equal(tree.visibleNodes.length,2);
 }finally{system.destroy();root.destroy();}
});

test('Tree collapse retains outgoing pixels but cannot select a disappearing child; reversal does not jump',()=>{
 const root=new GuiRoot(),tree=root.add(new GuiTree({width:240,height:200,nodes:children(),expandedKeys:['a'],animationMs:200}));root.layout(400,280);
 try{
  tree.setExpanded('a',false);step(tree,0);step(tree,40);
  const before=tree.visibleNodes.find(row=>row.node.key==='b').rowRect.y;
  assert(tree.visibleNodes.some(row=>row.node.key==='x'));
  assert.equal(tree.getRowAt(50,35),null,'closing descendants are not input targets');
  tree.setExpanded('a',true);assert.equal(tree.visibleNodes.find(row=>row.node.key==='b').rowRect.y,before);
  step(tree,300);assert.equal(tree.visibleNodes.find(row=>row.node.key==='b').rowRect.y,84);assert(!tree.animating);
  tree.setExpanded('a',false);tree.setNodes([{key:'new',label:'New'}]);assert(!tree.animating);assert.equal(tree.visibleNodes.length,1);
 }finally{root.destroy();}
});

test('a large Tree keeps rendered rows bounded while its cached subtree expands',()=>{
 const root=new GuiRoot(),tree=root.add(new GuiTree({width:240,height:180,animationMs:200,nodes:[{key:'a',label:'A',children:Array.from({length:10000},(_,i)=>({key:String(i),label:'Row '+i}))}]}));root.layout(400,240);
 try{tree.setExpanded('a',true);step(tree,0);for(let i=0;i<10;i++){step(tree,20);assert(tree.visibleNodes.length<=8);}assert(!tree.animating);}finally{root.destroy();}
});

test('Modal fade is opt-in, reverses continuously, closes once, and releases input focus at close request',()=>{
 const root=new GuiRoot(),anchor=root.add(new GuiButton({id:'anchor'})),modal=root.add(new GuiModal({animationMs:200})),focus=new GuiFocusManager();root.layout(640,480);focus.setRoots([root.root]);focus.focus(anchor);let closed=0;modal.setHandlers({onClose:()=>closed++});
 try{
  modal.show();focus.reconcile();assert.equal(modal.progress,0);assert(modal.open);assert(modal.animating);assert.equal(focus.modal,modal);
  step(modal,10000);step(modal,50);assert(modal.progress>0&&modal.progress<1);
  const p=modal.progress;modal.hide();assert.equal(modal.progress,p);assert(!modal.open);assert(modal.visible);
  focus.reconcile();assert.equal(focus.focused,anchor);assert.equal(focus.modal,null);
  modal.show();assert.equal(modal.progress,p);step(modal,300);assert.equal(modal.progress,1);
  modal.close('confirm');modal.close('confirm');assert.equal(closed,1);assert(modal.visible);step(modal,0);step(modal,200);assert(!modal.visible);assert(!modal.animating);
  modal.animationMs=0;modal.show();assert.equal(modal.progress,1);modal.hide();assert(!modal.visible);
 }finally{focus.dispose();root.destroy();}
});

test('Modal opacity affects its text, buttons and backdrop while keeping ordered paint ranges valid at zero opacity',()=>{
 const root=new GuiRoot(),modal=root.add(new GuiModal({animationMs:200,title:'Title',message:'Body'})),renderer=new GuiRenderer();root.layout(640,480);
 try{
  modal.show();let cache=paint(renderer,root);const all=()=>[...cache.batch.commands,...cache.textBatch.commands,...cache.modalTextBatch.commands];
  assert(all().length>0);assert(all().every(command=>command.color[3]===0));
  step(modal,0);step(modal,50);cache=paint(renderer,root);assert(all().some(command=>command.color[3]>0));assert(all().every(command=>command.color[3]<=modal.progress));
  step(modal,150);assert.equal(modal.progress,1);cache=paint(renderer,root);assert(all().some(command=>command.color[3]===1));
 }finally{renderer.destroy();root.destroy();}
});

for(const axis of ['vertical','horizontal'])test(axis+' wheel smoothing decelerates, reaches the original distance, handles bursts and cancels on contact',()=>{
 const root=new GuiRoot(),view=root.add(new GuiScrollView({width:100,height:100,axis,contentWidth:2000,contentHeight:2000,wheelAnimationMs:200,inertia:true})),system=new GuiSystem({});system.roots.add(root);root.layout(400,300);
 try{
  view.scrollByWheel(200);assert.equal(view.scrollOffset,0);assert(view.animating);assert(system.animating);
  step(view,10000);assert.equal(view.scrollOffset,0);
  const deltas=[];for(let i=0;i<4;i++){const before=view.scrollOffset;step(view,50);deltas.push(view.scrollOffset-before);}
  assert(deltas.every((delta,i)=>delta>0&&(!i||delta<deltas[i-1])));assert.equal(view.scrollOffset,200);assert(!view.animating);
  view.scrollByWheel(100);step(view,0);step(view,50);const mid=view.scrollOffset;view.scrollByWheel(100);assert.equal(view.scrollOffset,mid);step(view,200);assert.equal(view.scrollOffset,400);
  view.scrollByWheel(100);step(view,0);step(view,50);const reverse=view.scrollOffset;view.scrollByWheel(-100);step(view,200);assert.equal(view.scrollOffset,reverse-100);
  view.scrollByWheel(100);view.stopInertia();const stopped=view.scrollOffset;step(view,500);assert.equal(view.scrollOffset,stopped);assert(!view.animating);
  view.wheelAnimationMs=0;view.scrollByWheel(30);assert.equal(view.scrollOffset,stopped+30);
 }finally{system.destroy();root.destroy();}
});

test('wheel input uses normalized deltas, consumes a smooth burst before it moves, and keeps zero-duration behavior',()=>{
 const root=new GuiRoot(),view=root.add(new GuiScrollView({width:160,height:100,contentHeight:800,wheelAnimationMs:200})),system=new GuiSystem({});system.roots.add(root);root.layout(400,240);
 try{
  const pending={native:{deltaMode:1,preventDefault(){}},x:20,y:20,deltaY:3,deltaX:0};system.dispatchWheelEvent(null,pending);assert(system.inputConsumed);assert(view.animating);step(view,0);step(view,200);assert.equal(view.scrollY,48);
  view.wheelAnimationMs=0;system.dispatchWheelEvent(null,pending);assert.equal(view.scrollY,96);
 }finally{system.destroy();root.destroy();}
});

test('Select item hover is paint-only, customizable, disabled-aware, transient and stable within one item',()=>{
 const root=new GuiRoot(),select=root.add(new GuiSelect({x:20,y:20,width:180,options:[{label:'One',value:'one'},{label:'Two',value:'two'},{label:'Disabled',value:'no',disabled:true}],style:{parts:{item:{hoverBackgroundColor:'#ff0000',hoverColor:'#00ff00'}}}})),renderer=new GuiRenderer();root.layout(500,400);let changes=0;select.onChange=()=>changes++;select.setOpen(true);
 const red=()=>paint(renderer,root).popupBatch.commands.filter(command=>command.color[0]===1&&command.color[1]===0&&command.color[2]===0);
 try{
  const popup=select.popupRect;select.handlePointerMove(event(popup.x+15,popup.y+40));assert.equal(red().length,1);assert.equal(red()[0].y,popup.y+30);assert.equal(changes,0);assert.equal(select.value,null);
  root.clearDirty();select.handlePointerMove(event(popup.x+16,popup.y+41));assert(!root.dirty);
  select.handlePointerMove(event(popup.x+15,popup.y+70));assert.equal(red().length,0,'disabled option has no hover');
  select.handlePointerMove(event(popup.x+15,popup.y+40,'touch'));assert.equal(red().length,0);
  select.handlePointerMove(event(popup.x+15,popup.y+40));select.handlePointerLeave(event(0,0));assert.equal(red().length,0);
  select.handlePointerMove(event(popup.x+15,popup.y+40));select.setOpen(false);select.setOpen(true);assert.equal(red().length,0);
 }finally{renderer.destroy();root.destroy();}
});

test('animation settings round-trip while progress, hover and wheel momentum remain transient',()=>{
 const root=new GuiRoot(),tree=root.add(new GuiTree({id:'tree',nodes:children(),animationMs:220})),modal=root.add(new GuiModal({id:'modal',animationMs:180})),scroll=root.add(new GuiScrollView({id:'scroll',height:100,contentHeight:600,wheelAnimationMs:160}));root.layout(640,480);
 try{
  tree.setExpanded('a',true);modal.show();step(modal,0);step(modal,180);modal.hide();scroll.scrollByWheel(200);step(scroll,0);step(scroll,30);
  const restored=deserializeGuiRoot(serializeGuiRoot(root));
  try{assert.equal(restored.findById('tree').animationMs,220);assert(!restored.findById('tree').animating);assert.equal(restored.findById('modal').animationMs,180);assert(!restored.findById('modal').visible);assert.equal(restored.findById('scroll').wheelAnimationMs,160);assert(!restored.findById('scroll').animating);}finally{restored.destroy();}
 }finally{root.destroy();}
});

test('the original ECS clock advances all three motions once and reduced motion settles decorative transitions',async()=>{
 const {World}=await importEngineSource('ecs/World.ts'),{Entity}=await importEngineSource('ecs/Entity.ts');
 const root=new GuiRoot(),tree=root.add(new GuiTree({animationMs:200,nodes:children()})),modal=root.add(new GuiModal({animationMs:200})),view=root.add(new GuiScrollView({height:100,contentHeight:800,wheelAnimationMs:200})),world=new World('gui-motion'),system=new GuiSystem({});
 world.addEntity(new Entity('gui').addComponent(root));world.addSystem(system);system.roots.add(root);root.layout(640,480);
 try{
  tree.setExpanded('a',true);modal.show();view.scrollByWheel(100);
  world.update(10000,10000);assert(tree.animating);assert.equal(modal.progress,0);assert.equal(view.scrollY,0);
  world.update(10050,50);assert(modal.progress>0&&modal.progress<1);assert(view.scrollY>0&&view.scrollY<100);
  const p=modal.progress;system.advanceMotion(world,50,world.frameData);assert.equal(modal.progress,p,'same frame is not advanced twice');
  root.theme.motionScale=0;world.update(10066,16);assert(!tree.animating);assert.equal(modal.progress,1);assert.equal(view.scrollY,100);assert(!view.animating);
  view.stopInertia();const offset=view.scrollY;view.scrollByWheel(20);assert.equal(view.scrollY,offset+20);assert(!view.animating);
  root.root.setVisible(false);world.update(10082,16);assert(!system.animating);
 }finally{world.destroy();root.destroy();}
});

test('idle and repeatedly shown Modal instances do not invalidate the root',()=>{
 const root=new GuiRoot(),modal=root.add(new GuiModal()),system=new GuiSystem({});system.roots.add(root);root.layout(640,480);
 try{modal.finishAnimation();modal.show();root.clearDirty();modal.show();modal.finishAnimation();assert(!root.dirty);assert(!system.animating);}finally{system.destroy();root.destroy();}
});
