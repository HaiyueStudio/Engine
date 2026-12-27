import opentype from 'opentype.js';
import {styleAxes,styleFeatures} from './font-metrics.mjs';

const point=value=>({unit:'point',value});
function layoutFont(resource) {
  const bytes=resource.bytes;
  const hex=resource.contentSha256;
  const integrity='sha256-'+btoa(String.fromCharCode(...hex.match(/../g).map(pair=>parseInt(pair,16))));
  const font=opentype.parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  function metric(index) {
    const g=font.glyphs.get(index), b=g.getBoundingBox();
    return {glyphId:index,advance:g.advanceWidth??0,bounds:[b.x1,b.y1,b.x2,b.y2]};
  }
  const glyphs=Object.create(null);
  for (const [code,index] of Object.entries(font.tables.cmap.glyphIndexMap)) {
    if (index && Number(code)<=0x10ffff) glyphs[String.fromCodePoint(Number(code))]=metric(index);
  }
  const defaults=Object.fromEntries((font.tables.fvar?.axes??[]).map(axis=>[axis.tag,axis.defaultValue]));
  return {defaults,asset:{id:resource.resourceId,kind:'font',family:resource.sourceAssetName || resource.resourceId,weight:400,style:'normal',
    source:{kind:'referenced',uri:'assets/'+hex,integrity},
    metrics:{unitsPerEm:font.unitsPerEm,ascent:font.ascender,descent:font.descender,lineGap:font.tables.hhea?.lineGap??0,missingGlyph:metric(0),glyphs}}};
}

// Use the player's responsive text owner so selection, composition and scrolling
// share the same shaped text and editor. Keep unsupported inputs diagnostic.
export function editableLayout(hierarchy,resources,warnings) {
  const inputs=hierarchy.entries.filter(e=>e.sourceName==='TextInput' && e.nodeEligible!==false);
  if (!inputs.length) return;
  const byId=new Map(hierarchy.entries.map(e=>[e.objectId,e]));
  const children=Map.groupBy(hierarchy.entries,e=>hierarchy.parentNodeByObjectId.get(e.objectId));
  const root=byId.get(hierarchy.artboardObjectId);
  const local=e=>children.get(e?.objectId)??[];
  const fonts=new Map(),textStyles=[],textBlocks=[],nodes=[];
  for (const input of inputs) {
    const skip=message=>warnings.push({objectId:input.sourceObjectId,message});
    const style=local(input).find(n=>n.sourceName==='TextStyle');
    const resource=resources.get(style?.fields.fontAssetId??0);
    const masked=input.fields.obscured===true || local(input).some(n=>n.sourceName==='SemanticData' && (n.fields.isObscured || (n.fields.stateFlags&4096)));
    if (!style || !resource) {skip('Editable field requires an embedded font');continue;}
    if(masked && input.fields.multiline!==false){skip('Multiline obscured input requires a secure multiline editor');continue;}
    const chain=[];
    for (let n=input;n && n!==root;n=byId.get(hierarchy.parentNodeByObjectId.get(n.objectId))) chain.push(n);
    if (chain.some(n=>n.liveFields || n.fields.rotation || (n.fields.scaleX??1)!==1 || (n.fields.scaleY??1)!==1 || n.sourceName==='Artboard')) {
      skip('Editable field has an animated, transformed or nested viewport');continue;
    }
    let font=fonts.get(resource.resourceId);
    if (!font) {
      try {font=layoutFont(resource);} catch {skip('Editable font metrics could not be decoded');continue;}
      fonts.set(font.asset.id,font);
    }
    // Authors often serialize default variation coordinates explicitly.
    const requested=styleAxes(local(style));
    if (Object.entries(requested).some(([tag,value])=>font.defaults[tag]!==undefined && font.defaults[tag]!==value)) {
      skip('Editable non-default font coordinates need a variation-capable editing host');continue;
    }
    font=font.asset;
    const id=input.objectId;
    const box=chain.find(n=>n.sourceName==='LayoutComponent' && n.fields.width>0 && n.fields.height>0)??root;
    const width=box.fields.width,height=box.fields.height;
    const textPaint=local(input).find(n=>n.sourceName==='TextInputText');
    const fill=local(textPaint).find(n=>n.sourceName==='Fill');
    const solid=local(fill).find(n=>n.sourceName==='SolidColor');
    const size=style.fields.fontSize??12, features=Object.fromEntries(styleFeatures(local(style)));
    textStyles.push({id,fontAssets:[font.id],fontFamily:font.family,fontSize:size,fontWeight:font.weight,fontStyle:'normal',
      features,lineHeight:style.fields.lineHeight>0?style.fields.lineHeight:size*(font.metrics.ascent-font.metrics.descent)/font.metrics.unitsPerEm,
      tracking:style.fields.letterSpacing??0,alignment:['start','end','center','justify'][input.fields.alignValue??0]??'start',
      verticalAlignment:['top','bottom','middle'][input.fields.verticalAlignValue??0]??'top',direction:'auto',
      fills:[{source:{kind:'solid',color:solid?.fields.colorValue??[116/255,116/255,116/255,1]}}]});
    const multiline=input.fields.multiline??true;
    const initial=input.fields.text??'';
    if(masked)input.passwordInitial=initial;
    textBlocks.push({id,runs:[{id:'value',style:id,text:masked?'•'.repeat(Array.from(initial).length):initial,valuePort:'value'}],width,height,
      wrap:multiline?'word':'none',overflow:'clip',input:{valuePort:'value',selectionPort:'selection',cursorPort:'cursor',multiline,selectionRadius:input.fields.selectionRadius??5}});
    const left=chain.reduce((v,n)=>v+(n.fields.x??0),0),top=chain.reduce((v,n)=>v+(n.fields.y??0),0);
    nodes.push({id,parent:'root',kind:'text',text:id,style:{position:'absolute',width:point(width),height:point(height),inset:[point(top),point(0),point(0),point(left)]}});
  }
  if (!textBlocks.length) return;
  const {width,height}=root.fields;
  return {format:'haiyue-responsive-layout-2d',version:1,extension:'org.haiyue.layout-2d@1',
    shaping:{stack:'haiyue-text-shaping@1',backendRevision:'rive-editable-v1',unicodeVersion:'15.1',graphemeRevision:'uax29-43',bidiRevision:'uax9-50'},
    assets:[...fonts.values()].filter(f=>textStyles.some(s=>s.fontAssets.includes(f.asset.id))).map(f=>f.asset),textStyles,textBlocks,artboards:[{id:'board',width,height,root:'root',nodes:[
      {id:'root',kind:'container',style:{width:point(width),height:point(height)}},...nodes]}],
    instances:[{id:'inputs',artboard:'board',fit:'contain',alignment:[0,0]}]};
}
