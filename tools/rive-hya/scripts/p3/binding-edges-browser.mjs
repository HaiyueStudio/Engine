import {referenceBoards} from './binding-edge-boards.mjs';
import {captureSDK} from './sdk.js';
import {captureOfficial} from './official.mjs';
rive.RuntimeLoader.setWasmUrl('./rive.wasm');
rive.RuntimeLoader.setWasmFallbackUrl(null);
const output=document.querySelector('#result'), rows={};
for (const [directory,changes] of Object.entries({
  solo_nested_layout_switch:[{index:1},{index:0}],
  solo_index_test:[1,2,3,-1,-0.5,-0.49,0.5,1.5,0].map(index=>({index})),
  layout_solos:[{states:5},{states:9},{states:0}],
  data_bind_solo:[{},{},{},{str:'rect-2'},{str:'unknown'},{str:'rect-1'}],
  collapsable_data_binding:[{soloIndex:1},{soloIndex:0}],
  collapsed_nested_databind:[{feed:25},{soloIndex:1},{},{feed:41},{},{soloIndex:0},{feed:63},{}],
  layout_animation_component_list:[{listItemCount:1.75},{listItemCount:4}],
  transition_index_condition:[{comparer:0},{comparer:2}],
  databind_artboard:[{ab:3},{ab:1}],
  image_fit_alignment_2:[{imageProperty:2},{imageProperty:0}],
  viewmodel_based_condition:[{string_condition:'blue',color_condition:[1,1,0,1],img_condition:1},
    {string_condition:'green',color_condition:[0,1,0,1],img_condition:2}],
  pause_nested_artboard:[{inactive:true},{inactive:false}],
  format_number_with_commas:[{num1:1234567.5},{num1:-4321}],
  data_viz_demo:[{},{}],
  color_passthrough_test:[{red:224,green:65,blue:27,opacity:255},{red:0,green:0,blue:0,opacity:127}],
  focusable_element:[{},{}],pointer_exit:[{},{}],stateful_keyed_trigger:[{},{}],
  image_binding_with_listener:[{},{}],
  interpolation_zero_duration:[{interpValue:0,objectX:100},{interpValue:0,objectX:130}],
  computed_root_transform:[{},{}]
})) {
  try {
    const steps=[{},...changes].map((values,i)=>({id:String(i),dt:directory==='data_bind_solo'?[0,.35,.30,.36,.02,.02,.02][i]:i?1/60:0,dpr:1,
      viewport:[256,256],actions:[],values,
      input:directory==='image_binding_with_listener' && i ? [{kind:i===1?'pointer-down':'pointer-up',point:[237,237],pointerId:1,button:0,consumed:false}] :
        directory==='pointer_exit' && i ? [{kind:'pointer-move',point:i===1?[150,120]:[5,5],pointerId:1,button:0,consumed:false}] : []}));
    const pixels=[];
    // Canvas2D exposes straight RGBA, the SDK target stores premultiplied color.
    // Use the same representation as p1/browser.mjs, retaining all 256 x 256 pixels.
    const rgba=(bytes,w,h,kind,format='straight-rgba')=>{
      if(w!==256 || h!==256 || bytes.length!==w*h*4) throw Error('Unexpected RGBA dimensions');
      const copy=new Uint8Array(bytes);
      const bgra=format.startsWith('bgra');
      for(let i=0;i<copy.length;i+=4){
        const factor=format==='straight-rgba'?bytes[i+3]/255:1;
        copy[i]=Math.round(bytes[i+(bgra?2:0)]*factor);
        copy[i+1]=Math.round(bytes[i+1]*factor);
        copy[i+2]=Math.round(bytes[i+(bgra?0:2)]*factor);
      }
      return copy;
    };
    const measure=async (...args)=>{
      const bytes=rgba(...args);
      pixels.push(bytes);
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))
      .map(x=>x.toString(16).padStart(2,'0')).join('');
    };
    const {leases,cacheEntries,errors,observations}=await captureSDK({directory,id:directory,
      properties:directory==='collapsed_nested_databind'?['neckY','deepY','echo','feed']:directory==='data_bind_solo'?['str','num']:[],
      indexProbe:directory==='format_number_with_commas',inspect:true},steps,measure);
    rows[directory]={leases,cacheEntries,errors,frames:observations.map(o=>({
      hash:o.image,values:o.values,labels:o.labels,states:o.trace?.machines?.flatMap(m=>m.layers.map(l=>l.stateId))
    }))};
    if(Object.hasOwn(referenceBoards,directory)) {
      const selection={artboard:referenceBoards[directory],stateMachine:'State Machine 1'};
      const ref=await captureOfficial({directory,id:directory,properties:[],selection},steps,rgba);
      if(ref.error||ref.errors.length||ref.observations.length!==steps.length) throw Error(JSON.stringify([ref.error,ref.errors]));
      rows[directory].reference=ref.observations.map((frame,i)=>{
        let max=0,failed=0,alphaFailed=0,gridFailed=0,failedPixels=0,interiorPixels=0;
        const actual=pixels[i];
        if (actual.length!==frame.image.length) throw Error('RGBA length mismatch');
        for(let j=0;j<actual.length;j++) {
          const delta=Math.abs(frame.image[j]-actual[j]);
          max=Math.max(max,delta);
          if(delta>2){
            failed++;
            if(j%4===3)alphaFailed++;
            if(((j>>2)&3)===2 && ((j>>10)&3)===2)gridFailed++;
          }
        }
        // Classify failures without masking any edge pixel in the acceptance check.
        const differs=(a,b,p,q)=>[0,1,2,3].some(c=>Math.abs(a[p+c]-b[q+c])>2);
        for(let p=0;p<actual.length;p+=4){
          if(!differs(actual,frame.image,p,p))continue;
          failedPixels++;
          const x=(p>>2)&255,y=p>>10;
          if(x>0 && x<255 && y>0 && y<255 && [actual,frame.image].every(data=>
            [-4,4,-1024,1024].every(offset=>!differs(data,data,p,p+offset)))) interiorPixels++;
        }
        return {max,failed,failedPixels,interiorPixels,alphaFailed,gridFailed};
      });
    }
  } catch(e) {rows[directory]={error:e.message,stack:e.stack?.slice(0,500)};}
}
output.textContent=JSON.stringify({rows});
output.dataset.status='captured';
