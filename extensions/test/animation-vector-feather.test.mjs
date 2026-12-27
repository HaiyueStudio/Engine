import test from 'node:test';
import assert from 'node:assert/strict';
import {Entity, Transform2D, World} from '@haiyue/engine';
import {Animation2DComponent, Animation2DSystem} from '../dist/animation.js';

function findVisual(entity) {
  for (const component of entity.components.values())
    if (component.name === 'AnimationVisual2D') return component;
  for (const child of entity.children) {
    const visual = findVisual(child);
    if (visual) return visual;
  }
}

test('paint dither is opt-in, survives visual cloning and excludes feather inputs', () => {
  for (const [marker,feather,expected] of [[true,false,true],[true,true,false],[undefined,false,false]]) {
    const world=new World('Dither');
    try {
      const vector='org.haiyue.vector-shape@1';
      const player=new Animation2DComponent({
        format:'haiyue-animation',version:'1.0',duration:1,tracks:[],extensionsUsed:[vector],
        canvas:{width:100,height:100,coordinateSystem:'screen-y-down'},
        nodes:[{id:'plate',extensions:marker?{riveDither:marker}:{},components:[{
          type:vector,commands:'MLLZ',values:[0,0,40,0,20,40],
          fill:{kind:'solid',color:[0,1,0.5,0.2],opacity:1},
          ...(feather?{feather:{radius:[2,2],offset:[0,1],inner:true,space:'local'}}:{}),
        }]}],
      },{autoplay:false});
      const owner=new Entity('Player').addComponent(new Transform2D()).addComponent(player);
      world.addEntity(owner);
      world.addSystem(new Animation2DSystem());
      world.update(0,0);
      const visual=findVisual(owner);
      assert.equal(visual.ditherPaint,expected);
      assert.equal(visual.clone().ditherPaint,expected);
    } finally {world.destroy();}
  }
});

test('Rive feather offsets follow path Y in both spaces and leave ordinary HYA unchanged', () => {
  for (const space of ['local', 'world']) for (const riveFeather of [false, true]) {
    const world = new World('Feather');
    try {
      const vector = 'org.haiyue.vector-shape@1';
      const player = new Animation2DComponent({
        format:'haiyue-animation', version:'1.0', duration:1, tracks:[], extensionsUsed:[vector],
        canvas:{width:100, height:100, coordinateSystem:'screen-y-down'},
        nodes:[{id:'shape', extensions:{riveFeather}, components:[{
          type:vector, commands:'MLLZ', values:[0,0,40,0,20,40],
          fill:{kind:'solid', color:[1,1,1,1], opacity:1},
          feather:{radius:[6,8], offset:[2,4], inner:true, space},
        }]}],
      }, {autoplay:false});
      const owner = new Entity('Player').addComponent(new Transform2D()).addComponent(player);
      world.addEntity(owner);
      world.addSystem(new Animation2DSystem());
      world.update(0, 0);
      const effect = findVisual(owner).effects[0];
      assert.equal(effect.kind, 'vector-feather');
      assert.deepEqual([...effect.values], [6,8,2,riveFeather ? -4 : 4,1,Number(space === 'world'),...(riveFeather ? [1] : [])]);
    } finally { world.destroy(); }
  }
});
