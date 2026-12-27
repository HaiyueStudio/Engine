import {readFrozenRiv} from '../../dist/import/read-riv.js';
import {RIVE_IMPORT_HARD_LIMITS} from '../../dist/import/index.js';

// The official runtime also creates hit-test proxies for passive nested artboards.
// Prove the absence of authored receivers only for files made entirely of image objects.
export function passiveImageInput(objects) {
  const passive = new Set(['Backboard','ImageAsset','FileAssetContents','Artboard','NestedArtboard','Image']);
  return objects.some(o=>o.source.name==='NestedArtboard') && objects.some(o=>o.source.name==='Image') &&
    objects.every(o=>passive.has(o.source.name));
}

// This witness needs two distinguishable source assets, each painted exactly
// once by a direct nested artboard. Refuse other topologies.
export function imageOrderOwners(bytes, boardName) {
  const {objects} = readFrozenRiv(bytes,RIVE_IMPORT_HARD_LIMITS,{});
  const field = (o,name) => o.properties.find(p=>p.source.name===name);
  const boards = [], names = [];
  for (const o of objects) {
    if (o.source.name === 'ImageAsset') names.push(field(o,'name')?.stringValue);
    if (o.source.name === 'Artboard') boards.push([o]);
    else if (boards.length) boards.at(-1).push(o);
  }
  const root = boards.find(b=>field(b[0],'name')?.stringValue===boardName);
  const owners = Object.create(null);
  const nested = root?.slice(1);
  if (names.length!==2 || new Set(names).size!==2 || !nested || nested.length!==2) throw Error('Expected two nested image assets');
  for (const node of nested) {
    const board = boards[field(node,'artboardId')?.numberValue ?? 0];
    if (node.source.name !== 'NestedArtboard' || board?.length!==2 || board[1].source.name!=='Image')
      throw Error('Expected a single image in each nested artboard');
    const image = board[1], name = names[field(image,'assetId')?.numberValue ?? 0];
    if (!name || Object.hasOwn(owners,name)) throw Error('Ambiguous image asset identity');
    owners[name] = node.neutralObjectId+'::'+image.neutralObjectId;
  }
  return owners;
}
