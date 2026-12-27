import test from 'node:test';
import assert from 'node:assert/strict';
import {loadResponsiveLayoutModules} from './responsive-layout-fixture.mjs';
import {dataBindingFixture, loadG07Modules} from './data-binding-parity-fixture.mjs';

const [layout, data] = await Promise.all([loadResponsiveLayoutModules(), loadG07Modules()]);
const {ProductionDataOwner, ProductionFrameTransaction} = layout.frameProduction;

test('pure explicit bindings invalidate on same-frame writes and retry after rollback', () => {
  const doc = dataBindingFixture();
  const source = {mode:'explicit', instance:'root-local', path:['enabled']};
  doc.bindings.push({id:'inverse', target:'button', targetPath:['inverse'], source, converter:'not', direction:'read'},
    {id:'write-enabled', target:'button', targetPath:['sink'], source, direction:'write'});
  const owner = new ProductionDataOwner(data.data.parseHyaDataBinding(doc));
  const seen = [];
  let change = false, reject = false;
  const frame = new ProductionFrameTransaction([...owner.stages('data'), {
    id:'reader', phase:'state-timeline', prepare() {
      const before = owner.readBindingPrepared('inverse');
      if (change) owner.writeStateAction('write-enabled',false);
      seen.push([before,owner.readBindingPrepared('inverse')]);
      if (reject) throw Error('retry');
      return {commit(){},rollback(){}};
    },
  }]);
  const step = sequence => frame.advance({sequence,deltaSeconds:1/60,viewport:[320,240],dpr:1});
  try {
    step(1);
    step(2);
    change = reject = true;
    assert.throws(() => step(3), /retry/);
    assert.equal(owner.read('root-local',['enabled']),true);
    reject = false;
    step(3);
    change = false;
    step(4);
    owner.run(write=>write.set('root-local',['enabled'],true));
    step(5);
    assert.deepEqual(seen,[[false,false],[false,false],[false,true],[false,true],[true,true],[false,false]]);
  } finally {frame.dispose(); owner.dispose();}
});
