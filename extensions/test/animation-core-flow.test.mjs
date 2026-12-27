import test from 'node:test';
import assert from 'node:assert/strict';
import { Entity } from '@haiyue/engine/ecs';
import { Transform2D } from '@haiyue/engine/components';
import { parseAnimation } from '@haiyue/animation-spec';
import { importAnimationSource } from './helpers/private-animation-source.mjs';
const { ProductionCoreStateVisualRuntime } = await importAnimationSource(
  'animation/production/ProductionCoreStateVisualRuntime.ts',
);
const { ProductionCoreBindingPlan } = await importAnimationSource('animation/production/CoreBindingPlan.ts');
const label = {
  id: 'label',
  target: 'text',
  path: 'components.0.text.value',
  family: 'text-layout',
  valueKind: 'string',
  policy: 'discrete',
  defaultValue: 'A',
};
const width = {
  id: 'width',
  target: 'host',
  path: 'layout.width',
  family: 'text-layout',
  valueKind: 'number',
  policy: 'override',
  defaultValue: 10,
};
function box(id, parent, size, style, extras = {}, x = 0) {
  return {
    id,
    ...(parent ? { parent } : {}),
    transform: { position: [x, 0] },
    extensions: {
      flowBoxV1: { style: { direction: 'row', alignItems: 'start', shrink: 0, ...style }, size, ...extras },
    },
  };
}
function fixture(verify) {
  const nodes = [
    box('root', null, [240, 64], { width: 240, height: 64, columnGap: 6 }),
    box('after', 'root', [20, 10], { width: 20, height: 10 }, { order: 1 }, 16),
    box('host', 'root', [10, 16], { height: 16 }, { order: 0 }),
    box('board', 'host', [10, 16], { height: 16 }),
    box('line', 'board', [10, 16], { height: 16 }, { measureText: true }),
    {
      id: 'text',
      parent: 'line',
      components: [
        {
          type: 'text2d',
          text: 'A',
          size: [10, 16],
          fontFamily: 'Demo',
          fontSize: 10,
          lineHeight: 12,
          wrap: 'none',
          color: [1, 1, 1, 1],
        },
      ],
    },
  ];
  const doc = parseAnimation({
    format: 'haiyue-animation',
    version: '1.0',
    canvas: { width: 240, height: 64, coordinateSystem: 'screen-y-down' },
    duration: 1,
    nodes,
    tracks: [],
  });
  const owner = new Entity('flow').add(new Transform2D());
  const runtime = new ProductionCoreStateVisualRuntime(owner, doc, [label, width]);
  try {
    const text = runtime._nodesById.get('text').visuals[0].textRasterizer;
    text.setOutlineFont('Demo', 'normal', 400, {
      unitsPerEm: 1000,
      ascender: 800,
      descender: -200,
      getAdvanceWidth: (s, size) => s.length * size,
    });
    const sample = (...channels) => {
      runtime.applyAuthoredMixedChannels(channels, 0);
      return runtime.hitPose('after', new Set()).matrix[4];
    };
    verify(sample, text, doc, owner);
  } finally {
    runtime.destroy();
    owner.destroy();
  }
}
test('nested intrinsic text reflows in layout order, restoring without accumulated offsets', () =>
  fixture((sample, text) => {
    assert.equal(sample(), 16);
    for (const s of ['AAA', 'AAA', 'AAAAA', 'A']) {
      assert.equal(sample({ channel: label, value: s }), 6 + 10 * s.length);
      assert.equal(text.component.size[0], 10 * s.length);
    }
    assert.equal(sample(), 16);
  }));
test('bound width overrides intrinsic size, validates input and relays changes to hit poses', () =>
  fixture((sample) => {
    assert.equal(sample({ channel: width, value: 48 }), 54);
    assert.equal(sample({ channel: width, value: 48 }), 54);
    assert.equal(sample({ channel: width, value: 0 }), 6);
    assert.throws(() => sample({ channel: width, value: -1 }), {
      name:'ProductionFrameError',code:'E_HYA_RUNTIME_BINDING',path:'host',
      message:'invalid core flow descriptor (host)',
    });
    assert.equal(sample(), 16);
  }));
test('canonical data aliases feed the same layout channels as the state mixer', () =>
  fixture((_, text, doc, owner) => {
    const target = { id: 'alias', part: 'core', kind: 'animation-node', address: ['host'] };
    const link = { target: target.id, data: 'vm', binding: 'dim', path: ['layout', 'width'] };
    const plan = new ProductionCoreBindingPlan('core', doc, [target], [link], []);
    assert.throws(() => new ProductionCoreBindingPlan('core', doc, [target], [link, link], []), /overlap/);
    const live = new ProductionCoreStateVisualRuntime(owner, doc, plan.channels);
    try {
      live._nodesById
        .get('text')
        .visuals[0].textRasterizer.setOutlineFont('Demo', 'normal', 400, {
          unitsPerEm: 1000,
          ascender: 800,
          descender: -200,
          getAdvanceWidth: (s, size) => s.length * size,
        });
      for (const width of [20, 60, 10]) {
        const channels = plan.resolve({}, (part, binding) => {
          assert.deepEqual([part, binding], ['vm', 'dim']);
          return width;
        });
        live.applyAuthoredMixedChannels(channels, 0);
        assert.equal(live.hitPose('after', new Set()).matrix[4], width + 6);
      }
    } finally {
      live.destroy();
    }
  }));

test('repeated flow trees reuse geometry only for matching intrinsic measurements',async()=>{
  const {CoreFlowLayout}=await importAnimationSource('animation/production/CoreFlowLayout.ts');
  const nodes=[], followers=[];
  const add=source=>{
    const node={source,transform:{x:0,y:0,setPosition(x,y){this.x=x;this.y=y;}},visuals:[],opacity:1};
    nodes.push(node);
    return node;
  };
  for(const [i,width] of [12,12,32,12].entries()){
    add(box('root'+i,null,[100,24],{width:100,height:24},{resolveInitial:true}));
    add(box('label'+i,'root'+i,[10,10],{height:10},{measureText:true}));
    const component={text:String(i),fontSize:10};
    add({id:'text'+i,parent:'label'+i}).visuals.push({textRasterizer:{
      component,flowAnimated:false,flowFontRevision:0,evaluateDocument:()=>component,
      styleSample:()=>null,measureFlow:()=>[width,10],setFlowDelta(){},
    }});
    followers.push(add(box('after'+i,'root'+i,[10,10],{width:10,height:10},{order:1})));
  }
  const layout=new CoreFlowLayout(nodes);
  const update=layout.session.update.bind(layout.session);
  let solves=0;
  layout.session.update=(...args)=>{solves++;return update(...args);};
  layout.apply(nodes,0,new Map(),()=>{});
  assert.equal(solves,2);
  layout.dispose();
  assert.deepEqual(followers.map(n=>n.transform.x),[12,12,32,12]);
});
