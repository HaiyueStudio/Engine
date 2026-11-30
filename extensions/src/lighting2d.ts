import { EngineError, EngineErrorCode } from '@haiyue/engine/core';
import { Camera2D } from '@haiyue/engine/components';
import { type Entity, type World } from '@haiyue/engine/ecs';
import { beginRenderCommandPass, type IEngine, type RenderCommandContext } from '@haiyue/engine/extension-authoring';
import { bakeLightField } from './lighting2d/LightField';
import { Tilemap2DComponent } from './tilemap/Tilemap2DComponent';
import { Tilemap2DRenderer } from './tilemap/Tilemap2DRenderer';
import type { TileTexture } from './tilemap/TilemapGpuOwner';
import { IDENTITY_2D_WORLD_MATRIX } from './utils/camera2d';
import { RenderSystem2DBase } from './utils/RenderSystem2DBase';

type Point = readonly [number, number];
type Rgb = readonly [number, number, number];
export interface LightField2D {
  readonly ambient: Rgb;
  readonly lights: readonly { position: Point; radius: number; color: Rgb; mask?: number }[];
  readonly occluders: readonly { polygon: readonly Point[]; mask?: number }[];
}
export interface LightLayerBounds {
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
  readonly columns: number; readonly rows: number; readonly mask?: number;
}

interface Slot { resource: TileTexture; map: Tilemap2DComponent; revision: number }

/** Multiply the already-drawn world inside a rectangle. Render unlit HUDs after this system. */
export class LightLayer2DSystem extends RenderSystem2DBase {
  readonly #bounds: LightLayerBounds;
  #pixels: Uint8Array<ArrayBuffer>;
  #revision = 1;
  #slots: Slot[] = [];
  readonly #quad = new Tilemap2DRenderer(true);

  constructor(engine: IEngine, camera: Entity, bounds: LightLayerBounds, field: LightField2D, priority = 10) {
    const pixels = bakeLightField(bounds, field);
    super({ all: [Camera2D] }, engine, camera, { priority, loadOp: 'load' }, 'LightLayer2DSystem');
    this.#bounds = { ...bounds };
    this.#pixels = pixels;
  }

  /** Replace the light state atomically. Unchanged frames reuse the baked texture. */
  setField(field: LightField2D): void {
    this.#pixels = bakeLightField(this.#bounds, field);
    this.#revision++;
  }

  record(_world: World, context: RenderCommandContext): this {
    if (this.disabled) return this;
    const camera = this.getCamera2D(context);
    if (!camera) return this;
    this.#quad.prepareView(this.engine, context, this.computeCameraViewProjection(camera, context));
    const owner = this.#quad.resources;
    const { columns, rows, width, height, x, y } = this.#bounds;
    let slot = this.#slots.find(entry => entry.revision === this.#revision)
      ?? this.#slots.find(entry => !entry.resource.leases.size);
    if (!slot) {
      if (this.#slots.length >= 8) throw new EngineError(EngineErrorCode.RenderCommandContextInvalid, 'Submit or cancel outstanding lightmap recordings.');
      const resource = owner.createLightmap(columns, rows);
      const map = new Tilemap2DComponent({ columns: 1, rows: 1, originX: x, originY: y, gap: 0,
        cellWidth: width, cellHeight: height, cells: [1], atlas: { source: resource,
          sourceWidth: columns, sourceHeight: rows, tileWidth: columns, tileHeight: rows } });
      slot = { resource, map, revision: 0 };
      this.#slots.push(slot);
    }
    owner.use(slot.resource, context);
    if (slot.revision !== this.#revision) {
      context.device.queue.writeTexture({ texture: slot.resource.texture }, this.#pixels,
        { bytesPerRow: columns * 4 }, [columns, rows]);
      slot.revision = this.#revision;
    }
    const { passEncoder, ownsPass } = beginRenderCommandPass(context);
    try { this.#quad.render(passEncoder, this.id, slot.map, IDENTITY_2D_WORLD_MATRIX, context); }
    finally { if (ownsPass) passEncoder.end(); }
    return this;
  }

  override destroy(): this {
    this.releaseGpuResourcesForRecovery();
    return super.destroy();
  }

  protected releaseGpuResourcesForRecovery(): void {
    this.#quad.destroy();
    this.#slots = [];
  }
}
