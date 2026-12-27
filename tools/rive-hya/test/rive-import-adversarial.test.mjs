import assert from 'node:assert/strict';
import test from 'node:test';

import { RiveImportError, importFrozenRiv, RIVE_OBJECTS, RIVE_PROPERTIES, RIVE_IMPORT_HARD_LIMITS } from '../dist/import/index.js';
import { EXTRA_FIELDS, EXTRA_OBJECTS } from '../dist/import/generated/registry-76.js';
import { readFrozenRiv } from '../dist/import/read-riv.js';
import { collectAssetCandidates } from '../dist/import/import-frozen-riv.js';

const vu = value => { let n = BigInt(value); const out = []; do { let b = Number(n & 127n); n >>= 7n; if (n) b |= 128; out.push(b); } while (n); return out; };
const text = value => [...new TextEncoder().encode(value)];
const str = value => [...vu(text(value).length), ...text(value)];
const blob = bytes => [...vu(bytes.length), ...bytes];
const u32 = value => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, value, true); return [...b]; };
const field = (key, payload) => [...vu(key), ...payload];
const object = (key, fields = []) => [...vu(key), ...fields.flat(), 0];
const riv = (objects = [], major = 7, minor = 3, toc = []) => {
  const out = [...text('RIVE'), ...vu(major), ...vu(minor), 0, ...toc.flatMap(item => vu(item.key)), 0];
  for (let i = 0; i < toc.length; i += 4) {
    let packed = 0;
    for (let slot = 0; slot < 4 && i + slot < toc.length; slot++) packed |= toc[i + slot].type << (slot * 2);
    out.push(...u32(packed));
  }
  return new Uint8Array([...out, ...objects.flat()]);
};

const code = expected => error => {
  assert.ok(error instanceof RiveImportError, error?.stack);
  assert.equal(error.code, expected);
  assert.equal(error.domain, 'animation-import');
  assert.ok(error.path.startsWith('$'));
  return true;
};

test('accepts known 7.0–7.6 wire layouts without relaxing owner, type or version checks', async () => {
  await assert.rejects(importFrozenRiv(riv([], 8, 3)), code('E_RIVE_FORMAT_MAJOR_UNSUPPORTED'));
  await assert.rejects(importFrozenRiv(riv([], 7, 7)), code('E_RIVE_FORMAT_MINOR_UNSUPPORTED'));
  for (const minor of [0,1,2,3,4,5,6]) {
    const result = await importFrozenRiv(riv([object(1)],7,minor));
    assert.equal(result.report.input.minor,minor);
    await assert.rejects(importFrozenRiv(riv([object(65535)],7,minor)),code('E_RIVE_UNKNOWN_OBJECT'));
    for (const key of [1098,709]) {
      await assert.rejects(importFrozenRiv(riv([object(1,[field(key,[1])])],7,minor)),code('E_RIVE_UNSUPPORTED_PROPERTY'));
    }
    const origin = riv([object(1,[field(9,u32(0)),field(10,u32(0))])],7,minor);
    if (!minor) await importFrozenRiv(origin);
    else await assert.rejects(importFrozenRiv(origin),code('E_RIVE_UNSUPPORTED_PROPERTY'));
  }
});

test('7.6 reader covers the full delta and validates wire type, owner and runtime-only fields', () => {
  assert.equal(new Set(RIVE_OBJECTS.map(o=>o.typeKey)).size,305);
  assert.equal(new Set(RIVE_PROPERTIES.map(p=>p.key)).size,700);
  assert.equal(EXTRA_FIELDS.length,82);
  assert.equal(EXTRA_OBJECTS.length,17);
  const parse=(row,toc=[])=>readFrozenRiv(riv([object(1),row],7,6,toc),RIVE_IMPORT_HARD_LIMITS,{});
  for(const [key,name] of EXTRA_OBJECTS) assert.equal(parse(object(key)).objects[1].source.name,name);
  const values={uint:vu(147),int:vu(3),bool:[1],string:str('文字'),bytes:blob([0,255]),double:u32(0x3f800000),color:u32(0x11223344)};
  for(const [key,name,owner,kind,serialized] of EXTRA_FIELDS) {
    const type=RIVE_OBJECTS.find(o=>o.lineage.includes(owner)).typeKey;
    const row=object(type,[field(key,values[kind])]);
    if(!serialized) {
      assert.throws(()=>parse(row),code('E_RIVE_UNSUPPORTED_PROPERTY'));
      continue;
    }
    const p=parse(row).objects[1].properties[0];
    assert.equal(p.source.name,name);
    assert.equal(p.source.owner,owner);
    if(kind==='int') assert.equal(p.numberValue,-2);
    assert.throws(()=>parse(row,[{key,type:kind==='double'?1:2}]),code('E_RIVE_TOC_INVALID'));
    const other=RIVE_OBJECTS.find(o=>!o.lineage.includes(owner));
    assert.throws(()=>parse(object(other.typeKey,[field(key,values[kind])])),code('E_RIVE_UNSUPPORTED_PROPERTY'));
  }
});

