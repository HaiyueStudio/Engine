// The only admitted programs are reviewed translations of the upstream
// gpu_canvas and lane_shaded modules. No input bytecode is run in the player.
import {readFrozenRiv} from '../dist/import/read-riv.js';
import {RIVE_IMPORT_HARD_LIMITS} from '../dist/import/types.js';
import {collectAssetCandidates} from '../dist/import/import-frozen-riv.js';
import {sha256} from '../dist/convert/stable.js';

const grid = Object.freeze({
  feature:'gpu-canvas.grid-v1', module:'da05131006fabfdcba8dd5d9221d9ebea38056d60c4afbacae85fd3aabadd000',
  shader:'7f105a712413b7e0e2241e07f924033ef7c12537f538a6cd6eefb3e0d23586a7',name:'quads',
});
const texture = Object.freeze({
  feature:'gpu-canvas.sample-v1',module:'21681483bcd51a9825f5cd9e515d13bed9657324c35d38171f42c2412ab9a0fa',
  shader:'eaa50c534cb46d777d11a85228aadedb5d112f67a54ebe17d658aefc92e66931',name:'view',
  image:'9b0cf38988628338f878379fcb98d9019bdfff33206c31393610a758eb260aee',
});
const nested = Object.freeze({
  feature:'gpu-canvas.nested-v1',module:'4eb7d67327e0842aa3c5fde6e5af5821bcad0a199de1de81309a75763f848669',
  blob:'c4b84f5da250ba80d85d55f89abc5a8c64999ce0dfdd6480d8160e981f1ea1d8',
});
const programs=[grid,texture,nested];

export function lowerCanvas(report,records,assets,canvas) {
  if(report.scriptModuleReferences?.length!==1 || records.filter(r=>r.visit.sourceName==='Artboard').length!==1) return;
  const ref=report.scriptModuleReferences[0];
  const layouts=records.filter(r=>r.visit.sourceName==='ScriptedLayout');
  const module=assets.find(a=>a.neutralResourceObjectId===ref.moduleObjectId);
  const program=programs.find(p=>p.module===module?.contentSha256);
  if(!program || ref.entry!=='main'||layouts.length!==1) return;
  const size=program===nested?800:256;
  const ids=new Set(assets.map(a=>a.neutralResourceObjectId));
  const layout=layouts[0],files=report.objects.filter(o=>o.sourceName==='ScriptAsset'||ids.has(o.neutralObjectId));
  if(canvas.width!==size||canvas.height!==size||files[layout.fields.scriptAssetId]?.neutralObjectId!==ref.scriptObjectId) return;
  // This translation composites at the origin. Reject moved, nested or
  // animated hosts instead of drawing the pass over the wrong scene.
  const hosts=records.filter(r=>r.visit.sourceName==='LayoutComponent');
  if(hosts.length!==1 || hosts[0].fields.width!==size || hosts[0].fields.height!==size ||
    hosts[0].fields.parentId!==0 || records.some(r=>r.visit.sourceName==='LinearAnimation') ||
    Object.keys(hosts[0].fields).some(k=>!['name','parentId','width','height','styleId'].includes(k)) ||
    Object.keys(layout.fields).some(k=>!['name','parentId','scriptAssetId'].includes(k)))return;
  const has=(type,name,hash)=>assets.some(a=>a.sourceName===type&&a.sourceAssetName===name&&a.contentSha256===hash);
  if(program===nested ? !has('BlobAsset','game',program.blob) : !has('ShaderAsset',program.name,program.shader))return;
  if(program.image&&!has('ImageAsset','picture',program.image))return;
  return {feature:program.feature,ids:new Set([ref.scriptObjectId,ref.moduleObjectId,layout.visit.neutralObjectId])};
}

// Resolve only integrity-checked package entries. A digest in the manifest
// alone cannot grant admission, including for a nested file's child resources.
export async function canvasResources(manifest,entries) {
  const features=manifest.featureLedger?.filter(f=>f.feature.startsWith('gpu-canvas.'))??[];
  if(!features.length) return;
  const program=programs.find(p=>p.feature===features[0].feature);
  if(features.length!==1||!program) throw Error('Unknown GPU canvas program');
  async function load(hash) {
    const asset=manifest.assets.find(a=>a.sha256===hash);
    const bytes=entries.get(asset?.path)?.bytes;
    if(!bytes||await sha256(bytes)!==hash) throw Error('GPU canvas asset mismatch');
    return bytes;
  }
  await load(program.module);
  if(program!==nested) return {kind:program===grid?'grid':'sample',shader:await load(program.shader),
    image:program.image?await load(program.image):undefined};
  const parsed=readFrozenRiv(await load(program.blob),RIVE_IMPORT_HARD_LIMITS,{});
  const payloads=collectAssetCandidates(parsed,RIVE_IMPORT_HARD_LIMITS,{});
  const byHash=new Map();
  for(const p of payloads) if(p.embedded)byHash.set(await sha256(p.embedded),p.embedded);
  if(![texture.module,texture.shader,texture.image].every(hash=>byHash.has(hash)))throw Error('Incomplete child canvas');
  return {kind:'sample',shader:byHash.get(texture.shader),image:byHash.get(texture.image)};
}
