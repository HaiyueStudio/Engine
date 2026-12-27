import { readFrozenRiv } from '../../dist/import/read-riv.js';
import { RIVE_IMPORT_HARD_LIMITS } from '../../dist/import/index.js';

const field = (object, name) => object.properties.find(p => p.source.name === name);
const hex = value => '#' + value.toString(16).padStart(6, '0');
const drawables = new Set(['Shape', 'Text', 'Artboard', 'LayoutComponent', 'ForegroundLayoutDrawable']);

function nestedBoards(board, boards) {
  return board.filter(o => o.source.name === 'NestedArtboard' || o.source.lineage.includes('NestedArtboard'))
    .map(o => ({node: o, board: boards[field(o, 'artboardId')?.numberValue ?? 0]}));
}

function staticInstancePaths(objects, boards, root) {
  // References from other artboards cannot mount a second instance inside a
  // selected leaf composed entirely of vector geometry and paint. This also
  // gives artboard-space strokes an identity independent of their draw matrix.
  const vectorComponents = new Set(['Artboard','LayoutComponentStyle','Node','Shape','PointsPath',
    'StraightVertex','CubicAsymmetricVertex','CubicMirroredVertex','CubicDetachedVertex',
    'Rectangle','Ellipse','Polygon','Star','Triangle','Fill','Stroke','SolidColor',
    'LinearGradient','RadialGradient','GradientStop','Feather']);
  if (root.every(component=>vectorComponents.has(component.source.name))) return new Map([[root,'']]);
  const paths = new Map();
  function visit(board, prefix, ancestors) {
    if (!board || ancestors.has(board)) return;
    const seen = paths.get(board) ?? [];
    // Two occurrences suffice to disqualify an instance-specific marker.
    if (seen.length >= 2) return;
    seen.push(prefix);
    paths.set(board, seen);
    const next = new Set(ancestors).add(board);
    for (const child of nestedBoards(board, boards))
      visit(child.board, prefix + child.node.neutralObjectId + '::', next);
  }
  visit(root, '', new Set());

  // A list, view-model property or script can mount another instance of an
  // otherwise unique static subtree. Its template remains identifiable.
  const dynamic = new Set();
  function markDynamic(board) {
    if (!board || dynamic.has(board)) return;
    dynamic.add(board);
    for (const child of nestedBoards(board, boards)) markDynamic(child.board);
  }
  for (const object of objects) {
    switch (object.source.name) {
      case 'ArtboardListMapRule':
      case 'ScriptInputArtboard':
        markDynamic(boards[field(object, 'artboardId')?.numberValue]);
        break;
      case 'ViewModelInstanceArtboard':
        markDynamic(boards[field(object, 'propertyValue')?.numberValue]);
        break;
      case 'ViewModelInstanceListItem': {
        const model = field(object, 'viewModelId')?.numberValue;
        if (model !== undefined) markDynamic(boards.find(b => field(b[0], 'viewModelId')?.numberValue === model));
        break;
      }
    }
  }
  return new Map([...paths].filter(([board, occurrences]) => occurrences.length === 1 && !dynamic.has(board))
    .map(([board, occurrences]) => [board, occurrences[0]]));
}

function paintOwner(paint, board) {
  const visited = new Set();
  let owner = paint;
  while (owner && !visited.has(owner)) {
    if (drawables.has(owner.source.name)) return owner;
    visited.add(owner);
    if (owner.source.name === 'LayoutComponentStyle') {
      const slot = board.indexOf(owner);
      const users = board.filter(o => field(o, 'styleId')?.numberValue === slot);
      owner = users.length === 1 ? users[0] : null;
    } else {
      owner = board[field(owner, 'parentId')?.numberValue ?? 0];
    }
  }
}

