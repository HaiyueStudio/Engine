import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRenderFrameContext } from '@haiyue/engine/experimental';
import { createAuditGpuDevice } from '../../scripts/benchmark/real-renderer-audit-device.mjs';
import { Entity, World } from '@haiyue/engine/ecs';
import { Camera2D, Transform2D } from '@haiyue/engine/components';
import { Physics2DBody } from '@haiyue/engine/physics/components';
import { createCamera2DDirector } from '@haiyue/extensions/camera2d';
import { bindTileCollisions, importTiledMap, TileSet2D, Tilemap2DRenderSystem } from '@haiyue/extensions/tilemap';

const fixture = () => JSON.parse(readFileSync(new URL('../../examples/tilemap/room.tmj', import.meta.url), 'utf8'));
test('Tiled GIDs and rows map to local tiles, terrain updates only its four neighbors and collision follows edits', () => {
  const input = fixture();
  input.tilesets[0].firstgid = 90;
  input.layers[0].data = input.layers[0].data.map(gid => gid && gid + 89);
  const { tileSet, layers, atlas } = importTiledMap(input);
  assert.equal(atlas.flipY, true);
  const map = layers[0].map, world = new World('room');
  const walls = bindTileCollisions(world, map, tileSet);
  const floor = [...world.entities.values()].find(entity => entity.name === 'Tile 1,0');
  assert.equal(floor.getComponent(Physics2DBody).width, 32);
  const bodies = [...world.entities.values()];
  map.palette = [[1,0,0,1]];
  map.gap = 2;
  map.setAtlas(null);
  assert.deepEqual([...world.entities.values()], bodies);
  const changes = tileSet.paint(map, 12, 2, null);
  assert.ok(changes.length > 1 && changes.length <= 5);
  assert.equal(map.getCell(12, 2), 0);
  assert.equal(tileSet.get(map.getCell(12, 1)).edges & 1, 0);
  assert.equal([...world.entities.values()].some(e => e.name === 'Tile 12,2'), false);
  assert.equal(world.getEntity(floor.id), floor);
  tileSet.paint(map, 12, 2, 'stone');
  assert.ok(tileSet.get(map.getCell(12, 1)).edges & 1);
  assert.deepEqual(tileSet.paint(map, 12, 2, 'stone'), []);
  map.clear();
  assert.equal(world.entities.size, 0);
  walls.dispose(); walls.dispose(); map.setCell(2, 2, 1);
  assert.equal(world.entities.size, 0);
  world.destroy();
});

test('asymmetric Tiled rectangles use bottom-left coordinates and update with map transforms', () => {
  const input = fixture();
  input.tilesets[0].tiles[0].objectgroup.objects = [{x: 4, y: 4, width: 8, height: 16}];
  input.layers[0].data.fill(0);
  input.layers[0].data[0] = 1;
  const { tileSet, layers } = importTiledMap(input);
  const map = layers[0].map, world = new World('asymmetric'), binding = bindTileCollisions(world, map, tileSet);
  const body = () => [...world.entities.values()][0];
  assert.equal(body().getComponent(Transform2D).y, (map.rows-1)*32 + 20);
  map.setCellTransform(0, map.rows-1, 'rotate-90');
  assert.equal(body().getComponent(Physics2DBody).width, 16);
  assert.equal(body().getComponent(Transform2D).x, 12);
  binding.dispose(); world.destroy();
});

test('unsupported imports and incomplete terrain definitions report explicit failures', () => {
  for (const edit of [m => m.orientation = 'hexagonal', m => m.layers[0].data[0] = 0x80000001,
    m => m.layers[0].data.pop(), m => m.tilesets[0].tiles[0].objectgroup.objects[0].ellipse = true]) {
    const map = fixture(); edit(map); assert.throws(() => importTiledMap(map));
  }
  assert.throws(() => new TileSet2D([{id: 1, terrain: 'grass', edges: 2}]));
});

