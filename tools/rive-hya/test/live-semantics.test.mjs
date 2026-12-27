import test from 'node:test';
import assert from 'node:assert/strict';
import { modelCallbacks, scriptPrograms } from '../scripts/live-conditions.mjs';
import { lowerBoundCore, scalarBindings } from '../scripts/bound-properties.mjs';
import { createHyaData } from '@haiyue/extensions/hya-data';

test('authored trigger counters start idle; listener writes and the ordered trigger comparison reference the real property',()=>{
  let sequence=0;
  const r=(name,fields={})=>({visit:{sourceName:name,neutralObjectId:'r'+sequence++},fields});
  const field={type:'bytes',base64:'AAA='};
  const write=r('ListenerViewModelChange'), condition=r('TransitionViewModelCondition');
  const rows=[r('ViewModel',{name:'M'}),r('ViewModelPropertyTrigger',{name:'fire'}),r('ViewModelInstance',{name:'I'}),
    r('ViewModelInstanceTrigger',{propertyValue:17}),r('BindablePropertyTrigger'),
    r('DataBindContext',{flags:1,propertyKey:686,sourcePathIds:field}),write,condition,r('BindablePropertyTrigger'),
    r('DataBindContext',{propertyKey:686,sourcePathIds:field}),r('TransitionPropertyViewModelComparator'),r('TransitionValueTriggerComparator')];
  const src=scalarBindings(rows,{partial:true,unbound:true}),callbacks=modelCallbacks(rows,src,new Map());
  assert.equal(src.document.instances[0].values.fire,false);
  assert.equal(callbacks.get(write).pulse,true);
  assert.equal(callbacks.get(condition).type,'trigger');
});

test('a hidden text or run cannot create a dangling composition alias',()=>{
  const slots=new Map(),texts=new Set(),entries=[],targets=[];
  for (const [i,hidden] of ['text','run','neither'].entries()) {
    const objectId='label-'+i;
    texts.add(objectId);
    slots.set(i*2,{objectId,sourceName:'Text',nodeEligible:hidden!=='text',sourceObjectId:objectId,fields:{}});
    slots.set(i*2+1,{sourceName:'TextValueRun',sourceObjectId:'run-'+i,nodeEligible:hidden!=='run',fields:{parentId:i*2}});
    entries.push({record:{visit:{neutralObjectId:'binding-'+i}},owner:{visit:{neutralObjectId:'run-'+i}},key:268,kind:'string',property:'value'});
  }
  const mapped=lowerBoundCore({entries,bind:(_id,_property,target)=>targets.push(target)},slots,new Map(),texts);
  assert.deepEqual(targets,['label-2']);
  assert.deepEqual([...mapped],['binding-2']);
});

test('custom enums preserve their ordered domain and default; aliased and out-of-domain values stay unrepresented', () => {
  const row = (sourceName, fields = {}) => ({ visit: { sourceName }, fields });
  const rows = [
    row('DataEnumCustom', { name: 'Mode' }),
    row('DataEnumValue', { key: 'Idle' }),
    row('DataEnumValue', { key: 'Active' }),
    row('ViewModel', { name: 'Controls' }),
    row('ViewModelPropertyEnumCustom', { name: 'mode', enumId: 0 }),
    row('ViewModelInstance', { name: 'Defaults' }),
    row('ViewModelInstanceEnum', { propertyValue: 1 }),
  ];
  const options = { unbound: true };
  const { document } = scalarBindings(rows, options);
  assert.deepEqual(document.enums[0].values, [
    { key: 'Idle', value: 0 },
    { key: 'Active', value: 1 },
  ]);
  const owner = createHyaData(document);
  try {
    assert.equal(owner.read('Defaults', ['mode']), 1);
    owner.run((w) => w.set('Defaults', ['mode'], 0));
    owner.advance(0);
    assert.equal(owner.read('Defaults', ['mode']), 0);
    assert.throws(() => {
      owner.run((w) => w.set('Defaults', ['mode'], 2));
      owner.advance(0);
    });
  } finally {
    owner.dispose();
  }
  rows.at(-1).fields.propertyValue = 4;
  assert.equal(scalarBindings(rows, options), null);
  rows[2].fields.value = 'display-alias';
  assert.equal(scalarBindings(rows, options), null);
});

test('number comparisons preserve the operand order; incomplete or converted conditions have no mapping', () => {
  function condition(reverse = false, hasBinding = true, mixed = false) {
    const row = (sourceName, fields = {}) => ({ visit: { sourceName, neutralObjectId: sourceName }, fields });
    const test = row('TransitionViewModelCondition', { opValue: 4 }),
      owner = row('BindablePropertyNumber');
    const ctx = row('DataBindContext'),
      ref = row('TransitionPropertyViewModelComparator'),
      value = row('TransitionValueNumberComparator', { value: 31 });
    const rows = [test, ...(reverse ? [value, owner, ctx, ref] : [owner, ctx, ref, value])];
    if (mixed) rows.push(value);
    const source = {
      document: { models: [{ properties: [] }] },
      entries: hasBinding ? [{ owner, record: ctx, key: 636, kind: 'number', property: 'size' }] : [],
    };
    return modelCallbacks(rows, source, new Map()).get(test);
  }
  assert.equal(condition().comparator, 'less');
  assert.equal(condition(true).comparator, 'greater');
  assert.equal(condition(true).value, 31);
  assert.equal(condition(false, false), undefined);
  assert.equal(condition(false, true, true), undefined);
});

test('script names alone and forged aggregate signatures cannot enable a live callback', async () => {
  const records = [
    { index: 0, visit: { sourceName: 'ScriptAsset' }, fields: { name: 'TimelineCondition' } },
    {
      index: 1,
      visit: { sourceName: 'FileAssetContents' },
      fields: {
        bytes: { type: 'bytes', base64: 'AAcD' },
        signature: {
          type: 'bytes',
          base64: 'mLaW+k3qB1KztPF8IEQjipKXJ9AHVGN2wXSS7skWH0EyrnYJYnInV7fvcDasRJWyIbQyMU4V6fV/f6WDaSnVCw==',
        },
      },
    },
  ];
  assert.equal((await scriptPrograms(records)).size, 0);
});
