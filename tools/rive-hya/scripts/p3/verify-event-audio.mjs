import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {convert,sha256} from '../conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {buildPlayerPreview} from '../p2/player-preview.mjs';
import {eventAudio} from '../../test/fixtures/event-audio.mjs';

const engine=resolve(process.argv[2]), requireEngine=createRequire(join(engine,'package.json'));
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const root=await mkdtemp(resolve('artifacts/event-audio-'));
try {
  const encoding=process.argv[3] ?? 'pcm';
  assert.ok(['pcm','alaw','mulaw'].includes(encoding));
  const source=eventAudio(true,{pcm:1,alaw:6,mulaw:7}[encoding]), converted=await convert(source,{artboard:'Stage'},'MIT','2.40.0','candidate');
  assert.deepEqual(converted.report.diagnostics,[]);
  for(const file of decodeRiveHyaArchive(converted.packageBytes,RIVE_CONVERSION_HARD_LIMITS)) {
    const to=join(root,file.path);await mkdir(dirname(to),{recursive:true});await writeFile(to,file.bytes);
  }
  const preview=await buildPlayerPreview(engine,root);
  const bundle=await requireEngine('rollup').rollup({input:fileURLToPath(new URL('event-audio-browser.mjs',import.meta.url)),
    plugins:[{name:'candidate',resolveId(id){if(id==='@haiyue/extensions/hya-player')return preview.file;}},
      requireEngine('@rollup/plugin-node-resolve').nodeResolve({browser:true})]});
  try{await bundle.write({file:join(root,'test.mjs'),format:'es',inlineDynamicImports:true});}finally{await bundle.close();}
  await writeFile(join(root,'index.html'),'<pre id="result"></pre><script type="module" src="./test.mjs"></script>');
  const result=await runChromeWebGpuFixture({root,fixture:'index.html',timeoutMs:90000});
  const report={source:sha256(source),archive:sha256(converted.packageBytes),player:preview.evidence.sha256,...result};
  const file=resolve('artifacts/event-audio-'+Date.now()+'.json');await writeFile(file,JSON.stringify(report,null,2));console.log(file,result);
}finally{await rm(root,{recursive:true,force:true});}