test('7.4 text, 7.5 image and 7.6 nested instancing requests are versioned independently', async () => {
  for (const minor of [3,4,5,6]) for (const flags of [undefined,0,1,2,3]) {
    const board=object(23,flags===undefined?[]:[field(1148,vu(flags))]);
    const {report}=await importFrozenRiv(riv([board,object(1)],7,minor));
    assert.deepEqual(report.formatFeatures,{
      honorsFitFontSizeResizesBox:minor>=4,imageListenerTargets:minor>=5,
      deferCollapsedNestedArtboards:minor>=6&&!!((flags??1)&1),
    });
    assert.notEqual(report.readerRegistry.publicCommit,report.compatibility.publicCommit);
  }
  assert.equal((await importFrozenRiv(riv([object(1)],7,6))).report.formatFeatures.deferCollapsedNestedArtboards,false);
});

test('module entries before and after payloads share bytes without hiding external resources', async () => {
  const entry=(name,extra=[])=>object(529,[field(203,str(name)),...extra]);
  const module=object(1071,[field(1087,vu(1))]);
  const contents=object(106,[field(212,blob([0,0,97,115,109,1,0,0,0]))]);
  const input=riv([entry('first'),module,contents,entry('second'),module,contents,entry('third'),object(1)]);
  const {report,assets}=await importFrozenRiv(input);
  assert.deepEqual(report.scriptModuleReferences.map(r=>[r.entry,r.moduleObjectId]),[
    ['first','object:00000001'],['second','object:00000001'],['third','object:00000004'],
  ]);
  assert.deepEqual(assets.map(a=>a.assetId),[1,3]);
  const parsed=readFrozenRiv(input,RIVE_IMPORT_HARD_LIMITS,{});
  assert.deepEqual(collectAssetCandidates(parsed,RIVE_IMPORT_HARD_LIMITS,{}).map(r=>r.request.assetId),[1,3]);
  for(const rows of [[entry('unresolved')],[module,entry('missing')],[module,contents,entry('cdn',[field(359,blob([1]))])],
    [module,contents,entry('')],[module,contents,object(105)]]) {
    await assert.rejects(importFrozenRiv(riv([...rows,object(1)],7,6)),code('E_RIVE_ASSET_LICENSE'));
  }
  await assert.rejects(importFrozenRiv(input,{limits:{totalResolvedAssetBytes:10}}),code('E_RIVE_LIMIT_EXCEEDED'));
});

test('supplemental field declarations retain bool, enum and hierarchy checks', async () => {
  const result = await importFrozenRiv(riv([
    object(438,[field(709,vu(1))]),object(1),object(451,[field(1098,[1])]),
  ]));
  assert.deepEqual(result.report.registryCoverage.encounteredObjectTypeKeys,[1,438,451]);
  await assert.rejects(importFrozenRiv(riv([object(1),object(451,[field(1098,[2])])])),code('E_RIVE_TOC_INVALID'));
  await importFrozenRiv(riv([object(1),object(437),object(449),object(2),object(2,[field(5,vu(3))])]));
  await assert.rejects(importFrozenRiv(riv([object(1),object(437),object(2,[field(5,vu(1))])])),code('E_RIVE_REFERENCE_INVALID'));
});

test('legacy script inputs must immediately follow a file-level converter or its other inputs', async () => {
  const inputs=[object(611),object(631),object(627)];
  await importFrozenRiv(riv([object(629),...inputs,object(1)],7,0));
  await importFrozenRiv(riv([object(629),object(611),object(447),object(627),object(1)],7,0));
  await assert.rejects(importFrozenRiv(riv([object(629),object(447),object(627),object(1)],7,0)),code('E_RIVE_REFERENCE_INVALID'));
  for (const prefix of [[],[object(629),object(437)],[object(629),object(526)]]) {
    await assert.rejects(importFrozenRiv(riv([...prefix,...inputs,object(1)],7,0)),code('E_RIVE_REFERENCE_INVALID'));
  }
});

test('rejects malformed fingerprint, truncation, varint overflow, and ToC conflict/duplicates', async () => {
  await assert.rejects(importFrozenRiv(new Uint8Array(text('NOPE'))), code('E_RIVE_INVALID_FINGERPRINT'));
  await assert.rejects(importFrozenRiv(new Uint8Array([...text('RIVE'), ...Array(10).fill(0x80)])), code('E_RIVE_VARINT_OVERFLOW'));
  await assert.rejects(importFrozenRiv(riv([object(1, [field(4, [...vu(5), 65, 66])])])), code('E_RIVE_TRUNCATED'));
  await assert.rejects(importFrozenRiv(riv([], 7, 3, [{ key: 4, type: 0 }])), code('E_RIVE_TOC_INVALID'));
  await assert.rejects(importFrozenRiv(riv([], 7, 3, [{ key: 4, type: 1 }, { key: 4, type: 1 }])), code('E_RIVE_TOC_INVALID'));
});

