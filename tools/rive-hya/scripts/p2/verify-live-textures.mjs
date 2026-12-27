import {mkdtemp,mkdir,cp,writeFile,readFile,rm} from 'node:fs/promises';
import {join,resolve,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {stageReference} from '../p0/browser-kit.mjs';
import {readRiv,sha256} from '../conversion.mjs';

const [engine,kit,...sources]=process.argv.slice(2);
if (!sources.length) throw Error('Supply Engine checkout, unpacked editor kit and one or more script .riv inputs');
const out=resolve('artifacts');
await mkdir(out,{recursive:true});
const root=await mkdtemp(join(out,'check-live-textures-'));
try {
  const reference=await stageReference(root,'2.57.1');
  const delivery=resolve(kit,'delivery.mjs');
  const inputs=[];
  for (const [i,path] of sources.entries()) {
    const bytes=await readRiv(path);
    const hash = sha256(bytes);
    inputs.push({file:basename(path),sha256:hash,minor:bytes[5],
      ...(hash === 'a11cac0f7453147eef9d5a387472ab3235868f404354fe8e44e0a89b2b729162' && {replaceImage:true})});
    await writeFile(join(root,i+'.riv'),bytes);
  }
  await writeFile(join(root,'inputs.json'),JSON.stringify(inputs));
  await cp(resolve(kit),join(root,'kit'),{recursive:true});
  await cp(new URL('live-textures-browser.mjs',import.meta.url),join(root,'test.mjs'));
  await writeFile(join(root,'index.html'),'<pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./test.mjs"></script>');
  const {runChromeWebGpuFixture}=await import(pathToFileURL(resolve(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
  const result=await runChromeWebGpuFixture({root,fixture:'index.html',acceptedStatuses:['captured'],timeoutMs:120000});
  const report=join(out,'live-textures-'+Date.now()+'.json');
  await writeFile(report,JSON.stringify({reference,delivery:sha256(await readFile(delivery)),...result},null,2));
  console.log(report);
  for(const row of result.cases) {
    console.log(row.file,row.frames,row.visible,row.different,row.error??'');
    if (row.error || !row.visible || row.different) process.exitCode=1;
  }
} finally {await rm(root,{recursive:true,force:true});}
