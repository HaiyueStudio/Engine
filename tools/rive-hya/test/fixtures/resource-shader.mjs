import {riveWriter} from './authored-control.mjs';
const u16=n=>[n&255,n>>>8], u32=n=>[n&255,(n>>>8)&255,(n>>>16)&255,n>>>24];
const str=value=>{const b=Buffer.from(value);return [...u16(b.length),...b];};
export function wgslContainer() {
  const source=Buffer.from(`@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@vertex fn vertexMain(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
  let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3)); return vec4f(p[i],0,1);
}
@fragment fn shade()->@location(0) vec4f { return textureSample(image,linearSampler,vec2f(0.5)); }`);
  const module=[2,0,...str('vertexMain'),...str('vertexMain'),1,...str('shade'),...str('shade'),...u32(source.length),...source];
  return Uint8Array.from([0,...u32(0x52535442),4,0,1,1,0,...u32(0),...u32(module.length),
    1,5,0,1,0,0,0,1,...module]);
}
export function resourceFixture(withAssets=true) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  if(withAssets){
    for(const [type,data] of [['ShaderAsset',wgslContainer()],['ManifestAsset',[0,6,1,9,3,109,97,112,1,5,1,8,2,9,7]],
      ['BlobAsset',[0,1,0,0,4]],['BlobAsset',[7,8]],['FontAsset',null]]){
      record(type,{name:type});
      if(data) record('FileAssetContents',{bytes:data});
    }
    record('ViewModel',{name:'Document'});record('ViewModelPropertyAssetBlob',{name:'payload'});
    record('ViewModelPropertyAssetFont',{name:'face'});
    record('ViewModelInstance',{name:'Initial',viewModelId:0});
    record('ViewModelInstanceAssetBlob',{viewModelPropertyId:0,propertyValue:2});
    record('ViewModelInstanceAssetFont',{viewModelPropertyId:1,propertyValue:4});
  }
  record('Artboard',{name:'Swatch',width:8,height:8,originX:0,originY:0,...(withAssets && {viewModelId:0})});
  record('Shape',{parentId:0,x:4,y:4});record('Rectangle',{parentId:1,width:8,height:8});
  record('Fill',{parentId:1});record('SolidColor',{parentId:3,colorValue:0xff4080c0});
  return Uint8Array.from(bytes);
}