export function nestedPaintWitness(bytes, selected, includeBlend = false, includeImages = false) {
  const {objects} = readFrozenRiv(bytes, RIVE_IMPORT_HARD_LIMITS, {});
  const source = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boards = [];
  for (const object of objects) {
    if (object.source.name === 'Artboard') boards.push([]);
    if (boards.length && object.source.lineage.includes('Component')) boards.at(-1).push(object);
  }
  const root = boards.find(board => field(board[0], 'name')?.stringValue === selected);
  if (!root) throw Error('Missing witness root ' + selected);
  const paths = staticInstancePaths(objects, boards, root);
  const blendFields = [];
  const blendOwners = [];
  const colors = {}, chunks = [];
  let cursor = 0;
  for (const board of boards) {
    if (includeBlend) {
      const feathers = new Map(board.filter(o=>o.source.name==='Feather').map(o=>[board[field(o,'parentId')?.numberValue],o]));
      for (const paint of board.filter(o => o.source.lineage.includes('ShapePaint') || includeImages && o.source.name === 'Image')) {
        const image = paint.source.name === 'Image';
        const owner = image ? paint : paintOwner(paint, board);
        if (!owner) continue;
        const feather = feathers.get(paint);
        const index = blendOwners.length;
        blendOwners.push({template:owner.neutralObjectId,sourcePaint:paint.neutralObjectId,
            ...(feather && {featherOffset:[field(feather,'offsetX')?.numberValue ?? 0,field(feather,'offsetY')?.numberValue ?? 0],
              worldFeather:(field(feather,'spaceValue')?.numberValue ?? 0)===0}),
            ...(image && {imageOrigin:[field(paint,'originX')?.numberValue ?? 0.5,field(paint,'originY')?.numberValue ?? 0.5]}),
            ...(paint.source.name==='Stroke' && field(paint,'transformAffectsStroke')?.neutral.value.value===false &&
              owner.source.name==='Shape' && !field(owner,'parentId')?.numberValue &&
              !(field(owner,'rotation')?.numberValue ?? 0) &&
              (field(owner,'scaleX')?.numberValue ?? 1)===1 && (field(owner,'scaleY')?.numberValue ?? 1)===1 &&
              {boardTranslation:[field(owner,'x')?.numberValue??0,field(owner,'y')?.numberValue??0]}),
            ...(paths.has(board) && {owner:paths.get(board)+owner.neutralObjectId})});
        blendFields.push({paint,index});
      }
    }
    for (const paint of board.filter(o => ['SolidColor', 'GradientStop'].includes(o.source.name))) {
      const stop = paint.source.name === 'GradientStop';
      const gradient = stop && board[field(paint, 'parentId')?.numberValue ?? 0];
      if (stop && !['LinearGradient', 'RadialGradient'].includes(gradient?.source.name)) continue;
      const owner = paintOwner(paint, board);
      if (!owner) continue;
      const color = field(paint, 'colorValue');
      const start = color?.valueOffset ?? paint.terminatorOffset;
      const defaultColor = stop ? 0xffffffff : 0xff747474;
      const original = color ? source.getUint32(start, true) : defaultColor;
      const marker = paint.sourceObjectIndex + 1;
      if (marker > 0xffffff) throw Error('Paint marker exceeds RGB');
      colors[hex(marker)] = {
        template: owner.neutralObjectId,
        original: hex(original & 0xffffff),
        ...(stop && {gradient: gradient.neutralObjectId}),
        ...(paths.has(board) && {owner: paths.get(board) + owner.neutralObjectId}),
      };
      const replacement = Buffer.alloc(color ? 4 : 5);
      // Frozen colorValue keys have distinct defaults for stops and solid paint.
      if (!color) replacement[0] = stop ? 38 : 37;
      replacement.writeUInt32LE((original >>> 24) * 0x1000000 + marker, color ? 0 : 1);
      chunks.push(bytes.subarray(cursor, start), replacement);
      cursor = start + (color ? 4 : 0);
    }
  }
  const blendFiles = [];
  for (let place = 1; place <= Math.max(1,blendOwners.length-1) && blendFields.length; place *= 15) {
    const parts = [];
    let pos = 0;
    for (const {paint,index} of blendFields) {
      const prop = field(paint,'blendModeValue');
      const start = prop?.valueOffset ?? paint.terminatorOffset;
      const digit = Math.floor(index / place) % 15 + 14;
      parts.push(bytes.subarray(pos,start), Buffer.from(prop ? [digit] : paint.source.name==='Image' ? [23,digit] : [0xeb,0x05,digit]));
      pos = start;
      if (prop) { while (bytes[pos++] & 0x80) {} }
    }
    blendFiles.push(Buffer.concat([...parts,bytes.subarray(pos)]));
  }
  return {colors, bytes: Buffer.concat([...chunks, bytes.subarray(cursor)]),blendFiles,blendOwners};

}
