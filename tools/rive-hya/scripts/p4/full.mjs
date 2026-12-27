import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { inspectSurfaces } from './surfaces.mjs';

const [kitArg,digest,dirArg,sourceRoot] = process.argv.slice(2);
assert(dirArg,'Usage: full.mjs <verified kit> <kit SHA-256> <finished device directory> [rive-runtime]');
const kit=resolve(kitArg), dir=resolve(dirArg);
const {verifyKit,sha}=await import(pathToFileURL(join(kit,'identity.mjs')));
const manifest=await verifyKit(kit,digest);
const {compareRiveRgba}=await import(pathToFileURL(join(kit,'oracle/rive-oracle-channel-contract.mjs')));
const runBytes=await readFile(join(dir,'device.json')), run=JSON.parse(runBytes);
const uuid=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
  "(Get-CimInstance Win32_ComputerSystemProduct -ErrorAction Stop).UUID"],{encoding:'utf8',windowsHide:true}).trim();
assert.equal(sha(uuid.toLowerCase()),run.machine.machineId,'Full surfaces must be acquired on the original physical device');
assert.equal(run.kitSha,digest); assert.equal(run.revision,manifest.revision);
assert.equal(JSON.parse(await readFile(join(dir,'finished.json'))).deviceSha256,sha(runBytes));
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(kit,'runner/chrome-runner.mjs')));
const rawDir=join(dir,'surfaces'); await mkdir(rawDir);
const temp=await mkdtemp(join(tmpdir(),'rive-p4-surfaces-')), rows=[];
try {
  await mkdir(join(temp,'inputs'));
  const site=join(kit,'site');
  for(const name of ['official.mjs','sdk.js','render-panels.mjs','rive.js','rive.wasm'])
    await copyFile(join(site,name),join(temp,name));
  // Earlier device kits have a self-contained official.mjs.
  try { await copyFile(join(site,'load-file.mjs'),join(temp,'load-file.mjs')); } catch (e) { if (e.code!=='ENOENT') throw e; }
  await copyFile(new URL('./full-browser.mjs',import.meta.url),join(temp,'full-browser.mjs'));
  await writeFile(join(temp,'index.html'),'<meta charset="utf-8"><pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./full-browser.mjs"></script>');
  for(const previous of run.rows){
    const {id,browser}=previous, row={id,browser}; rows.push(row);
    if(!previous.replay?.compared){row.status='no-paired-observations';continue;}
    try {
      const asset=manifest.assets.find(a=>a.id===id);
      const sourceFile=join(temp,'inputs',id+'.riv');
      if (!existsSync(sourceFile)){
        let bytes;
        if (sourceRoot) bytes=await readFile(join(sourceRoot,asset.relativePath));
        else {const response=await fetch(asset.source,{redirect:'error',signal:AbortSignal.timeout(120000)});
          assert(response.ok);bytes=Buffer.from(await response.arrayBuffer());}
        assert.equal(sha(bytes),asset.sha256);
        await writeFile(sourceFile,bytes);
      }
      const exe=browser==='chrome'?'Google/Chrome/Application/chrome.exe':'Microsoft/Edge/Application/msedge.exe';
      const binary=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
        .filter(Boolean).map(d=>join(d,exe)).find(existsSync);
      assert(binary,'Browser missing');
      const raw=await runChromeWebGpuFixture({root:temp,browserPath:binary,fixture:'index.html',
        mounts:[{prefix:'/cases',directory:join(site,'cases')}],query:{case:id},timeoutMs:240000,acceptedStatuses:['captured']});
      assert.equal(raw.browserEvidence.product,previous.replay.browser.product);
      assert.equal(raw.browserEvidence.nativeBackend,true);
      const bytes=gzipSync(Buffer.from(JSON.stringify(raw))), file=browser+'-'+id+'.json.gz';
      await writeFile(join(rawDir,file),bytes);
      row.file={path:file,sha256:sha(bytes)};
      const definition=JSON.parse(await readFile(join(site,'cases',id,'asset.json')));
      const inspected=inspectSurfaces(raw,definition,compareRiveRgba);
      row.compared=inspected.compared;row.passed=inspected.passed;row.expected=inspected.expected;
      row.status=inspected.compared===inspected.expected && inspected.passed===inspected.expected && !inspected.errors.length?'passed':'different-or-incomplete';
      console.log(browser,id,'full-resolution',row.passed+'/'+row.expected);
    }catch(error){row.status='capture-error';row.error=String(error.message).slice(0,1500);}
  }
  const tools={};
  for(const name of ['full.mjs','full-browser.mjs','surfaces.mjs']) tools[name]=sha(await readFile(new URL('./'+name,import.meta.url)));
  await writeFile(join(rawDir,'index.json'),JSON.stringify({kitSha256:digest,deviceSha256:sha(runBytes),tools,rows},null,2)+'\n');
} finally {await rm(temp,{recursive:true,force:true});}
if(rows.some(r=>r.status!=='passed'))process.exitCode=1;
