import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,relative,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {rollup} from 'rollup';
import {haiyuePlugins} from '../../config/rollup.shared.js';
import {runChromeWebGpuFixture} from '../../scripts/webgpu-gate/chrome-runner.mjs';
import {decodePng} from '../../scripts/visual-regression/png.mjs';
import {validateGuiMotionPixels} from './gui-motion-native-pixels.mjs';

const root=fileURLToPath(new URL('../..',import.meta.url)),out=resolve(root,process.argv.find(arg=>arg.startsWith('--output-dir='))?.slice(13)??'artifacts/gui-motion/native-'+Date.now()),inside=relative(resolve(root,'artifacts'),out);
assert(inside&&!inside.startsWith('..')&&!isAbsolute(inside),'Output must stay within repository artifacts');mkdirSync(out,{recursive:true});
writeFileSync(resolve(out,'fixture.html'),'<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden}canvas{display:block;width:640px;height:480px}#result{display:none}</style><canvas width="640" height="480"></canvas><pre id="result"></pre><script type="module" src="./bundle.js"></script>');
const bundle=await rollup({input:resolve(root,'engine/test/gui-motion-native-fixture.mjs'),plugins:haiyuePlugins({resolveExtensions:['.js','.mjs'],typescriptPlugin:{name:'public-javascript-consumer'}})});
await bundle.write({file:resolve(out,'bundle.js'),format:'es'});const files=[...bundle.watchFiles,fileURLToPath(import.meta.url),resolve(root,'engine/test/gui-motion-native-pixels.mjs')];await bundle.close();
const sha=path=>createHash('sha256').update(readFileSync(path)).digest('hex'),fingerprints=Object.fromEntries(files.map(path=>[relative(root,path),sha(path)])),reports=[];
const cases=[{density:'modern',dpr:1,msaa:1},{density:'modern',dpr:2,msaa:4},{density:'legacy',dpr:1,msaa:4},{density:'legacy',dpr:2,msaa:1}];
for(const query of cases){
 const id=Object.values(query).join('-'),captures={};let report;
 try{
  report=await runChromeWebGpuFixture({root,fixture:relative(root,resolve(out,'fixture.html')).replaceAll('\\','/'),query,timeoutMs:60000,acceptedStatuses:['passed','failed'],visualCapture:{viewportWidth:640,viewportHeight:480},interact:async cdp=>{
   const evaluate=async expression=>{const reply=await cdp.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(reply.result?.exceptionDetails)throw Error(JSON.stringify(reply.result.exceptionDetails));return reply.result?.result?.value;};
   const until=async(expression,label)=>{for(let i=0;i<300;i++){if(await evaluate(expression))return;if(await evaluate("document.querySelector('#result')?.dataset.status==='failed'"))throw Error(await evaluate("document.querySelector('#result').textContent"));await new Promise(resolve=>setTimeout(resolve,25));}throw Error('Timed out: '+label);};
   const click=async point=>{await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',...point});for(const type of ['mousePressed','mouseReleased'])await cdp.call('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});};
   const capture=async name=>{
    const state=await evaluate('window.motionProbe.freeze()'),reply=await cdp.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false}),png=Buffer.from(reply.result.data,'base64');
    captures[name]={state,image:decodePng(png)};writeFileSync(resolve(out,id+'-'+name+'.png'),png);writeFileSync(resolve(out,id+'-'+name+'.json'),JSON.stringify(state,null,2)+'\n');return state;
   };
   const thaw=()=>evaluate('window.motionProbe.thaw()');
   await until("document.querySelector('canvas')?.dataset.ready==='true'",'fixture ready');const points=await evaluate('window.motionProbe.points()');
   await click(points.tree);await until('window.motionProbe.state().tree.band?.height>10','Tree expanding');await capture('tree-expand');await thaw();
   await until('!window.motionProbe.state().tree.animating','Tree expanded');let state=await capture('tree-expanded');assert.equal(state.tree.band.height,56);await thaw();
   await click(points.tree);await until('window.motionProbe.state().tree.band?.height<40','Tree collapsing');state=await capture('tree-collapse');assert.equal(state.tree.closingHit,null);await thaw();
   await until('!window.motionProbe.state().tree.animating','Tree collapsed');state=await capture('tree-collapsed');assert.deepEqual(state.tree.rows.map(row=>row.key),['a','b']);await thaw();
   await click(points.select);await until('window.motionProbe.state().select.open','Select open');state=await evaluate('window.motionProbe.state()');
   const item=index=>({x:state.select.popup.x+state.select.popup.width-28,y:state.select.popup.y+state.select.itemHeight*(index+0.5)});
   await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',...item(1)});await capture('select-hover');await thaw();
   await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',...item(2)});await capture('select-disabled');await thaw();
   await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:610,y:450});state=await capture('select-leave');assert.equal(state.select.value,'one');await thaw();await click(points.select);
   await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',...points.scroll});await cdp.call('Input.dispatchMouseEvent',{type:'mouseWheel',...points.scroll,deltaX:0,deltaY:120});
   await until('window.motionProbe.state().scroll.offset>0','wheel started');await until('!window.motionProbe.state().scroll.animating','wheel settled');state=await capture('wheel-settled');
   assert.equal(state.scroll.offset,120);const samples=state.scroll.samples.filter(sample=>sample.offset>0),velocities=samples.map((sample,i)=>(sample.offset-(samples[i-1]?.offset??0))/sample.delta);
   assert(samples.length>=6,'native wheel has multiple interpolated frames');assert(samples[0].offset<100,'native wheel did not jump to target');assert(samples.every((sample,i)=>!i||sample.offset>samples[i-1].offset));
   const n=Math.max(1,Math.floor(velocities.length/3)),mean=values=>values.reduce((a,b)=>a+b,0)/values.length;
   assert(mean(velocities.slice(-n))<mean(velocities.slice(0,n))*0.5,'wheel velocity decreases');await thaw();
   await evaluate('window.motionProbe.showModal()');await until('window.motionProbe.state().modal.progress>0.25','modal entering');await capture('modal-enter');await thaw();
   await until('!window.motionProbe.state().modal.animating','modal fully open');state=await capture('modal-full');assert.equal(state.modal.progress,1);await thaw();
   await click(state.modal.close);await until('window.motionProbe.state().modal.progress<0.8','modal leaving');state=await capture('modal-leave');assert(!state.modal.open&&state.modal.visible);
   await click(points.underlay);await click(state.modal.close);state=await evaluate('window.motionProbe.freeze()');assert.equal(state.underneath,0,'closing modal shields input');assert.equal(state.closed,1,'close callback once');await thaw();
   await until('!window.motionProbe.state().modal.visible','modal closed');await capture('modal-closed');await evaluate('window.motionProbe.finish()');
  }});
  assert.equal(report.status,'passed',JSON.stringify(report));const errors=validateGuiMotionPixels(captures);report.pixelErrors=errors;assert.deepEqual(errors,[]);
  const served=report.httpProvenance?.files??[];assert(served.length&&served.every(file=>sha(resolve(root,file.sourcePath))===file.sha256),'served-byte provenance mismatch');
 }catch(error){report={...report,status:'failed',error:String(error.stack??error)};}
 if(report.visualCapture)delete report.visualCapture.pngBase64;
 writeFileSync(resolve(out,id+'.json'),JSON.stringify(report,null,2)+'\n');reports.push({id,status:report.status,error:report.error,captures:Object.keys(captures).length});console.log(JSON.stringify(reports.at(-1)));if(report.status!=='passed')break;
}
const changed=files.filter(path=>sha(path)!==fingerprints[relative(root,path)]),status=reports.length===cases.length&&reports.every(value=>value.status==='passed')&&!changed.length?'passed':'failed';
writeFileSync(resolve(out,'summary.json'),JSON.stringify({status,kind:'native-WebGPU-correctness',formalPerformance:false,fingerprints,changed,reports},null,2)+'\n');if(status!=='passed')process.exitCode=1;
