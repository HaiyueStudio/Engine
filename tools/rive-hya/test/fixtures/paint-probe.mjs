import { readFileSync } from 'node:fs';
import { riveWriter } from './authored-control.mjs';

// Identical geometry and paint for both inputs. The only changing record is the feather.
export function paintProbe(feather = false, y = 48, clip, fillRule) {
  const { record, bytes } = riveWriter();
  record('Backboard');
  record('Artboard', {
    name: 'Paint probe',
    width: 96,
    height: 96,
    styleId: 1,
    ...(clip === undefined ? {} : { clip }),
  });
  record('LayoutComponentStyle', { parentId: 0 });
  record('Shape', { name: 'Plate', parentId: 0, x: 48, y });
  record('Rectangle', { parentId: 2, width: 52, height: 36 });
  record('Fill', { parentId: 2, ...(fillRule === undefined ? {} : { fillRule }) });
  record('LinearGradient', { parentId: 4, startX: -26, endX: 26, startY: 0, endY: 0 });
  record('GradientStop', { parentId: 5, position: 0, colorValue: 0xff2080ff });
  record('GradientStop', { parentId: 5, position: 1, colorValue: 0xffe03040 });
  if (feather) record('Feather', { parentId: 4, strength: 5, inner: feather !== 'outer' });
  return Uint8Array.from(bytes);
}

export function shapeEdgeProbe(geometry) {
  const { record, bytes } = riveWriter();
  record('Backboard');
  record('Artboard', { name: 'Shape edges', width: 96, height: 96 });
  record('Shape', { name: 'Outline', parentId: 0, x: 43.25, y: 45.5 });
  record(geometry, { parentId: 1, width: 47, height: 29, originX: 0.35, originY: 0.65 });
  record('Fill', { parentId: 1 });
  record('SolidColor', { parentId: 3, colorValue: 0xff50d9aa });
  return Uint8Array.from(bytes);
}

export function formatPaintProbe(kind) {
  const {record,bytes} = riveWriter();
  record('Backboard');
  record('Artboard',{name:'Format paint',width:96,height:96,styleId:1});
  record('LayoutComponentStyle',{parentId:0});
  record('Shape',{parentId:0,x:48,y:48});
  if (kind === 'open') {
    record('PointsPath',{parentId:2,isClosed:false});
    for (const [x,y] of [[-26,-18],[26,-18],[26,18],[-26,18]]) record('StraightVertex',{parentId:3,x,y});
    record('Fill',{parentId:2}); record('SolidColor',{parentId:8,colorValue:0xffd06040});
  } else {
    record('Rectangle',{parentId:2,width:52,height:36});
    record('Fill',{parentId:2});
    if (kind === 'gradient') {
      record('LinearGradient',{parentId:4,startX:-26,endX:26,startY:0,endY:0});
      for (let i=0;i<16;i++) record('GradientStop',{parentId:5,position:i/15,colorValue:i%2?0xff90142a:0xff600c20});
    } else {
      record('SolidColor',{parentId:4,colorValue:0xffd06040});
      for (let i=0;i<9;i++) {
        const sourceId=6+i*3;
        record('Shape',{parentId:0,x:40+2*i,y:48});
        record('Rectangle',{parentId:sourceId,width:40,height:48});
        record('ClippingShape',{parentId:2,sourceId,fillRule:2});
      }
    }
  }
  return Uint8Array.from(bytes);
}

