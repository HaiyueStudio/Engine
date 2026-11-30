import test from 'node:test';
import assert from 'node:assert/strict';
import {importEngineSource} from './helpers/internal-source.mjs';
const source=path=>importEngineSource('gui/'+path+'.ts');
const {GuiRoot}=await source('components/GuiRoot'),{GuiButton}=await source('components/GuiButton'),{GuiTree}=await source('components/GuiTree');
const {GuiRenderer}=await source('rendering/GuiRenderer'),{GuiSystem}=await source('systems/GuiSystem');
const paint=(renderer,root)=>{const cache=renderer.getRootCache(root);renderer.rebuildRoot(root,cache);renderer.needsRebuild=false;root.clearDirty();return cache.batch;};

test('tree plus and minus share the same horizontal bar and center at every depth',()=>{
  const root=new GuiRoot(),tree=root.add(new GuiTree({x:30.25,y:20.5,width:240,height:180,nodes:[{key:'a',label:'',children:[{key:'b',label:'',children:[{key:'c',label:''}]}]}]})),renderer=new GuiRenderer();
  try{
    root.layout(400,240);
    const closed=paint(renderer,root).commands.filter(command=>command.width===10&&command.height===2);
    tree.setExpanded('a',true);
    const open=paint(renderer,root).commands.filter(command=>command.width===10&&command.height===2);
    assert.equal(closed.length,1);assert.equal(open.length,2);
    assert.deepEqual([closed[0].x,closed[0].y],[open[0].x,open[0].y]);
    const vertical=paint(renderer,root).commands.find(command=>command.width===2&&command.height===10);
    assert.equal(vertical.x+vertical.width/2,open[1].x+open[1].width/2);
    assert.equal(vertical.y+vertical.height/2,open[1].y+open[1].height/2);
  }finally{renderer.destroy();root.destroy();}
});

test('pointer focus keeps one button border while keyboard and gamepad reveal the custom focus ring',()=>{
  const system=new GuiSystem({}),root=new GuiRoot(),button=root.add(new GuiButton({x:20,y:20,width:120,height:40,style:{focusWidth:3,focusColor:'#ff00ff',cornerRadii:[8,2,8,2]}}));
  system.renderer.prepare=()=>{};system.roots.add(root);root.layout(300,150);system.focus.setRoots([root.root]);
  root.root.on('gui:collection-focused',()=>system.focus.focus(button));
  button.onClick=()=>system.focus.focus(button);
  const native={pointerType:'mouse',pointerId:1,button:0,buttons:1,preventDefault(){}};
  const click=()=>{system.dispatchPointerEvent(null,{type:'pointerdown',native,x:60,y:40});system.dispatchPointerEvent(null,{type:'pointerup',native:{...native,buttons:0},x:60,y:40});};
  const rings=()=>paint(system.renderer,root).commands.filter(command=>command.x<button.rect.x);
  try{
    click();assert.equal(system.focus.focused,button);assert.equal(rings().length,0,'click focus must not draw an outer ring');
    system.focus.next();assert.equal(rings().length,1,'Tab wrap to the same button reveals its ring');
    assert.equal(rings()[0].appearance.borderWidth,3);assert.deepEqual(rings()[0].appearance.radii,[13,7,13,7]);
    click();assert.equal(rings().length,0);
    system.handleAction('confirm','gamepad');assert.equal(rings().length,1,'gamepad confirm on the clicked button reveals its ring');
    click();system.focus.blur();system.focus.focus(button);assert.equal(rings().length,0,'programmatic focus inherits pointer modality');
    system.focus.next();assert.equal(rings().length,1,'navigation restores the caller-defined ring');
  }finally{system.destroy();root.destroy();}
});

test('outline buttons use one transparent analytic border and retain caller width, corners and colors',()=>{
  for(const density of [undefined,'comfortable']){
    const root=new GuiRoot({theme:{density}}),button=root.add(new GuiButton({x:20.25,y:20.5,width:120,height:40,variant:'outline',style:{borderWidth:2.5,borderColor:'#00ff00',cornerRadii:[9,2,6,3]}})),renderer=new GuiRenderer();
    try{
      root.layout(300,150);const batch=paint(renderer,root);
      assert.equal(batch.commands.length,1);const command=batch.commands[0];
      assert.equal(command.color[3],0,JSON.stringify({density,command,skin:button.getResolvedStyle()}));assert.equal(command.strokeWidth,undefined);
      assert.equal(command.appearance.borderWidth,2.5);assert.deepEqual(command.appearance.radii,[9,2,6,3]);
      assert.deepEqual(command.appearance.borderColor,[0,1,0,1]);batch.rebuild();assert.equal(batch.vertexCount,6);
    }finally{renderer.destroy();root.destroy();}
  }
});

test('the painted tree expander remains clickable with custom insets and nested rows', () => {
  const root=new GuiRoot(),renderer=new GuiRenderer();
  const tree=root.add(new GuiTree({width:240,height:160,style:{contentInsets:{left:28,right:0,top:0,bottom:0}},
    nodes:[{key:'a',label:'A',children:[{key:'b',label:'B',children:[{key:'c',label:'C'}]}]}]}));
  try {
    root.layout(300,200);
    for (const [depth,key,expanded] of [[0,'a',true],[1,'b',true],[1,'b',false],[0,'a',false]]) {
      const bar=paint(renderer,root).commands.filter(command=>command.width===10 && command.height===2)[depth];
      const x=bar.x+5,y=bar.y+1;
      tree.handleClick({type:'click',x,y,button:0,pointerId:1,localX:x,localY:y,buttons:0,target:tree,currentTarget:tree,
        stopped:false,defaultPrevented:false,stopPropagation(){this.stopped=true;},preventDefault(){this.defaultPrevented=true;}});
      assert.equal(tree.expandedKeys.has(key),expanded);
    }
  } finally {renderer.destroy();root.destroy();}
});

test('select reads replaced and removed options from the original public array', async () => {
  const {GuiSelect}=await source('components/GuiSelect');
  const options=[{label:'First',value:1},{label:'Second',value:2}];
  const root=new GuiRoot(),renderer=new GuiRenderer();
  const select=root.add(new GuiSelect({width:150,height:36,value:1,options,placeholder:'Choose'}));
  root.layout(200,100);
  function verify(label) {
    assert.equal(select.displayText,label);
    select.markDirty();
    paint(renderer,root);
    assert.ok(renderer.getRootCache(root).textBatch.commands.some(command=>command.text===label));
  }
  try {
    verify('First');
    options.splice(0,1,{label:'Renamed',value:1});
    verify('Renamed');
    options.shift();
    verify('Choose');
    assert.equal(select.selectedOption,null);
  } finally {renderer.destroy();root.destroy();}
});