test('random unknown object ids and property ids can never become no-ops', async () => {
  for (const key of [65535, 65001, 64007, 63011]) {
    await assert.rejects(importFrozenRiv(riv([object(key)])), code('E_RIVE_UNKNOWN_OBJECT'));
    await assert.rejects(importFrozenRiv(riv([object(1, [field(key, [])])])), code('E_RIVE_UNKNOWN_PROPERTY'));
  }
  await assert.rejects(importFrozenRiv(riv([], 7, 3, [{ key: 65535, type: 0 }])), code('E_RIVE_UNKNOWN_PROPERTY'));
  await assert.rejects(importFrozenRiv(riv([object(1, [field(70, [])])])), code('E_RIVE_UNSUPPORTED_PROPERTY'));
});

test('only accepted runtime-null object 526 is consumed, budgeted, and reported without entering neutral IR', async () => {
  const result = await importFrozenRiv(riv([
    object(526, [field(565, vu(9)), field(65000, vu(12))]),
    object(1),
  ], 7, 3, [{ key: 65000, type: 0 }]));
  assert.equal(result.report.counts.objects, 1);
  assert.equal(result.report.counts.runtimeNullObjects, 1);
  assert.equal(result.ir.objects.length, 1);
  assert.deepEqual(result.report.runtimeNullObjects, [{
    sourceObjectIndex: 0,
    sourceTypeKey: 526,
    status: 'consumed-runtime-null',
    sourcePropertyKeys: [565, 65000],
  }]);
  assert.equal(JSON.stringify(result.ir).includes('65000'), false);
  await assert.rejects(
    importFrozenRiv(riv([object(526), object(1)]), { limits: { objects: 1 } }),
    code('E_RIVE_LIMIT_EXCEEDED'),
  );
});

test('reference range, hierarchy cycles, and depth bombs are exact failures', async () => {
  await assert.rejects(importFrozenRiv(riv([object(1), object(2, [field(5, vu(99))])])), code('E_RIVE_REFERENCE_INVALID'));
  await assert.rejects(importFrozenRiv(riv([
    object(1), object(2, [field(5, vu(2))]), object(2, [field(5, vu(1))]),
  ])), code('E_RIVE_REFERENCE_CYCLE'));
  const chain = [object(1)];
  for (let index = 1; index < 8; index++) chain.push(object(2, [field(5, vu(index - 1))]));
  await assert.rejects(importFrozenRiv(riv(chain), { limits: { referenceDepth: 3 } }), code('E_RIVE_LIMIT_EXCEEDED'));
});

test('accepts file-level view-model/scroll-physics objects without weakening component hierarchy checks', async () => {
  const result = await importFrozenRiv(riv([
    object(437, [field(4, str('root model'))]),
    object(442),
    object(449),
    object(525),
    object(1),
  ]));
  assert.equal(result.ir.dataModels.length, 3);
  assert.equal(result.ir.constraints.length, 0);
  assert.deepEqual(result.report.registryCoverage.encounteredObjectTypeKeys, [1, 437, 442, 449, 525]);

  await assert.rejects(
    importFrozenRiv(riv([object(2)])),
    error => error.code === 'E_RIVE_REFERENCE_INVALID' && /outside an artboard hierarchy/u.test(error.message),
  );
});

test('object/property/list budgets fire before the next materialization', async () => {
  await assert.rejects(importFrozenRiv(riv([object(1), object(2)]), { limits: { objects: 1 } }), code('E_RIVE_LIMIT_EXCEEDED'));
  await assert.rejects(importFrozenRiv(riv([object(1, [field(4, str('a')), field(7, u32(0))])]), { limits: { propertyAssignments: 1 } }), code('E_RIVE_LIMIT_EXCEEDED'));
  await assert.rejects(importFrozenRiv(riv([object(643, [field(920, blob([0, 0, 0, 0]))])]), { limits: { listItems: 3 } }), code('E_RIVE_LIMIT_EXCEEDED'));
  await assert.rejects(importFrozenRiv(riv([object(1), object(92), object(92)]), { limits: { artboardInstances: 1 } }), code('E_RIVE_LIMIT_EXCEEDED'));
  await assert.rejects(importFrozenRiv(riv([object(1)]), { limits: { decodedWorkingSetBytes: 64 } }), code('E_RIVE_LIMIT_EXCEEDED'));
});

test('truncation fuzz corpus produces only success or structured RiveImportError', async () => {
  const seed = riv([object(1, [field(4, str('fuzz'))]), object(2, [field(5, vu(0))])]);
  for (let length = 0; length <= seed.length; length++) {
    try {
      await importFrozenRiv(seed.slice(0, length));
    } catch (error) {
      assert.ok(error instanceof RiveImportError, `length=${length}: ${error?.stack}`);
    }
  }
  let state = 0x12345678;
  for (let sample = 0; sample < 64; sample++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const mutated = seed.slice();
    mutated[state % mutated.length] ^= (state >>> 8) & 0xff;
    try { await importFrozenRiv(mutated); } catch (error) { assert.ok(error instanceof RiveImportError); }
  }
});