test('trigger priority, interruption and exit blend from the displayed world position on one clock', () => {
  const world = new World('shots'), camera = new Entity('camera').addComponent(new Camera2D()).addComponent(new Transform2D());
  world.addEntity(camera);
  let x = 0, override = false;
  const director = createCamera2DDirector({camera, target: () => [x, 0], shots: [
    {id: 'room', area: {x: 5,y: -1,width: 5,height: 2}, priority: 1,durationMs:100,target:()=>[100,0]},
    {id: 'cue',enabled:()=>override,priority:2,durationMs:100,target:()=>[-50,0]},
  ]});
  x = 5; director.update(50); assert.equal(director.activeShot, 'room'); assert.equal(director.state.position[0], 50);
  override = true; director.update(50); assert.equal(director.state.position[0], 0);
  override = false; director.update(50); assert.equal(director.state.position[0], 50);
  x = 10; director.update(50); assert.equal(director.activeShot, null); assert.equal(director.state.position[0], 30);
  director.update(50); assert.equal(director.state.position[0], 10);
  override=true; director.update(100); assert.equal(director.activeShot,'cue');
  director.dispose(); director.dispose(); assert.equal(director.activeShot,null);
  world.destroy();
});

test('Tiled orientation survives direct import, clone and late binding at GPU upload', () => {
  const vertices=[];let ends=0;
  const device=createAuditGpuDevice({behaviors:{
    'queue.writeBuffer':({args})=>{if(args[0].label==='Tilemap2D.vertex')vertices.push(new Float32Array(args[2],args[3],args[4]/4).slice());},
    'renderPass.end':()=>{ends++;}}});
  const engine={device,format:'rgba8unorm',displayWidth:16,displayHeight:16,msaaSamples:1,getDepthFormat:()=> 'depth24plus'};
  const data={width:1,height:1,tilewidth:4,tileheight:4,orientation:'orthogonal',
    tilesets:[{firstgid:1,tilecount:1,columns:1,image:'tile.png',imagewidth:4,imageheight:4,tilewidth:4,tileheight:4}],
    layers:[{name:'map',type:'tilelayer',width:1,height:1,data:[1]}]};
  const texture=device.createTexture({size:[4,4],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING});
  const source={texture},target=device.createTexture({size:[16,16],format:'rgba8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT});
  const frame=()=>createRenderFrameContext(engine,{descriptor:{colorAttachments:[{view:target.createView(),loadOp:'clear',storeOp:'store'}]}});
  const direct=importTiledMap(data,source).layers[0].map;
  try {
    for(const [map,flipped] of [[direct,true],[direct.clone(),true],...[true,false].map(flipY=>{
      const imported=importTiledMap(data);
      return [imported.layers[0].map.setAtlas({...imported.atlas,source,flipY}),flipY];})]) {
      const world=new World('Tiled'),camera=new Entity().addComponent(new Camera2D()),system=new Tilemap2DRenderSystem(engine,camera);
      world.addEntity(camera);world.addSystem(system);world.addEntity(new Entity().addComponent(map));
      try {
        world.update(0,0);const ctx=frame();system.record(world,ctx);ctx.submit();
        const v=vertices.at(-1);assert.deepEqual([v[3],v[19]],flipped?[.875,.125]:[.125,.875]);
        map.setAtlas({...importTiledMap(data).atlas,source,sourceWidth:8});
        for(const borrowed of [false,true]) {
          const invalid=frame();if(borrowed)invalid.beginPass();
          const before=ends;
          assert.throws(()=>system.record(world,invalid),/dimensions/);
          assert.equal(ends-before,borrowed?0:1);
          invalid.cancel();assert.equal(ends-before,1);
        }
      } finally {world.destroy();}
    }
  } finally {texture.destroy();target.destroy();}
});

test('keeping a disposed director alive does not keep its camera, targets or shots alive', () => {
  // Run with an explicit GC in a separate process so this assertion also runs in the standard suite.
  execFileSync(process.execPath,['--expose-gc','--input-type=module','-e',`
    import assert from 'node:assert/strict';
    import {Entity} from '@haiyue/engine/ecs';
    import {Camera2D,Transform2D} from '@haiyue/engine/components';
    import {createCamera2DDirector} from '@haiyue/extensions/camera2d';
    function create() {
      const camera=new Entity().addComponent(new Camera2D()).addComponent(new Transform2D());
      const follow={x:1}, shot={x:2};
      const director=createCamera2DDirector({camera,target:()=>[follow.x,0],
        shots:[{id:'shot',priority:1,durationMs:0,target:()=>[shot.x,0]}]});
      director.update(16);director.dispose();
      return {director,refs:[camera,follow,shot].map(obj=>new WeakRef(obj))};
    }
    const {director,refs}=create();
    for(let i=0;i<10;i++){ await new Promise(setImmediate);global.gc(); }
    assert.deepEqual(refs.map(ref=>ref.deref()),[undefined,undefined,undefined]);
    assert.equal(director.activeShot,null);
  `],{timeout:15000});
});