// One authored triangle glyph (Paint Probe Regular), with optional rounded backing paint.
export function textProbe(
  background,
  { translucent = false, overlap = false, bindings = false, secondRun = false, modifiers = false } = {},
) {
  const { record, bytes } = riveWriter();
  record('Backboard');
  record('FontAsset', { name: 'Paint Probe', assetId: 1 });
  record('FileAssetContents', { bytes: readFileSync(new URL('./paint-probe.otf', import.meta.url)) });
  if (bindings) {
    record('ViewModel', { name: 'Appearance' });
    record('ViewModelPropertyString', { name: 'label' });
    record('ViewModelPropertyColor', { name: 'ink' });
    record('ViewModelPropertyBoolean', { name: 'enabled' });
    record('ViewModelInstance', { name: 'Panel', viewModelId: 0 });
    record('ViewModelInstanceString', { viewModelPropertyId: 0, propertyValue: 'AA' });
    record('ViewModelInstanceColor', { viewModelPropertyId: 1, propertyValue: 0xff404040 });
    record('ViewModelInstanceBoolean', { viewModelPropertyId: 2, propertyValue: true });
  }
  record('Artboard', {
    name: 'Text probe',
    width: 96,
    height: 96,
    styleId: 1,
    ...(bindings && { viewModelId: 0 }),
  });
  record('LayoutComponentStyle', { parentId: 0 });
  record('Text', { name: 'Label', parentId: 0, x: 12, y: 12, sizingValue: 2, width: 70, height: 48 });
  record('TextStylePaint', {
    parentId: 2,
    fontSize: 21,
    fontAssetId: 0,
    ...(overlap && { letterSpacing: -6 }),
  });
  record('TextValueRun', { parentId: 2, styleId: 3, text: 'AA' });
  if (bindings) record('DataBindContext', { propertyKey: 268, sourcePathIds: [0, 0] });
  record('Fill', { parentId: 3 });
  record('SolidColor', { parentId: 5, colorValue: 0xfff0e8d4 });
  if (bindings) {
    record('Shape', { name: 'Lamp', parentId: 0, x: 47, y: 65 });
    record('Ellipse', { parentId: 7, width: 24, height: 17 });
    record('Fill', { parentId: 7 });
    record('SolidColor', { parentId: 9, colorValue: 0xff404040 });
    record('DataBindContext', { propertyKey: 37, sourcePathIds: [0, 1] });
    if (secondRun) {
      record('TextStylePaint', { parentId: 2, fontSize: 12, fontAssetId: 0 });
      record('TextValueRun', { parentId: 2, styleId: 11, text: 'A' });
      record('Fill', { parentId: 11 });
      record('SolidColor', { parentId: 13, colorValue: 0xff7090ff });
    }
  }
  if (modifiers) {
    const follow=modifiers==='path'||modifiers==='curve';
    record('TextModifierGroup',{parentId:2,...(follow?{}:modifiers==='opacity'?{modifierFlags:96,opacity:1}:{modifierFlags:4,x:3,y:7})});
    record('TextModifierRange',{parentId:7,typeValue:1,modifyFrom:follow?0:1,modifyTo:2,falloffFrom:0,falloffTo:2});
    if(modifiers==='opacity'){
      record('LinearAnimation',{name:'Fade',fps:60,duration:60});
      record('KeyedObject',{objectId:7});record('KeyedProperty',{propertyKey:324});
      record('KeyFrameDouble',{value:1,interpolationType:1});
      record('KeyFrameDouble',{frame:60,value:0});
      record('StateMachine',{name:'Fade'});record('StateMachineLayer');record('EntryState');
      record('StateTransition',{stateToId:1});record('AnimationState',{animationId:0});record('AnyState');record('ExitState');
    }
    if (follow) {
      record('TextFollowPathModifier',{parentId:7,targetId:11});
      record('Shape',{parentId:0,x:12,y:12});
      record('PointsPath',{parentId:10});
      if (modifiers==='curve') record('CubicDetachedVertex',{parentId:11,x:2,y:20,outDistance:25,outRotation:-0.65});
      else record('StraightVertex',{parentId:11,x:2,y:20});
      record('StraightVertex',{parentId:11,x:64,y:20});
    }
  }
  if (background) {
    record('TextStyleBackground', { parentId: 3, cornerRadius: 5 });
    record('Fill', { parentId: 7 });
    record('SolidColor', { parentId: 8, colorValue: translucent ? 0x80309080 : 0xff309080 });
  }
  return Uint8Array.from(bytes);
}
