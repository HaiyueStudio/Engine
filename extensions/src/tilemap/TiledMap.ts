import { Tilemap2DComponent } from './Tilemap2DComponent';
import { TileSet2D, type TileDefinition2D } from './TileSet2D';
import { MAX_MAP_CELLS, tilemapInvalid, type TilemapAtlasOptions } from './TilemapState';

type RecordValue = Record<string, unknown>;
function record(value: unknown, label: string): RecordValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw tilemapInvalid('Expected Tiled ' + label + '.');
  return value as RecordValue;
}
function integer(value: unknown, label: string, min: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) throw tilemapInvalid('Invalid Tiled ' + label + '.');
  return value;
}
function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw tilemapInvalid('Expected Tiled ' + label + ' array.');
  return value;
}
function properties(input: unknown) {
  const result: Record<string, string | number | boolean> = Object.create(null);
  for (const raw of list(input ?? [], 'properties')) {
    const { name, value } = record(raw, 'property');
    if (typeof name !== 'string' || !(typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)))
      throw tilemapInvalid('Unsupported Tiled property.');
    result[name] = value;
  }
  return result;
}

/** Imports a finite orthogonal TMJ with one embedded tilesheet. The caller owns the image texture. */
export function importTiledMap(input: unknown, source?: TilemapAtlasOptions['source']) {
  const map = record(input, 'map');
  const width = integer(map.width, 'width', 1), height = integer(map.height, 'height', 1);
  const w = integer(map.tilewidth, 'tilewidth', 1), h = integer(map.tileheight, 'tileheight', 1);
  const sets = list(map.tilesets, 'tilesets');
  if (map.orientation !== 'orthogonal' || map.infinite || width * height > MAX_MAP_CELLS || sets.length !== 1)
    throw tilemapInvalid('Expected a finite orthogonal map with one embedded tilesheet.');
  const sheet = record(sets[0], 'tileset');
  if (sheet.source || typeof sheet.image !== 'string' || sheet.tilewidth !== w || sheet.tileheight !== h || sheet.tileoffset)
    throw tilemapInvalid('Expected an embedded, unshifted tilesheet matching the map cell size.');
  const first = integer(sheet.firstgid, 'firstgid', 1), count = integer(sheet.tilecount, 'tilecount', 1);
  const iw = integer(sheet.imagewidth, 'imagewidth', 1), ih = integer(sheet.imageheight, 'imageheight', 1);
  const margin = integer(sheet.margin ?? 0, 'margin', 0), spacing = integer(sheet.spacing ?? 0, 'spacing', 0);
  const columns = Math.floor((iw - 2 * margin + spacing) / (w + spacing));
  const rows = Math.floor((ih - 2 * margin + spacing) / (h + spacing));
  if (columns < 1 || rows < 1 || sheet.columns !== columns || count > Math.min(32767, columns * rows))
    throw tilemapInvalid('Tilesheet size and tile count disagree.');
  const definitions: TileDefinition2D[] = [];
  for (const raw of list(sheet.tiles ?? [], 'tiles')) {
    const tile = record(raw, 'tile'), id = integer(tile.id, 'tile ID', 0) + 1;
    if (id > count || tile.animation || tile.image) throw tilemapInvalid('Unsupported animated, image-collection or out-of-range tile.');
    const props = properties(tile.properties);
    if (props.terrain !== undefined && typeof props.terrain !== 'string' || props.edges !== undefined && typeof props.edges !== 'number')
      throw tilemapInvalid('Tile terrain must be a string and edges a number.');
    const group = tile.objectgroup ? record(tile.objectgroup, 'tile object group') : undefined;
    const collision = list(group?.objects ?? [], 'tile objects').map(rawObject => {
      const obj = record(rawObject, 'collision rectangle');
      if (obj.rotation || obj.polygon || obj.polyline || obj.ellipse || obj.point || obj.gid || obj.text || obj.template)
        throw tilemapInvalid('Only axis-aligned tile collision rectangles are supported.');
      for (const key of ['x', 'y', 'width', 'height']) if (typeof obj[key] !== 'number') throw tilemapInvalid('Invalid collision rectangle.');
      return { x: Number(obj.x) / w, y: 1 - (Number(obj.y) + Number(obj.height)) / h,
        width: Number(obj.width) / w, height: Number(obj.height) / h };
    });
    definitions.push({ id, properties: props, collision,
      ...(typeof props.terrain === 'string' && { terrain: props.terrain }),
      ...(typeof props.edges === 'number' && { edges: props.edges }) });
  }
  const tileSet = new TileSet2D(definitions);
  const atlas = { sourceWidth: iw, sourceHeight: ih, tileWidth: w, tileHeight: h, margin, spacing, flipY: true };
  const layers = list(map.layers, 'layers').map(raw => {
    const layer = record(raw, 'layer');
    if (layer.type !== 'tilelayer' || layer.width !== width || layer.height !== height || layer.x || layer.y ||
      layer.offsetx || layer.offsety || layer.opacity !== undefined && layer.opacity !== 1 || layer.tintcolor ||
      layer.parallaxx !== undefined && layer.parallaxx !== 1 || layer.parallaxy !== undefined && layer.parallaxy !== 1)
      throw tilemapInvalid('Expected a full-size orthogonal tile layer without offsets, tint or parallax.');
    const data = list(layer.data, 'uncompressed tile data');
    if (data.length !== width * height) throw tilemapInvalid('Incorrect tile layer length.');
    const cells = new Int16Array(data.length);
    for (let i = 0; i < cells.length; i++) {
      const gid = integer(data[i], 'global tile ID', 0);
      if (gid !== 0 && (gid < first || gid >= first + count || gid >= 0x10000000)) throw tilemapInvalid('Unsupported flipped or unknown global tile ID.');
      cells[(height - 1 - Math.floor(i / width)) * width + i % width] = gid ? gid - first + 1 : 0;
    }
    return { name: String(layer.name ?? ''), visible: layer.visible !== false,
      map: new Tilemap2DComponent({ columns: width, rows: height, cells, cellWidth: w, cellHeight: h, gap: 0,
        chunkSize: 32, ...(source && { atlas: { ...atlas, source } }) }) };
  });
  return { image: sheet.image, atlas, tileSet, layers };
}
