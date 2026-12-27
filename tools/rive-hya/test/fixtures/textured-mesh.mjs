import {crc32,deflateSync} from 'node:zlib';
import {riveWriter} from './authored-control.mjs';

function texture(){
  const chunk=(name,payload)=>{
    const type=Buffer.from(name), header=Buffer.alloc(4),sum=Buffer.alloc(4);
    header.writeUInt32BE(payload.length);
    sum.writeUInt32BE(crc32(Buffer.concat([type,payload])));
    return Buffer.concat([header,type,payload,sum]);
  };
  const header=Buffer.alloc(13);header.writeUInt32BE(8);header.writeUInt32BE(8,4);header[8]=8;header[9]=6;
  const rows=Buffer.alloc(8*33);
  for(let y=0;y<8;y++)for(let x=0;x<8;x++)rows.set([x<4?255:0,y<4?255:0,96,255],y*33+1+x*4);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}

// An L-shaped indexed surface uses rotated texture coordinates. Neither its
// silhouette nor its colors can be obtained by drawing the sprite rectangle.
export function texturedMesh(kind){
  const cross=kind==='cross-parent';
  const skinned=cross||kind==='skinned'||kind==='vertex-skinned';
  const {bytes,record}=riveWriter();
  record('Backboard');record('ImageAsset',{name:'Tiles',width:8,height:8});
  record('FileAssetContents',{bytes:texture()});
  record('Artboard',{name:'Mesh',width:64,height:64,styleId:cross?21:skinned?20:9,defaultStateMachineId:0});
  record('Image',{parentId:cross?20:0,x:skinned?0:12,y:skinned?0:14,assetId:0});
  record('Mesh',{parentId:1,triangleIndexBytes:[0,1,3,1,2,3,0,3,5,3,4,5]});
  for(const [x,y] of [[0,0],[24,0],[24,12],[12,12],[12,24],[0,kind==='diagonal'?12:24]])
    record('MeshVertex',{parentId:2,x,y,u:y/24,v:1-x/24});
  if(skinned){
    record('RootBone',{parentId:0,name:'Anchor',x:12,y:14,length:12});
    record('RootBone',{parentId:0,name:'Moving',x:24,y:14,length:12});
    record('Skin',{parentId:2,tx:12,ty:14});
    record('Tendon',{parentId:11,boneId:9,tx:12,ty:14});
    record('Tendon',{parentId:11,boneId:10,tx:24,ty:14});
    for(let i=0;i<6;i++)record('Weight',{parentId:i+3,indices:i===1||i===2?2:1,values:255});
  }
  if(cross)record('Node',{parentId:0,x:8,scaleX:2});
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Move',fps:60,duration:60});
  if(kind.startsWith('vertex')){
    record('KeyedObject',{objectId:4});record('KeyedProperty',{propertyKey:24});
    record('KeyFrameDouble',{value:24,interpolationType:1});record('KeyFrameDouble',{frame:60,value:14});
    record('KeyedProperty',{propertyKey:25});
    record('KeyFrameDouble',{value:0});record('KeyFrameDouble',{frame:30,value:6});
    record('KeyedObject',{objectId:6});record('KeyedProperty',{propertyKey:25});
    record('KeyFrameDouble',{value:12});record('KeyFrameDouble',{frame:30,value:19,interpolationType:1});
    record('KeyFrameDouble',{frame:60,value:10});
  }
  if(!kind.startsWith('vertex')||skinned){
  record('KeyedObject',{objectId:skinned?10:1});record('KeyedProperty',{propertyKey:skinned?90:13});
  record('KeyFrameDouble',{value:skinned?24:12,interpolationType:1});record('KeyFrameDouble',{frame:60,value:skinned?36:28});
  }
  record('StateMachine',{name:'Pose'});record('StateMachineLayer');record('EntryState');
  record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});record('AnyState');record('ExitState');
  return Uint8Array.from(bytes);
}
export function slicedImage(){
  const {bytes,record}=riveWriter();
  record('Backboard');record('ImageAsset',{name:'Tiles',width:8,height:8});
  record('FileAssetContents',{bytes:texture()});
  record('Artboard',{name:'Mesh',width:64,height:64,styleId:8,defaultStateMachineId:0});
  record('Image',{parentId:0,x:32,y:32,assetId:0,scaleX:3,scaleY:3});
  record('NSlicer',{parentId:1});
  for(const axis of ['AxisX','AxisY'])for(const offset of [2,6])record(axis,{parentId:2,offset});
  record('NSlicerTileMode',{parentId:2,patchIndex:4,style:1});
  record('LayoutComponentStyle',{parentId:0});
  record('LinearAnimation',{name:'Move',fps:60,duration:60});
  record('KeyedObject',{objectId:3});record('KeyedProperty',{propertyKey:675});
  record('KeyFrameDouble',{value:2,interpolationType:1});record('KeyFrameDouble',{frame:60,value:4});
  record('StateMachine',{name:'Pose'});record('StateMachineLayer');record('EntryState');
  record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});record('AnyState');record('ExitState');
  return Uint8Array.from(bytes);
}
