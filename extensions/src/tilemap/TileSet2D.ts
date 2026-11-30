import type { Tilemap2DComponent } from './Tilemap2DComponent';
import { atlasCount, tilemapInvalid, tilemapState } from './TilemapState';

export interface TileCollisionRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TileDefinition2D {
  /** One-based atlas index. Zero is reserved for an empty cell. */
  readonly id: number;
  readonly terrain?: string;
  /** Connected edges: north=1, east=2, south=4, west=8. Omit for the terrain fallback. */
  readonly edges?: number;
  /** Cell-relative rectangles, measured from the lower left, in [0, 1]. */
  readonly collision?: readonly TileCollisionRect[];
  readonly properties?: Readonly<Record<string, string | number | boolean>>;
}

const neighbors = [[0, 1], [1, 0], [0, -1], [-1, 0]] as const;

export class TileSet2D {
  private readonly tiles = new Map<number, TileDefinition2D>();
  private readonly variants = new Map<string, Map<number, number>>();
  readonly maxTileId: number;

  constructor(definitions: readonly TileDefinition2D[]) {
    let maximum = 0;
    for (const tile of definitions) {
      if (!Number.isInteger(tile.id) || tile.id < 1 || tile.id > 32767 || this.tiles.has(tile.id))
        throw tilemapInvalid('Expected unique tile IDs in 1..32767.');
      if (tile.edges !== undefined && (!tile.terrain || !Number.isInteger(tile.edges) || tile.edges < 0 || tile.edges > 15))
        throw tilemapInvalid('Terrain edges require a terrain and a four-bit mask.');
      const collision = tile.collision?.map(rect => {
        if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.x < 0 || rect.y < 0 ||
          rect.width <= 0 || rect.height <= 0 || rect.x + rect.width > 1 || rect.y + rect.height > 1)
          throw tilemapInvalid('Tile collision rectangles must fit the cell.');
        return Object.freeze({ ...rect });
      });
      this.tiles.set(tile.id, Object.freeze({ ...tile, ...(collision && { collision: Object.freeze(collision) }),
        ...(tile.properties && { properties: Object.freeze({ ...tile.properties }) }) }));
      maximum = Math.max(maximum, tile.id);
      if (tile.terrain) {
        const masks = this.variants.get(tile.terrain) ?? new Map<number, number>();
        const mask = tile.edges ?? -1;
        if (masks.has(mask)) throw tilemapInvalid('Duplicate terrain edge mask.');
        masks.set(mask, tile.id);
        this.variants.set(tile.terrain, masks);
      }
    }
    for (const masks of this.variants.values())
      if (!masks.has(-1) && masks.size !== 16) throw tilemapInvalid('Terrain requires a fallback or all sixteen edge masks.');
    this.maxTileId = maximum;
  }

  get(id: number): TileDefinition2D | undefined { return this.tiles.get(id); }

  /** Paint or erase a cell. Returns exactly the cells whose rendered tile changed. */
  paint(map: Tilemap2DComponent, column: number, row: number, terrain: string | null): { column: number; row: number }[] {
    if (!Number.isInteger(column) || !Number.isInteger(row) || !map.contains(column, row)) throw tilemapInvalid('Invalid brush coordinate.');
    if (terrain !== null && !this.variants.has(terrain)) throw tilemapInvalid('Unknown brush terrain.');
    const atlas = tilemapState(map).atlas;
    if (atlas && this.maxTileId > atlasCount(atlas)) throw tilemapInvalid('TileSet exceeds map atlas capacity.');
    const terrainAt = (x: number, y: number) => x === column && y === row ? terrain : this.get(map.getCell(x, y))?.terrain;
    const changed: { column: number; row: number }[] = [];
    const resolve = (x: number, y: number) => {
      if (!map.contains(x, y)) return;
      const name = terrainAt(x, y);
      if (!name && (x !== column || y !== row)) return;
      let id = 0;
      if (name) {
        const variants = this.variants.get(name)!;
        let mask = 0;
        neighbors.forEach(([dx, dy], bit) => { if (terrainAt(x + dx, y + dy) === name) mask |= 1 << bit; });
        id = variants.get(mask) ?? variants.get(-1)!;
      }
      if (id !== map.getCell(x, y)) {
        map.setCell(x, y, id);
        changed.push({ column: x, row: y });
      }
    };
    resolve(column, row);
    for (const [dx, dy] of neighbors) resolve(column + dx, row + dy);
    return changed;
  }
}
