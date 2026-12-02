import type { Tilemap2DComponent } from './Tilemap2DComponent';
import { atlasCount, tilemapInvalid, tilemapState, validateAtlasCell } from './TilemapState';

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

type Cell = { readonly column: number; readonly row: number };
type Change = Cell & { readonly before: number; readonly after: number };
export interface TerrainStroke {
  readonly changes: readonly Change[];
  undo(): void;
  redo(): void;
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
    return this.paintStroke(map, [{ column, row }], terrain).changes.map(({ column, row }) => ({ column, row }));
  }

  /** Resolve the entire brush footprint against its final terrain before notifying the map. */
  paintStroke(map: Tilemap2DComponent, cells: Iterable<Cell>, terrain: string | null): TerrainStroke {
    if (terrain !== null && !this.variants.has(terrain)) throw tilemapInvalid('Unknown brush terrain.');
    const validateAtlas = () => {
      const atlas = tilemapState(map).atlas;
      if (atlas && this.maxTileId > atlasCount(atlas)) throw tilemapInvalid('TileSet exceeds map atlas capacity.');
    };
    validateAtlas();
    const width = map.columns, height = map.rows;
    const painted = new Set<number>(), affected = new Set<number>();
    for (const { column, row } of cells) {
      if (!Number.isInteger(column) || !Number.isInteger(row) || !map.contains(column, row))
        throw tilemapInvalid('Invalid brush coordinate.');
      const index = row * width + column;
      if (painted.has(index)) continue;
      painted.add(index);
      affected.add(index);
      for (const [dx, dy] of neighbors) if (map.contains(column + dx, row + dy)) affected.add(index + dx + dy * width);
    }
    const terrainAt = (x: number, y: number) => map.contains(x, y) && painted.has(y * width + x)
      ? terrain : this.get(map.getCell(x, y))?.terrain;
    const changes: Change[] = [];
    for (const index of affected) {
      const column = index % width, row = Math.floor(index / width), before = map.getCell(column, row);
      const name = terrainAt(column, row);
      if (!name && !painted.has(index)) continue;
      let after = 0;
      if (name) {
        let mask = 0;
        neighbors.forEach(([dx, dy], bit) => { if (terrainAt(column + dx, row + dy) === name) mask |= 1 << bit; });
        const variants = this.variants.get(name)!;
        after = variants.get(mask) ?? variants.get(-1)!;
      }
      if (before !== after) changes.push(Object.freeze({ column, row, before, after }));
    }
    const apply = (forward: boolean) => {
      validateAtlas();
      if (map.columns !== width || map.rows !== height || changes.some(c => map.getCell(c.column, c.row) !== (forward ? c.before : c.after)))
        throw tilemapInvalid('The terrain changed since this stroke.');
      const atlas = tilemapState(map).atlas;
      for (const c of changes) validateAtlasCell(forward ? c.after : c.before, atlas);
      let started = 0;
      try {
        for (const c of changes) { started++; map.setCell(c.column, c.row, forward ? c.after : c.before); }
      } catch (error) {
        const failures = [error];
        while (started) {
          const c = changes[--started]!;
          try { map.setCell(c.column, c.row, forward ? c.before : c.after); } catch (undoError) { failures.push(undoError); }
        }
        if (failures.length > 1) throw new AggregateError(failures, 'Terrain update and rollback failed.');
        throw error;
      }
    };
    apply(true);
    return { changes: Object.freeze(changes), undo: () => apply(false), redo: () => apply(true) };
  }
}
