import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';
import { readFile,writeFile,mkdir,mkdtemp,rm } from 'node:fs/promises';
import { tmpdir,release } from 'node:os';
import { resolve,join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { verifyKit,sha } from './identity.mjs';
import { analyze } from './rows.mjs';
import { runChromeWebGpuFixture } from './runner/chrome-runner.mjs';

const [slot,kitSha,output,sourceRoot]=process.argv.slice(2);
assert(['a','b'].includes(slot) && output,'Usage: node device.mjs a|b <kit SHA-256> <new output folder> [rive-runtime]');
assert(process.platform==='win32' && parseInt(release())>=10 && parseInt(process.versions.node)>=22);
const root=fileURLToPath(new URL('.',import.meta.url)),site=join(root,'site');
const manifest=await verifyKit(root,kitSha);
const plan=JSON.parse(await readFile(join(root,'plan.json')));
const sys=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
  "$ErrorActionPreference='Stop'; $m=Get-CimInstance Win32_ComputerSystem; $id=(Get-CimInstance Win32_ComputerSystemProduct).UUID; @{uuid=$id; manufacturer=$m.Manufacturer; model=$m.Model; gpu=@((Get-CimInstance Win32_VideoController).Name)} | ConvertTo-Json -Compress"],{encoding:'utf8',windowsHide:true}).replace(/^\uFEFF/,''));
assert(/^[0-9a-f-]{36}$/i.test(sys.uuid) && !/^(0|-)+$|^(f|-)+$/i.test(sys.uuid),'Missing hardware UUID');
assert(!/virtual machine|vmware|virtualbox|qemu|kvm|xen/i.test(sys.manufacturer+' '+sys.model),'Virtual machine');
const machine={machineId:sha(sys.uuid.toLowerCase()),manufacturer:sys.manufacturer,model:sys.model,gpu:sys.gpu,windowsBuild:release()};
const dst=resolve(output);
await mkdir(dst);
const temp=await mkdtemp(join(tmpdir(),'rive-p4-inputs-'));
const rows=[];
const json=(path,value)=>writeFile(path,JSON.stringify(value,null,2)+'\n');
const state=()=>json(join(dst,'device.json'),{kind:'rive-p4-device-run@1',revision:manifest.revision,kitSha,slot,machine,rows});
async function acquire(item) {
  let bytes;
  if(sourceRoot) bytes=await readFile(join(sourceRoot,item.relativePath));
  else {
    const response=await fetch(item.source,{redirect:'error',signal:AbortSignal.timeout(120000)});
    assert(response.ok,'Source download failed: '+response.status);bytes=Buffer.from(await response.arrayBuffer());
  }
  assert.equal(bytes.length,item.bytes);assert.equal(sha(bytes),item.sha256);
  await writeFile(join(temp,item.id+'.riv'),bytes);
}
function browserPath(browser) {
  const suffix=browser==='chrome'?'Google/Chrome/Application/chrome.exe':'Microsoft/Edge/Application/msedge.exe';
  return [process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean).map(p=>join(p,suffix)).find(existsSync);
}
function energyMeter() {
  // Retain timestamped power samples; unsupported devices leave energy unmeasured.
  const samples=[];
  const child=spawn('nvidia-smi',['--query-gpu=uuid,power.draw','--format=csv,noheader,nounits','--loop-ms=250'],{stdio:['ignore','pipe','ignore'],windowsHide:true});
  const closed=new Promise(ok=>{child.once('error',ok);child.once('close',ok);});
  createInterface({input:child.stdout}).on('line',line=>{
    const [id,watts]=line.split(',').map(v=>v.trim());
    if(id?.startsWith('GPU-') && watts && Number.isFinite(+watts)) samples.push({ms:performance.now(),id:sha(id),watts:+watts});
  });
  return async()=>{child.kill();await closed;
    const single=new Set(samples.map(s=>s.id)).size===1;
    const mj=single && samples.length>=2?samples.slice(1).reduce((n,s,i)=>n+(s.watts+samples[i].watts)*0.5*(s.ms-samples[i].ms),0):null;
    return {source:'nvidia-smi discrete GPU board power, whole browser capture',energyMj:mj,samples};
  };
}

try {
  await state();
  for(const item of manifest.assets) await acquire(item);
  for(const browser of ['chrome','edge']) {
    const binary=browserPath(browser);
    for(const item of manifest.assets) {
      const id=item.id,key=browser+'-'+id;
      const row={browser,id,files:{},failures:[]};rows.push(row);
      const record=async(name,bytes)=>{const path=key+'-'+name+'.json.gz';const raw=gzipSync(Buffer.from(JSON.stringify(bytes)));await writeFile(join(dst,path),raw);row.files[name]={path,sha256:sha(raw)};};
      if(!binary){row.failures.push('Browser unavailable');await state();continue;}
      const common={root:site,browserPath:binary,mounts:[{prefix:'/inputs',directory:temp}],timeoutMs:240000,acceptedStatuses:['captured']};
      try {
        const asset=JSON.parse(await readFile(join(site,'cases',id,'asset.json')));
        const capture=await runChromeWebGpuFixture({...common,fixture:'index.html',query:{case:id}});
        await record('replays',capture);
        const platform=capture.browserEvidence;
        assert(platform.nativeBackend && (browser==='edge'?/Edg\//:/Chrome\//).test(platform.userAgent) && !(browser==='chrome' && /Edg\//.test(platform.userAgent)),'Observed browser or GPU backend mismatch');
        assert(capture.environment.vendor && !/swiftshader|llvmpipe|software|warp/i.test(JSON.stringify(capture.environment)),'Hardware adapter not confirmed');
        row.replay=analyze(capture,asset,plan);
      } catch(error){row.failures.push('replays: '+error.message.slice(0,1200));}
      console.log(key,'pixels',row.replay?.pixelPassed,'/',row.replay?.expected);
      for(const owner of ['official','sdk']){
        let stop;
        try {
          stop=energyMeter();
          const sample=await runChromeWebGpuFixture({...common,fixture:'performance.html',query:{case:id,owner}});
          sample.energy=await stop(); stop=null;
          await record(owner,sample);
          assert.equal(sample.owner,owner);
          assert.equal(sample.error,undefined);
          assert.equal(sample.actualWarmup,plan.measurement.warmupIterations);
          assert.equal(sample.frames.length,plan.measurement.frameSampleCount);
          assert.equal(sample.gpuSamples,plan.measurement.measuredIterations);
          assert.deepEqual(sample.errors,[]);
          assert.deepEqual(sample.missing,[]);
          assert(sample.energy.energyMj>0,'Physical GPU energy missing');
          if(owner==='sdk') {
            assert.equal(sample.leases,0);assert.equal(sample.cacheEntries,0);
            assert(!sample.network.some(e=>/\.riv$|\/rive\.(wasm|js)$/.test(e.path)),'Rive dependency in HYA playback');
          }
        }catch(error){row.failures.push(owner+': '+error.message.slice(0,1200));}
        finally {if(stop)await stop();}
      }
      await state();
    }
  }
  await verifyKit(root,kitSha);
  // This stage preserves observations. Only the formal trace validator can admit a row.
  await writeFile(join(dst,'finished.json'),JSON.stringify({deviceSha256:sha(await readFile(join(dst,'device.json'))),records:rows.length}));
}finally{await rm(temp,{recursive:true,force:true});}
console.log('Device evidence:',dst);
if(rows.length!==16 || rows.some(r=>r.failures.length || r.replay?.pixelPassed!==r.replay?.expected || Object.values(r.replay?.channels??{}).some(c=>c.status!=='matched-observations'))) process.exitCode=1;
