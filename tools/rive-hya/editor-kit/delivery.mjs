import { decodeRiveHyaArchive } from './dist/convert/package.js';
import { RIVE_CONVERSION_HARD_LIMITS, RIVE_HYA_PACKAGE_FORMAT, RIVE_HYA_PACKAGE_VERSION } from './dist/convert/types.js';
import { sha256 } from './dist/convert/stable.js';
import { createPackageResources } from './consumer/package-resources.mjs';
import { canvasResources } from './scripts/gpu-canvas.mjs';
import { decodeRiveManifest, decodeRiveWgsl } from './consumer/rive-assets.mjs';

async function verifiedFiles(bytes) {
  const entries = new Map(decodeRiveHyaArchive(bytes, RIVE_CONVERSION_HARD_LIMITS).map(file=>[file.path,file]));
  const json = path => JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(entries.get(path)?.bytes));
  const manifest = json('manifest.json');
  if (manifest.format !== RIVE_HYA_PACKAGE_FORMAT || manifest.version !== RIVE_HYA_PACKAGE_VERSION ||
      manifest.hya !== 'animation.hya') throw Error('Unsupported HYA delivery.');
  const expected = new Set(entries.keys());
  expected.delete('manifest.json');
  for (const item of manifest.files) {
    const file = entries.get(item.path);
    if (!expected.delete(item.path) || file?.bytes.length !== item.byteLength || await sha256(file.bytes) !== item.sha256) throw Error('HYA delivery integrity: ' + item.path);
  }
  if (expected.size || !entries.has(manifest.hya)) throw Error('HYA delivery is incomplete.');
  return {manifest,entries,json};
}

export async function openLiveDelivery(runtime,canvas,bytes) {
  const {manifest,entries,json} = await verifiedFiles(bytes);
  const source = entries.get('runtime/source.riv')?.bytes;
  if (!source || await sha256(source)!==manifest.input.rivSha256 || !entries.has('runtime/selection.json'))
    throw Error('Missing or mismatched live Rive source.');
  const {artboard,stateMachine} = json('runtime/selection.json');
  if (typeof artboard!=='string' || !artboard || typeof stateMachine!=='string' || !stateMachine)
    throw Error('Invalid live selection.');
  const {openLiveSession} = await import('./scripts/live-script-session.mjs');
  return openLiveSession(runtime,canvas,source,{artboard,stateMachine});
}

/** A fixed-size texture on the caller's device, updated on its frame clock. */
export async function openLiveTexture(runtime, device, bytes, width, height, sourceSelection) {
  if (![width,height].every(n=>Number.isSafeInteger(n) && n>0 && n<=device.limits.maxTextureDimension2D))
    throw RangeError('Invalid live texture dimensions');
  const canvas=document.createElement('canvas');
  canvas.width=width;
  canvas.height=height;
  const session=sourceSelection===undefined
    ? await openLiveDelivery(runtime,canvas,bytes)
    : await (await import('./scripts/live-script-session.mjs')).openLiveSession(runtime,canvas,bytes,sourceSelection);
  let texture;
  try {
    texture=device.createTexture({
      size:[width,height],format:'rgba8unorm',
      usage:GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST |
        GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT,
    });
  } catch(error) {
    session.dispose();
    throw error;
  }
  let disposed=false;
  return {
    ...session,texture,
    advance(seconds) {
      session.advance(seconds);
      device.queue.copyExternalImageToTexture({source:canvas},{texture,premultipliedAlpha:false},[width,height]);
    },
    dispose() {
      if (disposed) return;
      disposed=true;
      try {session.dispose();} finally {texture.destroy();}
    },
  };
}

