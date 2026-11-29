import {HaiyueEngine,Entity} from '@haiyue/engine';
import {GuiRoot,GuiElement,GuiButton,GuiInput,GuiCheckbox,GuiRadio,GuiSwitch,GuiSlider,GuiSelect,GuiTree,GuiScrollView,GuiNineSlice,GuiModal,GuiSystem} from '@haiyue/engine/gui';
import {attachGuiLayout} from '@haiyue/extensions/gui-layout';
import {GuiDropdown} from '@haiyue/extensions/gui-overlays';
import {GuiDatePicker} from '@haiyue/extensions/gui-pickers';
const query=new URLSearchParams(location.search),canvas=document.querySelector('canvas'),output=document.querySelector('#result'),frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const finish=value=>{output.textContent=JSON.stringify(value);output.dataset.status=value.status;};
const controls={GuiElement,GuiButton,GuiInput,GuiCheckbox,GuiRadio,GuiSwitch,GuiSlider,GuiSelect,GuiTree,GuiScrollView,GuiNineSlice};
const control=query.get('control'),phase=query.get('phase'),engine=new HaiyueEngine({canvas,devicePixelRatio:Number(query.get('dpr')??1),msaaSamples:4,timestampQuery:false,renderProfile:'simple'});
try{
  await engine.init();const errors=[],device=engine.device;device.addEventListener('uncapturederror',event=>errors.push(event.error.message));device.pushErrorScope('validation');
  const root=new GuiRoot({theme:{density:query.get('density')==='legacy'?undefined:'comfortable',colors:{surface:'#ffffff',primary:'#2457d6',focus:'#2457d6',text:'#17212f',textMuted:'#17212f',border:'#17212f'}}});
  root.add(new GuiElement({width:640,height:480,style:{backgroundColor:'#f6f8fb'}}));
  const scene=engine.createScene({name:'GUI focus modality pixels',camera:{type:'2d',camera2D:{designWidth:640,designHeight:480,viewportMode:'fixed'}},render2D:false,render3D:false,gui:false}),gui=new GuiSystem(engine,{roots:new Set([root])}),releases=[];
  let trigger,contains;
  const skin={focusWidth:3,focusColor:'#e000d0'},common={x:60,y:40,width:200,height:40,focus:{mode:'all'},style:skin};
  if(control==='Dropdown'||control==='DatePicker'){
    const layout=attachGuiLayout(root);releases.push(()=>layout.dispose());
    if(control==='Dropdown'){
      trigger=root.add(new GuiButton({...common,text:'Open menu'}));
      const dropdown=new GuiDropdown({root,focusManager:gui.focus,anchor:trigger,items:[{key:'first',label:'First item'}],width:240,height:90});
      dropdown.menu.buttons[0].setStyle(skin);contains=element=>dropdown.menu.buttons.includes(element);releases.push(()=>dropdown.dispose());
    }else{
      const picker=new GuiDatePicker({root,focusManager:gui.focus,value:'2026-11-15',month:'2026-11',...common});root.add(picker.element);trigger=picker.trigger;
      for(const day of picker.days)day.setStyle(skin);contains=element=>picker.days.includes(element);releases.push(()=>picker.dispose());
    }
  }else if(control==='Modal'){
    trigger=root.add(new GuiButton({...common,text:'Open dialog'}));
    const modal=root.add(new GuiModal({width:300,height:190}));for(const button of [modal.closeButton,modal.confirmButton,modal.cancelButton])button.setStyle(skin);
    trigger.onClick=()=>modal.show();contains=element=>!!modal.findById(element.id);
  }else{
    const options=control==='GuiSelect'?{options:[{label:'One',value:'one'}]}:control==='GuiTree'?{nodes:[{key:'one',label:'One'}]}:control==='GuiNineSlice'?{sourceWidth:12,sourceHeight:12,cuts:[2,2,2,2]}:{};
    trigger=root.add(new controls[control]({...common,...options}));contains=element=>element===trigger;
  }
  root.add(new GuiButton({x:360,y:40,width:180,height:40,text:'Next control'}));
  scene.add(new Entity().add(root)).addSystem(gui);engine.switchScene(scene).run();
  const wait=async(count=4)=>{for(let i=0;i<count;i++)await frame();};await wait(16);
  window.focusProbe={point:()=>({x:trigger.rect.x+20,y:trigger.rect.y+15}),async finish(){
    await wait();const target=gui.focus.focused;if(!target||!target.focused||!contains(target))throw Error('Native interaction did not focus the intended '+control);
    await device.queue.onSubmittedWorkDone();const scoped=await device.popErrorScope();if(scoped)errors.push(scoped.message);
    finish({status:errors.length?'failed':'passed',control,phase,focus:{...target.rect},errors,backing:{width:canvas.width,height:canvas.height}});
  }};
  addEventListener('pagehide',()=>{for(const release of releases.reverse())release();engine.stop();scene.destroy();engine.destroy();},{once:true});canvas.dataset.ready='true';
}catch(error){finish({status:'failed',control,phase,error:String(error.stack??error)});}
