import {HaiyueEngine,Entity} from '@haiyue/engine';
import {GuiRoot,GuiElement,GuiLabel,GuiButton,GuiTree,GuiModal,GuiScrollView,GuiSelect,GuiSystem} from '@haiyue/engine/gui';

const query=new URLSearchParams(location.search),canvas=document.querySelector('canvas'),output=document.querySelector('#result');
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const wait=async(count=3)=>{for(let i=0;i<count;i++)await frame();};
const finish=value=>{output.textContent=JSON.stringify(value);output.dataset.status=value.status;};
const engine=new HaiyueEngine({canvas,devicePixelRatio:Number(query.get('dpr')??1),msaaSamples:Number(query.get('msaa')??4),timestampQuery:false,renderProfile:'simple'});
try{
 await engine.init();const device=engine.device,errors=[];device.pushErrorScope('validation');device.addEventListener('uncapturederror',event=>errors.push(event.error.message));
 const root=new GuiRoot({theme:{density:query.get('density')==='legacy'?undefined:'comfortable',colors:{surface:'#ffffff',elevated:'#ffffff',text:'#000000',textMuted:'#000000',border:'#666666',primary:'#e00000',overlay:'#00000080'}}});
 root.add(new GuiElement({width:640,height:480,style:{backgroundColor:'#ffffff'}}));
 const tree=root.add(new GuiTree({x:20,y:20,width:240,height:180,animationMs:1200,selectedKey:'x',nodes:[{key:'a',label:'Parent A',children:[{key:'x',label:'Selected X'},{key:'y',label:'Child Y'}]},{key:'b',label:'Sibling B'}]}));
 const select=root.add(new GuiSelect({x:340,y:20,width:240,height:40,value:'one',options:[{label:'One',value:'one'},{label:'Two',value:'two'},{label:'Disabled',value:'no',disabled:true}],style:{parts:{item:{hoverBackgroundColor:'#00d030',hoverColor:'#001000'}}}}));
 const scroll=root.add(new GuiScrollView({x:20,y:280,width:240,height:140,contentHeight:600,wheelAnimationMs:700,showScrollbar:false}));
 const colors=['#ee4444','#44aa44','#4466ee','#aa44dd','#ddaa44'];
 for(let i=0;i<15;i++){scroll.add(new GuiElement({x:0,y:i*40,width:240,height:40,style:{backgroundColor:colors[i%colors.length]}}));scroll.add(new GuiLabel({x:8,y:i*40+8,width:180,height:24,text:'Row '+i,style:{color:'#000000'}}));}
 let underneath=0,closed=0;
 const underlay=root.add(new GuiButton({x:220,y:300,width:100,height:34,text:'Underneath',onClick:()=>underneath++}));
 const modal=root.add(new GuiModal({width:300,height:200,visible:true,animationMs:0,title:'Animated modal',message:'Serif text fade',backdropColor:'#00000080',onClose:()=>closed++}));
 modal.messageLabel.setStyle({fontFamily:'serif',fontSize:20,color:'#000000'});
 const scene=engine.createScene({name:'GUI motion native pixels',camera:{type:'2d',camera2D:{designWidth:640,designHeight:480,viewportMode:'fixed'}},render2D:false,render3D:false,gui:false});
 const gui=new GuiSystem(engine,{roots:new Set([root])});scene.add(new Entity().add(root)).addSystem(gui);
 // Freeze observations only. All progress is advanced by the original GUI clock.
 let frozen=false,lastDelta=0;const advance=gui.advanceMotion.bind(gui);
 gui.advanceMotion=(...args)=>{if(!frozen){lastDelta=args[1];advance(...args);}};
 const samples=[];scroll.on('gui:viewport',()=>samples.push({offset:scroll.scrollY,delta:lastDelta}));
 engine.switchScene(scene).run();await wait(32);modal.hide();modal.animationMs=1200;await wait(8);
 const rect=value=>({...value}),point=value=>({x:value.x+value.width/2,y:value.y+value.height/2});
 const state=()=>{
  const rows=tree.visibleNodes.map(row=>({key:row.node.key,rect:rect(row.rowRect)})),parent=rows.find(row=>row.key==='a'),sibling=rows.find(row=>row.key==='b');
  const band=parent&&sibling?{x:parent.rect.x,y:parent.rect.y+parent.rect.height,width:parent.rect.width,height:sibling.rect.y-parent.rect.y-parent.rect.height}:null;
  return {tree:{rows,band,animating:tree.animating,expanded:tree.expandedKeys.has('a'),closingHit:band&&band.height>3?tree.getRowAt(band.x+100,band.y+2)?.node.key??null:null},select:{value:select.value,open:select.open,rect:rect(select.rect),popup:rect(select.popupRect),itemHeight:select.optionHeight},scroll:{rect:rect(scroll.rect),offset:scroll.scrollY,animating:scroll.animating,samples:[...samples]},modal:{open:modal.open,visible:modal.visible,progress:modal.progress,animating:modal.animating,rect:rect(modal.dialogRect),message:rect(modal.messageLabel.rect),close:point(modal.closeButton.rect)},underneath,closed,frozen};
 };
 window.motionProbe={
  state,
  async freeze(){frozen=true;await wait();await device.queue.onSubmittedWorkDone();return state();},
  thaw(){frozen=false;},
  points(){return {tree:{x:tree.rect.x+10,y:tree.rect.y+14},select:point(select.rect),scroll:point(scroll.rect),underlay:point(underlay.rect)};},
  showModal(){modal.show();},
  async finish(){await wait();await device.queue.onSubmittedWorkDone();const scoped=await device.popErrorScope();if(scoped)errors.push(scoped.message);finish({status:errors.length?'failed':'passed',errors,state:state(),backing:{width:canvas.width,height:canvas.height}});},
 };
 addEventListener('pagehide',()=>{engine.stop();scene.destroy();engine.destroy();},{once:true});canvas.dataset.ready='true';
}catch(error){finish({status:'failed',error:String(error.stack??error)});}
