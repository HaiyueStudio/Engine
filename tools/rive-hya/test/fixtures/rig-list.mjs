import {readFileSync} from 'node:fs';
import {riveWriter} from './authored-control.mjs';

// A single serialized input drives layout, list identity, styled text and FK.
// The two accent runs share a style, with a static white run between them.
export function rigList(vertical=true) {
  const {record,bytes}=riveWriter();
  record('Backboard');
  record('FontAsset',{name:'Probe',assetId:1});
  record('FileAssetContents',{bytes:readFileSync(new URL('./paint-probe.otf',import.meta.url))});
  record('ViewModel',{name:'Row'});
  const properties=[['String','label'],['Color','ink'],['Number','reach'],['Number','size']];
  for(const [type,name] of properties)record('ViewModelProperty'+type,{name});
  for(const [index,row] of [['A',0xffff0000,12,12],['AA',0xff0000ff,28,16]].entries()) {
    record('ViewModelInstance',{name:'row'+index,viewModelId:0});
    properties.forEach(([type],i)=>record('ViewModelInstance'+type,{viewModelPropertyId:i,propertyValue:row[i]}));
  }
  record('ViewModel',{name:'Board'});
  record('ViewModelPropertyList',{name:'rows'});
  record('ViewModelPropertyNumber',{name:'gap'});
  record('ViewModelInstance',{name:'main',viewModelId:1});
  record('ViewModelInstanceList',{viewModelPropertyId:0});
  for(const i of [0,1])record('ViewModelInstanceListItem',{viewModelId:0,viewModelInstanceId:i});
  record('ViewModelInstanceNumber',{viewModelPropertyId:1,propertyValue:4});
  record('Artboard',{name:'Board',width:vertical?96:320,height:vertical?160:44,styleId:3,viewModelId:1});
  record('ArtboardComponentList',{parentId:0});
  record('DataBindContext',{propertyKey:800,sourcePathIds:[1,0]});
  record('ArtboardListMapRule',{parentId:1,viewModelId:0,artboardId:1});
  const axis=vertical?'gapVertical':'gapHorizontal';
  record('LayoutComponentStyle',{parentId:0,flexDirectionValue:vertical?0:2,[axis]:4,[axis+'UnitsValue']:1});
  record('DataBindContext',{propertyKey:vertical?499:498,sourcePathIds:[1,1]});
  record('Artboard',{name:'Row',viewModelId:0,width:96,height:44,styleId:1});
  record('LayoutComponentStyle',{parentId:0});
  record('Text',{name:'Label',parentId:0,x:4,y:2,width:88,height:26,sizingValue:2});
  const bind=(propertyKey,index)=>record('DataBindContext',{propertyKey,sourcePathIds:[0,index]});
  record('TextStylePaint',{parentId:2,fontSize:12,fontAssetId:0});
  bind(274,3);
  record('Fill',{parentId:3});
  record('SolidColor',{parentId:4,colorValue:0xffff0000});
  bind(37,1);
  record('TextStylePaint',{parentId:2,fontSize:12,fontAssetId:0});
  record('Fill',{parentId:6});
  record('SolidColor',{parentId:7,colorValue:0xffffffff});
  record('TextValueRun',{parentId:2,styleId:3,text:'A'});
  bind(268,0);
  record('TextValueRun',{parentId:2,styleId:6,text:'A'});
  record('TextValueRun',{parentId:2,styleId:3,text:'A'});
  record('RootBone',{parentId:0,x:4,y:36,length:12});
  bind(89,2);
  record('Bone',{parentId:12,length:4});
  record('Shape',{parentId:13});
  record('Rectangle',{parentId:14,width:6,height:6});
  record('Fill',{parentId:14});
  record('SolidColor',{parentId:16,colorValue:0xff00ff00});
  return Uint8Array.from(bytes);
}
