import {readFile,realpath,stat} from 'node:fs/promises';
import {dirname,resolve,relative,isAbsolute,sep} from 'node:path';
import {RIVE_IMPORT_HARD_LIMITS as limits} from '../dist/import/index.js';

// Keep bytes local and let the standard importer verify length, MIME and SHA-256.
export async function localAssets(file) {
  const base=await realpath(dirname(resolve(file)));
  if ((await stat(file)).size>limits.rivBytes) throw Error('Asset manifest too large');
  const rows=JSON.parse(await readFile(file,'utf8'));
  if (!Array.isArray(rows) || rows.length>limits.externalAssets) throw Error('Expected a bounded array of local asset entries');
  const byId=new Map();
  const assetManifest=rows.map(({file, ...metadata})=>{
    if (typeof file!=='string'||!file||isAbsolute(file)||byId.has(metadata.assetId)) throw Error('Invalid local asset entry');
    byId.set(metadata.assetId,{file,...metadata});
    return metadata;
  });
  return {assetManifest,allowedHostedOrigins:['https://public.rive.app'],assetResolver:{async resolve({assetId}) {
    const row=byId.get(assetId);
    if (!row) return;
    const path=await realpath(resolve(base,row.file)), inside=relative(base,path);
    if (inside==='..'||inside.startsWith('..'+sep)||isAbsolute(inside)) throw Error('Asset escapes the manifest directory');
    const info=await stat(path);
    if (!info.isFile() || info.size!==row.byteLength || info.size>limits.oneAssetBytes) throw Error('Invalid local asset size');
    return {bytes:await readFile(path),mimeType:row.mimeType};
  }}};
}
