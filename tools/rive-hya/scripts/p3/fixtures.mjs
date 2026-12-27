import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { authoredControl, labels, riveWriter } from '../../test/fixtures/authored-control.mjs';
const output=resolve(process.argv[2]);
await mkdir(output,{recursive:true});
const names=labels('p3');
for (const [name,size] of [['initial',96],['revised',144]])
  await writeFile(join(output,name+'.riv'),authoredControl(names,{size}));
const {record,bytes}=riveWriter();
record('Backboard');
record('ImageAsset',{name:'local-image',assetId:7});
record('Artboard',{name:names.board,width:96,height:96});
record('Shape',{parentId:0,x:48,y:48});
record('Rectangle',{parentId:1,width:12,height:12});
record('Fill',{parentId:1});
record('SolidColor',{parentId:3,colorValue:0xffffffff});
await writeFile(join(output,'external.riv'),Uint8Array.from(bytes));

const repeated=riveWriter();
repeated.record('Backboard');
for(const size of [64,128]){
  repeated.record('Artboard',{name:'Repeated',width:size,height:size});
  repeated.record('Shape',{parentId:0,x:16,y:16});
  repeated.record('Rectangle',{parentId:1,width:12,height:12});
  repeated.record('Fill',{parentId:1});
  repeated.record('SolidColor',{parentId:3,colorValue:0xffffffff});
}
await writeFile(join(output,'repeated.riv'),Uint8Array.from(repeated.bytes));
