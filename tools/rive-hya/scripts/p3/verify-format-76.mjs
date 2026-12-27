// Format census only. No upstream script or shader is executed.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fixtureBlobs,sourceDigest} from '../capability-scan.mjs';
import {convert,headerVersion,sha256} from '../conversion.mjs';
import {RIVE_READER_REGISTRY as registry,RIVE_IMPORT_HARD_LIMITS as limits,RiveImportError} from '../../dist/import/index.js';
import {readFrozenRiv} from '../../dist/import/read-riv.js';
import {collectAssetCandidates} from '../../dist/import/import-frozen-riv.js';

const repo=resolve(process.argv[2]??'../../../.tmp-rive-runtime-g10');
// Mirror MatrixAssetLoader with an explicit two-file allowlist. No network
// requests or filesystem paths derived from asset names.
function matrixResources(row,resources) {
  const asset=resources.find(r=>!r.embedded);
  if(!asset) return;
  const matrix='tests/unit_tests/assets/layout/matrix/';
  const mapping=new Map([
    [matrix+'matrix_image.riv',['batdude','.png','image/png']],
    [matrix+'matrix_font.riv',['Montserrat','.ttf','font/ttf']],
  ]);
  assert(mapping.has(row.file),row.file);
  const [name,ext,mimeType]=mapping.get(row.file);
  assert.equal(row.external,1);
  assert.equal(asset.request.name,name);
  const path='tests/unit_tests/assets/'+name+ext;
  const bytes=execFileSync('git',['show',registry.publicCommit+':'+path],{cwd:repo,maxBuffer:4<<20,windowsHide:true});
  const {assetId}=asset.request;
  row.attachment={path,sha256:sha256(bytes),byteLength:bytes.length};
  return {assetManifest:[{assetId,revision:registry.publicCommit,mimeType,licenseId:'NOASSERTION',
    allowedUse:'local fixture comparison only',sha256:row.attachment.sha256,byteLength:bytes.length}],
    allowedHostedOrigins:['https://public.rive.app'],assetResolver:{resolve:request=>request.assetId===assetId?{bytes,mimeType}:undefined}};
}
const targets = new Set([
  'scripted_interpolator_converter_inputs','scripted_interpolator_layout_inherit','scripted_interpolator_transition_converter',
  'quiet_interpolator_rows','luau_shader_signed','animascript_shader_signed','artboard_list_map_rules',
  'stateful_artboard_swap','databind_external_artboard_main','artboard_list_overrides','list_row_reuse',
  'virtualized_artboard_databound_children','databind_external_artboard_child',
].map(name=>'tests/unit_tests/assets/'+name+'.riv').concat([
  'tests/web_scripting/fixture/raw_shader.riv','tests/web_scripting/fixture/lane_shader.riv','tests/web_scripting/stress/gpu_canvas.riv',
]));
const versions={}, rejected=[], cases=[], sources=[];
for (const {entry,bytes} of fixtureBlobs(repo,registry.publicCommit,'')) {
  const {file}=entry;
  assert(bytes,file);
  const inputSha256=sha256(bytes);
  sources.push([file,inputSha256]);
  const version=bytes[4]+'.'+bytes[5];
  const counts=versions[version]??={read:0,rejected:0};
  let parsed;
  try {
    parsed=readFrozenRiv(bytes,limits,{inputSha256});
  } catch(error) {
    if(!(error instanceof RiveImportError)) throw error;
    rejected.push({file,version,inputSha256,code:error.code,path:error.path,message:error.message.slice(0,180),
      objectKey:error.context.objectKey,propertyKey:error.context.propertyKey});
    counts.rejected++;
    continue;
  }
  counts.read++;
  if(parsed.minor<4&&!targets.has(file)) continue;
  const row={file,version,inputSha256,target:targets.has(file)};
  cases.push(row);
  const resources=collectAssetCandidates(parsed,limits,{inputSha256});
  row.external=resources.filter(r=>!r.embedded).length;
  row.modules=resources.filter(r=>r.object.source.name==='ScriptModuleAsset').length;
  try {
    const output=await convert(bytes,{},'NOASSERTION','2.57.1','candidate','webgl2',false,0,matrixResources(row,resources));
    assert.equal(headerVersion(output.hyaBytes),3);
    row.composition=!!output.manifest.composition;
    row.diagnostics=output.report.diagnostics.length;
    const canvas=output.manifest.featureLedger.find(f=>f.feature.startsWith('gpu-canvas.'));
    if(canvas) row.canvas=canvas.feature;
    if(row.modules&&!canvas) assert(output.report.diagnostics.some(d=>d.message.includes('Wasm entry points')),file);
  } catch(error) {
    if(!/^E_(RIVE|HYA)_/.test(error.code??'')) throw error;
    row.error=error.code;
    row.message=error.message.slice(0,180);
  }
}
const summary={count:sources.length,versions,read:sources.length-rejected.length,
  targets:cases.filter(c=>c.target&&!c.error).length,converted:cases.filter(c=>!c.error).length,
  compositions:cases.filter(c=>c.composition).length,withoutWarnings:cases.filter(c=>c.diagnostics===0).length};
console.log(summary);
console.log(cases.filter(c=>c.error).map(c=>[c.file,c.error]));
const report={registry,sourceDigest:sourceDigest(),sourceListSha256:sha256(JSON.stringify(sources.sort())),summary,rejected,cases};
writeFileSync('artifacts/format-76.json',JSON.stringify(report,null,2)+'\n');
assert.equal(summary.count,644);
assert.equal(summary.targets,targets.size);
assert.equal(summary.read,622);
assert.equal(cases.length,99);
for(const minor of [4,5,6]) {
  const {read,rejected}=versions['7.'+minor];
  assert(read>0 && !rejected);
}
assert.equal(summary.compositions,cases.length);
writeFileSync('test/evidence/format-76.json',JSON.stringify(report,null,2)+'\n');
