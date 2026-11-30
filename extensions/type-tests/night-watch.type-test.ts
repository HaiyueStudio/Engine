import { BehaviorTree, type BehaviorNode } from '@haiyue/extensions/experimental/behavior-tree';
import { LightLayer2DSystem, type LightField2D, type LightLayerBounds } from '@haiyue/extensions/lighting2d';
import { GridPathfinder2D } from '@haiyue/engine/navigation';
import type { IEngine } from '@haiyue/engine/extension-authoring';
import type { Entity } from '@haiyue/engine/ecs';

declare const engine: IEngine, camera: Entity;
const bounds: LightLayerBounds = { x: 0, y: 0, columns: 32, rows: 16, width: 640, height: 320 };
const field: LightField2D = { ambient: [0,0,0], lights: [], occluders: [] };
const lighting = new LightLayer2DSystem(engine,camera,bounds,field);
lighting.setField(field);
// @ts-expect-error ambient light is a three-channel color
lighting.setField({ ...field, ambient: [0,0] });
const node: BehaviorNode<{visible:boolean}> = { id:'condition',kind:'condition',test:board=>board.visible };
const tree = new BehaviorTree(node,{visible:true});
const status: 'running'|'success'|'failure' = tree.tick(.5);
void status;
// @ts-expect-error the blackboard must satisfy the node's contract
new BehaviorTree(node,{visible:123});
const grid = new GridPathfinder2D(8,8,(x,y)=>x===y?0:1);
grid.findPath([0,1],[1,0],8);
// @ts-expect-error only the supported grid neighborhoods are accepted
grid.findPath([0,1],[1,0],6);
