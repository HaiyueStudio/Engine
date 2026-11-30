import { Entity, type World } from '@haiyue/engine/ecs';
import { Transform2D } from '@haiyue/engine/components';
import { Physics2DBody } from '@haiyue/engine/physics/components';
import { tilemapState, type TilemapCellTransform } from './TilemapState';
import type { TileSet2D, TileCollisionRect } from './TileSet2D';
import type { Tilemap2DComponent } from './Tilemap2DComponent';

function transformed(rect: TileCollisionRect, transform: TilemapCellTransform): TileCollisionRect {
  const { x, y, width, height } = rect;
  switch (transform) {
    case 'flip-x': return { x: 1-x-width, y, width, height };
    case 'flip-y': return { x, y: 1-y-height, width, height };
    case 'rotate-180': return { x: 1-x-width, y: 1-y-height, width, height };
    case 'rotate-90': return { x: 1-y-height, y: x, width: height, height: width };
    case 'rotate-270': return { x: y, y: 1-x-width, width: height, height: width };
    default: return rect;
  }
}

/** Bakes map-local rectangles into a stationary, axis-aligned world tile layer. */
export function bindTileCollisions(world: World, map: Tilemap2DComponent, tiles: TileSet2D) {
  const owned = new Map<number, Entity[]>();
  const state = tilemapState(map);
  const listeners = state.listeners ??= new Set();
  let disposed = false;
  function release(entities: readonly Entity[]) {
    for (const entity of entities) {
      if (entity.world === world) world.removeEntity(entity);
      if (!entity.destroyed) entity.destroy();
    }
  }
  function update(column: number, row: number) {
    if (disposed || !Number.isInteger(column) || !Number.isInteger(row) || !map.contains(column, row)) return;
    const index = map.index(column, row);
    const previous = owned.get(index);
    if (previous) { release(previous); owned.delete(index); }
    const shapes = tiles.get(map.getCell(column, row))?.collision;
    if (!shapes?.length) return;
    const entities: Entity[] = [];
    try {
      for (const shape of shapes) {
        const rect = transformed(shape, map.getCellTransform(column, row));
        const x = map.originX + (column + rect.x + rect.width / 2) * map.cellWidth;
        const y = map.originY + (row + rect.y + rect.height / 2) * map.cellHeight;
        const entity = new Entity(`Tile ${column},${row}`).addComponent(new Transform2D({ x, y }))
          .addComponent(new Physics2DBody({ type: 'static', width: rect.width * map.cellWidth, height: rect.height * map.cellHeight }));
        entities.push(entity);
        world.addEntity(entity);
      }
      owned.set(index, entities);
    } catch (error) { release(entities); throw error; }
  }
  function dispose() {
    disposed = true;
    listeners.delete(sync);
    for (const entities of owned.values()) release(entities);
    owned.clear();
  }
  function sync(column?: number, row?: number) {
    if (column !== undefined && row !== undefined) { update(column, row); return; }
    for (const entities of owned.values()) release(entities);
    owned.clear();
    for (let row = 0; row < map.rows; row++) for (let column = 0; column < map.columns; column++) update(column, row);
  }
  try { sync(); listeners.add(sync); } catch (error) { dispose(); throw error; }
  return { dispose };
}
