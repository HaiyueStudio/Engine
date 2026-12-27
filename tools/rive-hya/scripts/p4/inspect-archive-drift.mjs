import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {AnimationExtensionRegistry,decodeAnimationBinary} from '@haiyue/animation-spec';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {sha256} from '../conversion.mjs';

const [evidence,...roots]=process.argv.slice(2);
const report=JSON.parse(await readFile(evidence));
const extensions=new AnimationExtensionRegistry();
extensions.register({id:'org.haiyue.vector-shape@1'});
for(const id of ['org.haiyue.animation-state-machine@2','org.haiyue.data-binding@1','org.haiyue.interaction@1',
  'org.haiyue.audio-events@1','org.haiyue.layout-2d@1','org.haiyue.semantics@1'])extensions.register({id});
function compare(a,b,stats,path='$'){
  if(a===b)return;
  if(typeof a==='number' && typeof b==='number'){
    const delta=Math.abs(a-b);
    if(delta>stats.maxAbsolute){stats.maxAbsolute=delta;stats.example={path,a,b};}
    if(Math.fround(a)!==Math.fround(b))stats.float32Differences++;
    stats.count++;
    return;
  }
  assert(a && b && typeof a==='object' && typeof b==='object' && Array.isArray(a)===Array.isArray(b),path);
  assert.equal(Object.keys(a).length,Object.keys(b).length,path);
  for(const k of Object.keys(a)){
    assert(Object.hasOwn(b,k),path+'.'+k);
    compare(a[k],b[k],stats,path+'.'+k);
  }
}
for(const root of roots){
  const read=name=>readFile(join(root,name+'.hyapack'));
  const [worker,node]=await Promise.all([read('worker'),read('node')]);
  const row=report.rows.find(r=>r.sha256===sha256(worker) && r.cli===sha256(node));
  assert(row,'Archived bytes must match both observed producer hashes');
  const unpack=raw=>new Map(decodeRiveHyaArchive(raw,RIVE_CONVERSION_HARD_LIMITS).map(f=>[f.path,f.bytes]));
  const left=unpack(worker),right=unpack(node);
  assert.deepEqual([...left.keys()],[...right.keys()]);
  const changed={};
  for(const [path,a] of left){
    const b=right.get(path);
    if(sha256(a)===sha256(b))continue;
    if(['manifest.json','report/conversion-evidence.json'].includes(path)){
      const verified=bytes=>{
        const value=JSON.parse(new TextDecoder().decode(bytes));
        const files=value.files??value.output.files;
        for(const section of [value,value.output])if(section?.hyaSha256){
          assert.equal(section.hyaSha256,sha256((bytes===a?left:right).get('animation.hya')));
          delete section.hyaSha256;
        }
        for(const file of files){
          const raw=(bytes===a?left:right).get(file.path);
          assert.equal(file.sha256,sha256(raw));assert.equal(file.byteLength,raw.length);
          delete file.sha256;delete file.byteLength;
        }
        return value;
      };
      assert.deepEqual(verified(a),verified(b));
      continue;
    }
    assert(['composition.json','animation.hya','sidecars/state-machine/rive-state-machine-v2.json'].includes(path),path);
    const decode=bytes=>path.endsWith('.json')?JSON.parse(new TextDecoder().decode(bytes)):
      decodeAnimationBinary(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),{extensions});
    const stats=changed[path]={count:0,maxAbsolute:0,float32Differences:0};
    compare(decode(a),decode(b),stats);
    assert.equal(stats.float32Differences,0,path);
    assert(stats.maxAbsolute<=1e-10,path);
  }
  console.log(row.name,changed);
  row.numericDifferences=changed;
}
await writeFile(evidence,JSON.stringify(report,null,2)+'\n');
