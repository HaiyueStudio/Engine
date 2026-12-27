import assert from 'node:assert/strict';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {sha,verifyKit} from './identity.mjs';

const [editor,sdk,kit,digest,output]=process.argv.slice(2);
assert(output,'Supply Editor, installed SDK, kit, kit SHA-256 and output');
const manifest=await verifyKit(resolve(kit),digest);
const json=async path=>JSON.parse(await readFile(path));
const name='@haiyue-research/rive-editor-kit';
const location='node_modules/'+name;
const root=join(editor,location);
const integrity=await json(join(root,'sdk-integrity.json'));
const lock=await json(join(editor,'package-lock.json'));
const entry=lock.packages[location];
const packageBytes=await readFile(join(editor,entry.resolved.slice('file:'.length)));
assert.equal(entry.integrity,'sha512-'+createHash('sha512').update(packageBytes).digest('base64'));
assert.equal((await json(join(root,'package.json'))).version,entry.version);
const packages={};
for(const [id,pin] of Object.entries(manifest.installedSdk.packages)){
  const suffix=join('node_modules',id);
  const consumer=join(root,suffix);
  const installed=join(sdk,suffix);
  assert.equal(integrity[id],pin.integrity);
  assert(lock.packages[location+'/node_modules/'+id].inBundle);
  const files=async dir=>['package.json',...(await readdir(join(dir,'dist'),{recursive:true,withFileTypes:true}))
    .filter(d=>d.isFile()).map(d=>join(d.parentPath,d.name).slice(dir.length+1).replaceAll('\\','/')).sort()];
  const paths=await files(installed);
  assert.deepEqual(await files(consumer),paths);
  const hashes={};
  for(const file of paths){
    hashes[file]=sha(await readFile(join(installed,file)));
    assert.equal(sha(await readFile(join(consumer,file))),hashes[file],id+'/'+file);
  }
  packages[id]={...pin,files:paths.length,digest:sha(JSON.stringify(hashes))};
}
const evidence={kitSha256:digest,sdkSha256:manifest.sdkSha256,editorKit:entry.version,
  archive:sha(packageBytes),packages};
await writeFile(output,JSON.stringify(evidence,null,2)+'\n');
console.log('Editor installed SDK matches the device kit',evidence.archive);
