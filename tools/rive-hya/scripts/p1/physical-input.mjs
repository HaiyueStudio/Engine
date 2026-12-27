import {createServer} from 'node:http';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {randomUUID} from 'node:crypto';
import {convert,sha256} from '../conversion.mjs';
import {prepareBrowser} from '../p0/browser-kit.mjs';
import {buildPlayerPreview} from '../p2/player-preview.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {editableField} from '../../test/fixtures/editable-field.mjs';

const root=resolve(import.meta.dirname,'../..');
const {values,positionals}=parseArgs({allowPositionals:true,options:{
  check:{type:'boolean'},smoke:{type:'boolean'}
}});
if(positionals.length>1 || (values.check && values.smoke))
  throw Error('Usage: node scripts/p1/physical-input.mjs [engine-directory] [--smoke | --check]');
const engine=resolve(positionals[0]??join(root,'../../../Engine'));
await mkdir(join(root,'artifacts'),{recursive:true});
const temp=await mkdtemp(join(root,'artifacts/physical-preview-'));
try{
  const preview=await buildPlayerPreview(engine,temp,{includeSampler:true});
  const identity=await prepareBrowser(temp,engine,'2.57.1',preview);
  const font=await readFile(join(engine,'examples/hya-production/scene-sans.otf'));
  const result=await convert(editableField(false,true,font),{artboard:'Editor',stateMachine:'Input'},'MIT','2.57.1','candidate');
  const routes=new Map([
    ['/',['text/html; charset=utf-8',await readFile(new URL('./physical-input.html',import.meta.url))]],
    ['/sdk.js',['text/javascript',await readFile(join(temp,'sdk.js'))]]
  ]);
  for(const entry of decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS)){
    routes.set('/fixture/'+entry.path,['application/octet-stream',entry.bytes]);
  }
  if(values.smoke){
    for(const [url,[,bytes]] of routes) {
      if(!url.startsWith('/fixture/'))continue;
      const file=join(temp,url.slice(1));await mkdir(dirname(file),{recursive:true});await writeFile(file,bytes);
    }
    await writeFile(join(temp,'smoke.html'),await readFile(new URL('./physical-input-smoke.html',import.meta.url)));
    const {runChromeWebGpuFixture}=await import(pathToFileURL(join(engine,'scripts/webgpu-gate/chrome-runner.mjs')).href);
    console.log(await runChromeWebGpuFixture({root:temp,fixture:'smoke.html',timeoutMs:60000}));
  }else if(values.check)console.log('Prepared candidate, sampler, font and input fixture.',sha256(result.packageBytes));
  else await serve(routes,{player:identity.playerPreview.sha256,sampler:identity.playerPreview.samplerSha256,fixture:sha256(result.packageBytes)});
}finally{await rm(temp,{recursive:true,force:true});}

async function serve(routes,identity){
  const dir=join(root,'artifacts/physical-input');
  await mkdir(dir,{recursive:true});
  const nonce=randomUUID(),checks=['compositionStart','compositionCommit','cancelKeptText','keyboardFocus','padNext','padReturn','standardButton','candidateFollowed'];
  let origin='';
  const server=createServer(async(req,res)=>{
    try{
      if(req.method==='GET' && routes.has(req.url)){
        const [type,data]=routes.get(req.url);
        res.writeHead(200,{'content-type':type,'cache-control':'no-store'}).end(data);
      }else if(req.method==='GET' && req.url==='/session'){
        res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({nonce}));
      }else if(req.method==='POST' && req.url==='/record/'+nonce && req.headers.origin===origin){
        let body='';
        for await(const chunk of req){body+=chunk;if(body.length>2048)throw Error('Record too large');}
        const input=JSON.parse(body);
        if(!checks.every(key=>typeof input[key]==='boolean'))throw Error('Incomplete record schema');
        const observed=Object.fromEntries(checks.map(key=>[key,input[key]]));
        const status=checks.every(key=>observed[key])?'passed':'incomplete';
        const path=join(dir,Date.now()+'-'+nonce+'.json');
        await writeFile(path,JSON.stringify({status,identity,observed},null,2),{flag:'wx'});
        res.writeHead(200,{'content-type':'text/plain; charset=utf-8'}).end(status);
        console.log(status,path);
        server.close();
      }else res.writeHead(404).end();
    }catch(error){res.writeHead(400).end(String(error.message));}
  });
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  origin='http://127.0.0.1:'+server.address().port;
  console.log('请在 Chrome 打开 '+origin+' ，完成后保存本轮记录。');
  const close=()=>server.close();
  process.once('SIGINT',close);
  try{await new Promise(ok=>server.once('close',ok));}finally{process.off('SIGINT',close);}
}
