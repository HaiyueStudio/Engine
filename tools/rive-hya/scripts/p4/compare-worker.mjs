import {readFile,writeFile,mkdtemp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {convert,sha256} from '../conversion.mjs';
import {corpus} from '../capability-scan.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';

const [editor,engine,repo,id]=process.argv.slice(2);
const asset=corpus.find(a=>a.id===id);
assert(asset);
const bytes=await readFile(join(repo,new URL(asset.source).pathname.split('/').slice(4).join('/')));
assert.equal(sha256(bytes),asset.sha256);
const selection=Object.fromEntries(Object.entries(asset.selection).filter(([,v])=>v!=null));
const {runChromeWebGpuFixture}=await import(pathToFileURL(resolve(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const root=await mkdtemp(resolve('artifacts/worker-diff-'));
console.log(root);
await writeFile(join(root,'input.riv'),bytes);
await writeFile(join(root,'index.html'),'<pre id="result"></pre><script type="module" src="./capture.mjs"></script>');
await writeFile(join(root,'capture.mjs'),`
  const worker=new Worker('./dist/rive-worker.js',{type:'module'});
  const output=document.querySelector('#result');
  worker.onmessage=({data})=>{
    if(data.error){output.textContent=data.error;output.dataset.status='failed';return;}
    let s='';
    for(let i=0;i<data.value.length;i+=32768)s+=String.fromCharCode(...data.value.subarray(i,i+32768));
    output.textContent=JSON.stringify({archive:btoa(s)});
    output.dataset.status='captured';worker.terminate();
  };
  worker.postMessage({file:new File([await (await fetch('./input.riv')).blob()],'input.riv'),selection:${JSON.stringify(selection)}});
`);
const captured=await runChromeWebGpuFixture({root,fixture:'index.html',mounts:[{prefix:'/dist',directory:resolve(editor,'AnimationEditor/dist')}],
  acceptedStatuses:['captured'],timeoutMs:240000});
const worker=Buffer.from(captured.archive,'base64');
const node=(await convert(bytes,selection,'NOASSERTION','2.57.1','candidate')).packageBytes;
for(const [name,raw] of Object.entries({worker,node})){
  await writeFile(join(root,name+'.hyapack'),raw);
  console.log(name,raw.length,sha256(raw));
}
const entries=b=>new Map(decodeRiveHyaArchive(b,RIVE_CONVERSION_HARD_LIMITS).map(f=>[f.path,f.bytes]));
const left=entries(worker),right=entries(node);
assert.deepEqual([...left.keys()],[...right.keys()]);
const changed=[];
for(const [file,a] of left){
  const b=right.get(file);
  if(sha256(a)===sha256(b))continue;
  const at=a.findIndex((v,i)=>v!==b[i]);
  const first=bytes=>new TextDecoder().decode(bytes.slice(Math.max(0,at-45),at+70));
  changed.push({file,at,bytes:[a.length,b.length],...(file.endsWith('.json')&&{left:first(a),right:first(b)})});
}
console.log(changed.slice(0,10));
if(changed.length)process.exitCode=1;
