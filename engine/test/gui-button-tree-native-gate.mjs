import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,relative,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {rollup} from 'rollup';
import {haiyuePlugins} from '../../config/rollup.shared.js';
import {runChromeWebGpuFixture} from '../../scripts/webgpu-gate/chrome-runner.mjs';
import {decodePng} from '../../scripts/visual-regression/png.mjs';
import {validateButtonTreePixels} from './gui-button-tree-native-pixels.mjs';
const root=fileURLToPath(new URL('../..',import.meta.url)),out=resolve(root,process.argv.find(arg=>arg.startsWith('--output-dir='))?.slice(13)??'artifacts/gui-button-tree/native-'+Date.now()),inside=relative(resolve(root,'artifacts'),out);
assert(inside&&!inside.startsWith('..')&&!isAbsolute(inside),'Output must stay within repository artifacts');mkdirSync(out,{recursive:true});
writeFileSync(resolve(out,'fixture.html'),'<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden}canvas{display:block;width:640px;height:360px}#result{display:none}</style><canvas width="640" height="360"></canvas><pre id="result"></pre><script type="module" src="./bundle.js"></script>');
const bundle=await rollup({input:resolve(root,'engine/test/gui-button-tree-native-fixture.mjs'),plugins:haiyuePlugins({resolveExtensions:['.js','.mjs'],typescriptPlugin:{name:'public-javascript-consumer'}})});
await bundle.write({file:resolve(out,'bundle.js'),format:'es'});const files=bundle.watchFiles;await bundle.close();
const sha=path=>createHash('sha256').update(readFileSync(path)).digest('hex'),fingerprints=Object.fromEntries(files.map(path=>[relative(root,path),sha(path)])),reports=[];
const cases=[...['legacy','modern'].flatMap(density=>[1,4].map(msaa=>({density,msaa,dpr:1,phase:'pointer'}))),...[1.25,2].map(dpr=>({density:'modern',msaa:4,dpr,phase:'pointer'})),...[1,2].map(dpr=>({density:'modern',msaa:4,dpr,phase:'keyboard'}))];
for(const query of cases){
  const id=Object.values(query).join('-');let report;
  try{report=await runChromeWebGpuFixture({root,fixture:relative(root,resolve(out,'fixture.html')).replaceAll('\\','/'),query,timeoutMs:60000,acceptedStatuses:['passed','failed'],visualCapture:{viewportWidth:640,viewportHeight:360},interact:async cdp=>{
    const evaluate=async expression=>{const reply=await cdp.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(reply.result?.exceptionDetails)throw Error(JSON.stringify(reply.result.exceptionDetails));return reply.result?.result?.value;};
    let ready=false;for(let i=0;i<300;i++){if(await evaluate("document.querySelector('canvas')?.dataset.ready==='true'")){ready=true;break;}if(await evaluate("document.querySelector('#result')?.dataset.status==='failed'"))return;await new Promise(resolve=>setTimeout(resolve,100));}assert(ready,'Native fixture did not become ready');
    for(const type of ['mousePressed','mouseReleased'])await cdp.call('Input.dispatchMouseEvent',{type,x:400,y:60,button:'left',clickCount:1});
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    if(query.phase==='keyboard')for(const modifiers of [0,8])for(const type of ['keyDown','keyUp'])await cdp.call('Input.dispatchKeyEvent',{type,key:'Tab',code:'Tab',modifiers});
    await evaluate('window.probe.finish()');
  }});}catch(error){report={status:'failed',error:String(error.stack??error)};}
  if(report.visualCapture?.pngBase64){const png=Buffer.from(report.visualCapture.pngBase64,'base64');writeFileSync(resolve(out,id+'.png'),png);report.pixelErrors=validateButtonTreePixels(decodePng(png),report);if(report.pixelErrors.length){report.status='failed';report.error=report.pixelErrors.join('; ');}delete report.visualCapture.pngBase64;}else{report.status='failed';report.error??='Native screenshot missing';}
  const served=report.httpProvenance?.files??[];if(!served.length||served.some(file=>sha(resolve(root,file.sourcePath))!==file.sha256)){report.status='failed';report.error??='Served-byte provenance mismatch';}
  writeFileSync(resolve(out,id+'.json'),JSON.stringify(report,null,2)+'\n');reports.push({id,status:report.status,error:report.error});console.log(JSON.stringify(reports.at(-1)));if(report.status!=='passed')break;
}
const changed=files.filter(path=>sha(path)!==fingerprints[relative(root,path)]),status=reports.length===cases.length&&reports.every(value=>value.status==='passed')&&!changed.length?'passed':'failed';writeFileSync(resolve(out,'summary.json'),JSON.stringify({status,fingerprints,changed,reports},null,2)+'\n');if(status!=='passed')process.exitCode=1;
