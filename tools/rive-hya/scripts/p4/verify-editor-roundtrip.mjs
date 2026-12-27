import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {corpus,sourceDigest} from '../capability-scan.mjs';
import {convert,sha256} from '../conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';

const [runtime,installed,log,output]=process.argv.slice(2);
const text=await readFile(log);
const result=JSON.parse(text.toString().trim().split('\n').at(-1));
assert(result.projectBytes<=64*1024*1024 && result.rows.length===corpus.length);
const sdk=JSON.parse(await readFile(installed));
const rows=[];
for(const asset of corpus){
  const row=result.rows.find(r=>r.name===asset.id+'.hyapack');
  const path=new URL(asset.source).pathname.split('/').slice(4).join('/');
  assert.match(path,/^tests\/unit_tests\/assets\/(?:[\w-]+\/)*[\w.-]+\.riv$/);
  const input=await readFile(join(runtime,path));
  assert.equal(sha256(input),asset.sha256);
  const selection=Object.fromEntries(Object.entries(asset.selection).filter(([,v])=>v!=null));
  const out=await convert(input,selection,'NOASSERTION','2.57.1','candidate');
  const cli=sha256(out.packageBytes);
  console.log(asset.id,row.bytes,out.packageBytes.length,cli===row.sha256,cli);
  const files=decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  assert(!files.some(f=>f.path.endsWith('.riv')));
  if(row.bytes>5*1024*1024)assert(row.previewPixels>0);
  rows.push({...row,input:asset.sha256,selection,cli,cliBytes:out.packageBytes.length});
}
const evidence={...sdk,sourceDigest:sourceDigest(),reference:'2.57.1',target:'candidate',
  log:sha256(text),projectBytes:result.projectBytes,rows};
await writeFile(output,JSON.stringify(evidence,null,2)+'\n');
console.log('Editor exports identical to a separate Node conversion:',rows.filter(r=>r.cli===r.sha256).length,'/',rows.length);
if(rows.some(r=>r.cli!==r.sha256))process.exitCode=1;
