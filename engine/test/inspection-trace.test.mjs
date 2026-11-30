import test from 'node:test';
import assert from 'node:assert/strict';
import { importEngineSource } from './helpers/internal-source.mjs';

const { createInspectionChannel } = await importEngineSource('core/InspectionTrace.ts');
const { GuiInputDomain } = await importEngineSource('gui/input/GuiInputDomain.ts');

test('capture leases isolate owners, retain the last 32 samples and stop independently', () => {
  const channel = createInspectionChannel(), owner = {}, other = {};
  const first = channel.open(owner), separate = channel.open(other);
  for (let i = 0; i < 34; i++) channel.record(owner, i);
  const second = channel.open(owner);
  channel.record(owner, 34);
  const snapshot = first.snapshot();
  assert.equal(snapshot.length, 32);
  assert.deepEqual([snapshot[0], snapshot.at(-1)], [3, 34]);
  snapshot.length = 0;
  assert.equal(first.snapshot().length, 32);
  first.dispose();
  first.dispose();
  assert.equal(channel.active(owner), true);
  assert.deepEqual(second.snapshot(), [34]);
  assert.deepEqual(separate.snapshot(), []);
  second.dispose();
  assert.equal(channel.active(owner), false);
  separate.dispose();
});

test('GUI routing captures focus consumption and never records printable keys or event payloads', () => {
  const domain = GuiInputDomain.for({});
  const lease = domain.openInputTrace();
  domain.trace('next', null, true, 'focus-navigation');
  domain.routeKeyboard({type:'keydown', key:'秘', code:'KeyM'});
  domain.routeKeyboard({type:'keyup', key:'秘', code:'KeyM'});
  domain.routeKeyboard({type:'keydown', key:'Tab', code:'Tab'});
  const records = lease.snapshot();
  assert.equal(records[0].consumer, 'focus-navigation');
  assert.deepEqual(records.slice(1).map(record => record.event), ['keydown', 'keyup', 'keydown/Tab']);
  assert.doesNotMatch(JSON.stringify(records), /秘|KeyM/);
  lease.dispose();
});