export async function openHyaDelivery(bytes, {artboards = new Map()} = {}) {
  const {manifest,entries,json} = await verifiedFiles(bytes);
  if (manifest.composition !== 'composition.json') throw Error('Unsupported HYA composition.');
  const composition = json(manifest.composition);
  const core = composition.parts.find(p=>p.id === 'core').document;
  const base = new URL('https://package.invalid/');
  const resources = createPackageResources(manifest, core, base, async (url,{signal}) => {
    signal.throwIfAborted();
    const file = entries.get(url.pathname.slice(1));
    if (!file || url.origin !== base.origin) throw Error('Unknown HYA resource.');
    return new Response(file.bytes);
  });
  const diagnostics = json('report/conversion-evidence.json').diagnostics;
  const declared = new Map(core.resources.map(ref=>[ref.id,ref]));
  const boards=new Map(Array.from(artboards,([id,entry])=>[id,{bytes:entry.bytes,sha256:entry.sha256}]));
  const catalogue=new Map();
  function register(kind,id,hex) {
    if (typeof id!=='string' || !id || !/^[a-f0-9]{64}$/.test(hex)) throw Error('Invalid data resource declaration');
    const integrity='sha256-'+btoa(String.fromCharCode(...hex.match(/../g).map(byte=>parseInt(byte,16))));
    catalogue.set(JSON.stringify([kind,id]),Object.freeze({kind,id,integrity}));
  }
  const filesByPath=new Map(manifest.assets.map(asset=>[asset.path,asset]));
  for (const ref of core.resources) {
    const kind=ref.type==='image'?'image':ref.mimeType?.startsWith('font/')?'font':
      ref.mimeType==='application/octet-stream'?'blob':undefined;
    const file=filesByPath.get(ref.uri);
    if (kind && file) register(kind,ref.id,file.sha256);
  }
  for (const [id,board] of boards) register('artboard',id,board.sha256);
  async function acquireKind(kind,id,signal) {
    signal.throwIfAborted();
    if (kind==='artboard') {
      const board=boards.get(id);
      if (!board) throw Error('Undeclared external artboard: '+id);
      if (!(board.bytes instanceof Uint8Array) || board.bytes.byteLength > RIVE_CONVERSION_HARD_LIMITS.maxPackageBytes)
        throw Error('Invalid external artboard bytes');
      const owned=Uint8Array.from(board.bytes);
      if (await sha256(owned)!==board.sha256) throw Error('External artboard digest mismatch');
      signal.throwIfAborted();
      const value=await openHyaDelivery(owned,{artboards:boards});
      signal.throwIfAborted();
      return {value,bytes:owned.byteLength,generation:1,release() {}};
    }
    const ref=declared.get(id);
    const mime=ref?.mimeType;
    const valid=kind==='image' ? ref?.type==='image' : kind==='font' ? mime?.startsWith('font/') :
      kind==='blob' ? mime==='application/octet-stream' : kind==='manifest' ? mime==='application/vnd.rive.manifest' :
      kind==='shader' && mime==='application/vnd.rive.rstb';
    if (!valid) throw Error('Missing or incompatible '+kind+' resource: '+id);
    return resources.port.acquire({part:'core',asset:id,integrity:ref.integrity,signal});
  }
  async function dataLease(kind,id,signal){
    const lease=await acquireKind(kind,id,signal);
    // A host may edit blob bytes. Keep the shared, verified package cache immutable.
    try { return {...lease,value:kind==='artboard'?lease.value:lease.value.slice()}; }
    catch(error){lease.release();throw error;}
  }
  resources.dataPort={acquire:dataLease};
  const dataOptions={resourceCatalogue:Object.freeze([...catalogue.values()]),resources:{
    async acquire({part,kind,asset,integrity,signal}) {
      const declaration=catalogue.get(JSON.stringify([kind,asset]));
      if (part!=='' || !declaration || integrity!==declaration.integrity) throw Error('Data resource catalogue mismatch');
      return dataLease(kind,asset,signal);
    }
  }};
  async function decode(kind,id,signal,read) {
    const lease=await acquireKind(kind,id,signal);
    try {return read(lease.value);} finally {lease.release();}
  }
  const gpuCanvas=await canvasResources(manifest,entries);
  return {composition, core, resources, dataOptions, diagnostics, manifest,
    ...(gpuCanvas && {gpuCanvas}),
    readManifest:(id,signal)=>decode('manifest',id,signal,decodeRiveManifest),
    async createShaderModule(id,device,signal) {
      const {code,entries,pairs}=await decode('shader',id,signal,decodeRiveWgsl);
      signal.throwIfAborted();
      const module=device.createShaderModule({label:id,code});
      const info=await module.getCompilationInfo();
      signal.throwIfAborted();
      const errors=info.messages.filter(message=>message.type==='error');
      if(errors.length) throw Error('Invalid WGSL: '+errors.map(e=>e.message).join('\n'));
      return {module,entries,pairs};
    }};
}
