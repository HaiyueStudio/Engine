import {HaiyueEngine,Entity} from '@haiyue/engine';
import {GuiRoot,GuiElement,GuiLabel,GuiTree,GuiButton,GuiSystem} from '@haiyue/engine/gui';
const query=new URLSearchParams(location.search),canvas=document.querySelector('canvas'),frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const engine=new HaiyueEngine({canvas,devicePixelRatio:Number(query.get('dpr')),msaaSamples:Number(query.get('msaa')),timestampQuery:false,renderProfile:'simple'});
const finish=value=>{const output=document.querySelector('#result');output.textContent=JSON.stringify(value);output.dataset.status=value.status;};
try{
  await engine.init();const errors=[];engine.device.addEventListener('uncapturederror',event=>errors.push(event.error.message));engine.device.pushErrorScope('validation');
  const theme={...(query.get('density')==='modern'?{density:'comfortable'}:{}),colors:{text:'#17212f',textMuted:'#17212f',surface:'#ffffff',border:'#17212f',primary:'#2457d6',focus:'#e000d0',hover:'#e3e9f5'}},root=new GuiRoot({theme});
  root.add(new GuiElement({width:640,height:360,style:{backgroundColor:'#f6f8fb'}}));
  const nodes=()=>[{key:'a',label:'',children:[{key:'b',label:''}]}];
  const closed=root.add(new GuiTree({x:20,y:30,width:250,height:100,nodes:nodes()})),open=root.add(new GuiTree({x:20,y:180,width:250,height:100,nodes:nodes(),expandedKeys:['a']}));
  const button=root.add(new GuiButton({id:'focus',x:330,y:40,width:160,height:40,text:'',style:{focusWidth:2,focusColor:'#e000d0'}}));
  const outlines=[];for(const [y,width]of [[140.5,1],[230.25,2.5]]){
    root.add(new GuiElement({x:310,y:y-10,width:200,height:60,style:{backgroundColor:'#dceeff'}}));
    outlines.push(root.add(new GuiButton({x:330.25,y,width:160,height:40,text:'',variant:'outline',style:{borderWidth:width,borderColor:'#ff0000',cornerRadii:[10,3,8,2]}})));
    root.add(new GuiLabel({x:330,y:y-28,width:240,height:20,text:'Outline '+width+' px',style:{color:'#17212f'}}));
  }
  root.add(new GuiLabel({x:20,y:318,width:600,height:24,text:'Tree alignment / pointer focus / analytic outlines',style:{color:'#17212f'}}));
  const scene=engine.createScene({name:'Button and Tree visual regression',camera:{type:'2d',camera2D:{designWidth:640,designHeight:360,viewportMode:'fixed'}},render2D:false,render3D:false,gui:false}),gui=new GuiSystem(engine,{roots:new Set([root])});
  scene.add(new Entity().add(root)).addSystem(gui);engine.switchScene(scene).run();
  const wait=async(n=6)=>{for(let i=0;i<n;i++)await frame();};await wait(16);
  window.probe={async finish(){
    await wait();if(gui.focus.focused!==button)throw Error('The real pointer / keyboard must focus the target button');
    const writes=[],write=engine.device.queue.writeBuffer.bind(engine.device.queue);engine.device.queue.writeBuffer=(buffer,...args)=>{if(buffer.label?.startsWith('gui'))writes.push(buffer.label);return write(buffer,...args);};
    try{await wait(8);}finally{engine.device.queue.writeBuffer=write;}
    await engine.device.queue.onSubmittedWorkDone();const scoped=await engine.device.popErrorScope();if(scoped)errors.push(scoped.message);
    finish({status:errors.length||writes.length?'failed':'passed',errors,staticGuiWrites:writes,geometry:{closed:{...closed.visibleNodes[0].rowRect},open:{...open.visibleNodes[0].rowRect},button:{...button.rect},outlines:outlines.map(value=>({...value.rect}))},backing:{width:canvas.width,height:canvas.height},phase:query.get('phase')});
  }};canvas.dataset.ready='true';
  window.addEventListener('pagehide',()=>{engine.stop();scene.destroy();engine.destroy();},{once:true});
}catch(error){finish({status:'failed',error:String(error.stack??error)});}
