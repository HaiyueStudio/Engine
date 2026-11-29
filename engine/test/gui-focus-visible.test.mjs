import test from 'node:test';
import assert from 'node:assert/strict';
import {importEngineSource} from './helpers/internal-source.mjs';
const source=path=>importEngineSource('gui/'+path+'.ts');
const names=['GuiRoot','GuiElement','GuiButton','GuiInput','GuiCheckbox','GuiRadio','GuiSwitch','GuiSlider','GuiSelect','GuiTree','GuiScrollView','GuiNineSlice','GuiModal'];
const controls=Object.fromEntries(await Promise.all(names.map(async name=>[name,(await source('components/'+name))[name]])));
const {GuiSystem}=await source('systems/GuiSystem');
const {guiFocusRingVisible}=await source('input/GuiFocusVisible');
const skin={focusWidth:4,focusColor:'#ff00ff'};
const options={GuiSelect:{options:[{label:'One',value:'one'}]},GuiTree:{nodes:[{key:'one',label:'One'}]},GuiNineSlice:{sourceWidth:12,sourceHeight:12,cuts:[2,2,2,2]}};
function setup(name='GuiButton'){
  const system=new GuiSystem({}),root=new controls.GuiRoot(),element=root.add(new controls[name]({x:30,y:30,width:140,height:40,focus:{mode:'all'},style:skin,...options[name]}));
  system.renderer.prepare=()=>{};system.roots.add(root);root.layout(320,180);system.focus.setRoots([root.root]);
  return{system,root,element,close(){system.destroy();root.destroy();}};
}
function pointer(system,element,type='mouse'){
  const native={pointerType:type,pointerId:1,button:0,buttons:1,preventDefault(){}},r=element.rect,x=r.x+20,y=r.y+15;
  system.dispatchPointerEvent(null,{type:'pointerdown',native,x,y});
  system.dispatchPointerEvent(null,{type:'pointerup',native:{...native,buttons:0},x,y});
}
function rings(system,root){const cache=system.renderer.getRootCache(root);system.renderer.rebuildRoot(root,cache);root.clearDirty();return cache.batch.commands.filter(command=>command.appearance?.borderWidth===4);}

for(const name of names.filter(name=>!['GuiRoot','GuiModal'].includes(name)))test(name+' keeps semantic pointer focus without an outer ring and shows custom Tab focus',()=>{
  const s=setup(name);try{
    s.system.focus.focus(s.element);assert.equal(rings(s.system,s.root).length,0,'automatic initial focus is not navigation');
    for(const type of ['mouse','pen','touch']){
      pointer(s.system,s.element,type);
      if(name!=='GuiButton'||type!=='touch')assert.equal(s.system.focus.focused,s.element);
      assert.equal(rings(s.system,s.root).length,0,type);
      s.system.focus.next();assert.equal(s.system.focus.focused,s.element);
      const ring=rings(s.system,s.root);assert.equal(ring.length,1,'Tab wrap to the same control reveals its ring');
      assert.equal(ring[0].appearance.borderWidth,4);assert.deepEqual(ring[0].appearance.borderColor,[1,0,1,1]);
    }
    pointer(s.system,s.element);s.system.focus.blur();s.system.focus.focus(s.element);
    assert.equal(guiFocusRingVisible(s.element),false,'deferred focus inherits pointer modality');
    s.system.focus.next(true);assert.equal(guiFocusRingVisible(s.element),true,'Shift+Tab restores visibility');
    s.root.clearDirty();s.system.focus.focus(s.element);assert.equal(s.root.dirty,false,'unchanged modality does not invalidate static GUI');
  }finally{s.close();}
});

test('mouse-opened modal focus and restoration stay quiet; keyboard-opened modal inherits navigation',()=>{
  const s=setup(),modal=s.root.add(new controls.GuiModal({width:240,height:130}));
  s.element.onClick=()=>modal.show();
  try{
    pointer(s.system,s.element);s.root.layout(320,180);s.system.focus.reconcile();
    assert(modal.findById(s.system.focus.focused.id));assert.equal(guiFocusRingVisible(s.system.focus.focused),false);
    modal.hide();s.system.focus.reconcile();assert.equal(s.system.focus.focused,s.element);assert.equal(guiFocusRingVisible(s.element),false);
    s.system.focus.next();s.system.handleAction('confirm','keyboard');s.root.layout(320,180);s.system.focus.reconcile();
    assert(modal.findById(s.system.focus.focused.id));assert.equal(guiFocusRingVisible(s.system.focus.focused),true);
    modal.hide();s.system.focus.reconcile();assert.equal(guiFocusRingVisible(s.element),true);
  }finally{s.close();}
});

test('text editing and keyboard activation after a click do not manufacture a Tab ring; gamepad navigation remains visible',()=>{
  const s=setup('GuiInput');try{
    pointer(s.system,s.element);s.element.insertText('hello');
    s.system.handleAction('confirm','keyboard');assert.equal(guiFocusRingVisible(s.element),false);
    s.system.handleAction('next','keyboard');assert.equal(guiFocusRingVisible(s.element),true);
    pointer(s.system,s.element);s.system.handleAction('confirm','gamepad');assert.equal(guiFocusRingVisible(s.element),true);
    assert.equal(s.element.value,'hello');
  }finally{s.close();}
});

test('focus visibility is isolated between independent input surfaces',()=>{
  const a=setup(),b=setup();try{
    pointer(a.system,a.element);b.system.focus.next();
    assert.equal(guiFocusRingVisible(a.element),false);assert.equal(guiFocusRingVisible(b.element),true);
    a.system.focus.focus(a.element);assert.equal(guiFocusRingVisible(a.element),false);
  }finally{a.close();b.close();}
});

test('a hover-opened popup transfers focus in pointer mode after keyboard navigation',()=>{
  const s=setup(),entry=s.root.add(new controls.GuiButton({x:190,y:30,width:100,height:40,style:skin}));
  s.element.onPointerEnter=()=>s.system.focus.focus(entry);s.root.layout(320,180);
  try{
    s.system.focus.next();assert.equal(guiFocusRingVisible(s.element),true);
    s.system.dispatchPointerEvent(null,{type:'pointermove',native:{pointerType:'mouse',pointerId:1,buttons:0},x:50,y:45});
    assert.equal(s.system.focus.focused,entry);assert.equal(guiFocusRingVisible(entry),false);
  }finally{s.close();}
});

test('initial quiet focus preserves a newer focus requested by a synchronous invalidation callback',()=>{
  const s=setup(),redirect=s.root.add(new controls.GuiButton({x:190,y:30,width:100,height:40}));
  s.root.layout(320,180);s.root.clearDirty();let redirected=false;
  const off=s.root.onInvalidation(()=>{if(!redirected){redirected=true;s.system.focus.focus(redirect);}});
  try{
    s.system.focus.focus(s.element);
    assert.equal(redirected,true);assert.equal(s.system.focus.focused,redirect);
    assert.equal(redirect.focused,true);assert.equal(s.element.focused,false);
    assert.equal(guiFocusRingVisible(redirect),false);
  }finally{off();s.close();}
});
