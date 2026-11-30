import {
  beginRenderCommandPass,
  type IEngine,
  type RenderCommandContext,
} from '@haiyue/engine/extension-authoring';
import { Entity, World } from '@haiyue/engine/ecs';
import { Tilemap2DComponent } from './Tilemap2DComponent';
import { Tilemap2DRenderer } from './Tilemap2DRenderer';
import { RenderSystem2DBase, type RenderSystem2DBaseOptions } from '../utils/RenderSystem2DBase';

export type Tilemap2DRenderSystemOptions = RenderSystem2DBaseOptions;

export class Tilemap2DRenderSystem extends RenderSystem2DBase {
  private renderer: Tilemap2DRenderer | null = null;

  constructor(engine: IEngine, cameraEntity: Entity, options: Tilemap2DRenderSystemOptions = {}) {
    super({ all: [Tilemap2DComponent] }, engine, cameraEntity, options, 'Tilemap2DRenderSystem');
  }

  record(world: World, context: RenderCommandContext): this {
    if (this.disabled) return this;
    this.renderer ??= new Tilemap2DRenderer();
    const liveEntities = this.beginLiveEntityTracking();

    const camera = this.getCamera2D(context);
    if (!camera) {this.renderer.releaseEntitiesNotIn(liveEntities);return this;}
    this.renderer.prepareView(this.engine, context, this.computeCameraViewProjection(camera, context));

    const { passEncoder, ownsPass } = beginRenderCommandPass(context);
    try {
      const entities = this.entitySet.get(world);
      if (entities) for (const entity of entities) {
        if (!this.isEntityRenderable(entity)) continue;
        const tilemap = entity.getComponent(Tilemap2DComponent);
        if (!tilemap) continue;
        this.renderer!.render(passEncoder, entity.id, tilemap, this.getWorldMatrix2D(entity, context), context);
        this.markEntityLive(entity);
      }
    } finally {
      if (ownsPass) passEncoder.end();
    }
    this.renderer.releaseEntitiesNotIn(liveEntities);
    return this;
  }

  override destroy(): this {
    this.releaseGpuResourcesForRecovery();
    return super.destroy();
  }

  protected releaseGpuResourcesForRecovery(): void {
    this.renderer?.destroy();
    this.renderer = null;
  }

}
