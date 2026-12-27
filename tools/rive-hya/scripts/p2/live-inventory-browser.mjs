import { openLiveSession } from './live-script-session.mjs';
const result = document.querySelector('#result');

function mapItems(list, read) {
  return Array.from({ length: list.size }, (_, index) => {
    const item = list.item(index);
    try { return read(item); } finally { item.dispose(); }
  });
}

function inventoryState(session) {
  const itemState = item => ({
    model: item.model,
    position: ['numPositionX','numPositionY','numScaleX','numScaleY'].map(k => item.read('number',[k])),
    name: item.read('string', ['itemName']),
    category: item.read('string', ['itemCategory']),
    inactive: item.read('boolean', ['isDeactivate']),
  });
  const tiles = (owner, property) => mapItems(session.list([owner, property]), tile =>
    ({ position: ['numPositionX','numPositionY','numScaleX','numScaleY'].map(k => tile.read('number',[k])), items: mapItems(tile.list(['vmPropertyList']), itemState) }));
  const menu = session.list(['propertyOfMenuGrid', 'itemList']);
  return {
    mode: session.read('enum', ['mode']),
    menu: mapItems(menu, row => row.model === 'VMItemGrid' ? mapItems(row.list(['itemList']), itemState) : row.model),
    grid: mapItems(session.list(['propertyOfItemGrid', 'itemList']), itemState),
    weapon: tiles('propertyOfEquipment', 'weaponList'),
    bottom: tiles('propertyOfEquipment', 'bottomList'),
    backpack: tiles('propertyOfBackpackHealth', 'backpackList'),
    medical: tiles('propertyOfBackpackHealth', 'medicalList'),
  };
}

// Equal snapshots can come from either a shared model or two separate copies.
// Change the slot's model after the final capture and observe the source item.
function probeItemIdentity(session, slotIndex) {
  const grid = session.list(['propertyOfItemGrid', 'itemList']).item(0);
  try {
    const tile = session.list(['propertyOfEquipment', 'bottomList']).item(slotIndex);
    try {
      const equipped = tile.list(['vmPropertyList']).item(0);
      try {
        const key = ['itemName'];
        const original = equipped.read('string', key);
        const marker = grid.read('string', key) + original + '#identity';
        try {
          equipped.write('string', key, marker);
          if (equipped.read('string', key) !== marker) throw Error('Identity probe did not write its marker');
          return grid.read('string', key) === marker;
        } finally { equipped.write('string', key, original); }
      } finally { equipped.dispose(); }
    } finally { tile.dispose(); }
  } finally { grid.dispose(); }
}

try {
  rive.RuntimeLoader.setWasmUrl('./rive.wasm');
  rive.RuntimeLoader.setWasmFallbackUrl(null);
  const runtime = await rive.RuntimeLoader.awaitInstance();
  const bytes = new Uint8Array(await (await fetch('source.riv')).arrayBuffer());
  const runs = [];
  const firstPath = [
    [52, 69],
    [78, 91],
  ];
  for (const [gesture, path] of [
    ['idle', []],
    ['drop', firstPath],
    [
      'drop',
      [
        [65, 60],
        [105, 70],
      ],
    ],
    ['cancel', firstPath],
    ['release-outside', firstPath],
    ['store-left', [[75,85],[122,115]]],
    ['store-right', [[85,85],[144,115]]],
    ['cancel-loaded', firstPath],
    ['outside-loaded', firstPath],
  ]) {
    const canvas = document.createElement('canvas'),
      copy = document.createElement('canvas');
    canvas.width = copy.width = 256;
    canvas.height = copy.height = 160;
    const ctx = copy.getContext('2d', { willReadFrequently: true });
    const session = await openLiveSession(runtime, canvas, bytes, {
      artboard: 'Inventory',
      stateMachine: 'State Machine 1',
    });
    const frames = [], models = [], inputs = [];
    let sharesSourceItem;
    try {
      const delay = gesture.startsWith('store-') || gesture.endsWith('-loaded') ? 10 : 0;
      for (let i = 0; i < 14 + delay; i++) {
        const step = i - delay;
        const events = [];
        inputs.push(events);
        const pointer = (kind, x, y) => {
          events.push({kind, point:[x,y], pointerId:1, button:0});
          return session.pointer(kind,x,y,1);
        };
        if (path.length) {
          if (step === 5) pointer('pointer-move', 36, 57);
          if (step === 6) pointer('pointer-down', 36, 57);
          if (step === 7 || step === 8) pointer('pointer-move', ...path[step - 7]);
          if (step === 9) {
            if (gesture === 'cancel' || gesture === 'cancel-loaded') {
              events.push({kind:'pointer-cancel',pointerId:1,button:0});
              session.cancelPointer(1);
            }
            else if (gesture === 'release-outside' || gesture === 'outside-loaded') {
              pointer('pointer-exit', -256, -160);
              pointer('pointer-up', -256, -160);
            } else pointer('pointer-up', ...path[1]);
          }
          if (step === 11 && (gesture === 'cancel' || gesture === 'release-outside'))
            pointer('pointer-move', 50, 39);
        }
        session.advance(i === 0 ? 0 : 1 / 12);
        models.push(inventoryState(session));
        ctx.clearRect(0, 0, 256, 160);
        ctx.drawImage(canvas, 0, 0);
        const pixels = ctx.getImageData(0, 0, 256, 160).data;
        if (!pixels.some((a, j) => j % 4 === 3 && a > 0)) throw Error('Empty frame');
        frames.push(
          Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)), (x) =>
            x.toString(16).padStart(2, '0'),
          ).join(''),
        );
      }
      if (gesture.startsWith('store-'))
        sharesSourceItem = probeItemIdentity(session, gesture === 'store-left' ? 0 : 1);
      const player = ['propertyOfTopData', 'player', 'value'],
        mission = ['propertyOfTopData', 'mission', 'value'];
      const original = session.read('string', player),
        other = session.read('string', mission);
      session.write('string', player, 'Live test');
      session.advance(1 / 12);
      if (session.read('string', player) !== 'Live test' || session.read('string', mission) !== other)
        throw Error('Nested model write lost or leaked');
      session.write('string', player, original);
      const menu = session.list(['propertyOfMenuGrid', 'itemList']);
      const initialSize = menu.size;
      if (initialSize < 2) throw Error('Missing mixed menu list');
      const first = menu.item(0),
        second = menu.item(1);
      if (first.model === second.model) throw Error('Expected distinct typed menu entries');
      const category = second.read('number', ['categoryID']);
      const marker = category === 3 ? 4 : 3;
      second.write('number', ['categoryID'], marker);
      menu.move(1, 0);
      const moved = menu.item(0);
      if (moved.model !== second.model || moved.read('number', ['categoryID']) !== marker)
        throw Error('List move lost model identity or changes');
      moved.dispose();
      menu.remove(0);
      menu.insert(1, second);
      menu.replace(0, first);
      const restored = mapItems(menu, item => item.model);
      if (menu.size !== initialSize || restored[0] !== first.model || restored[1] !== second.model)
        throw Error('List edits did not restore the menu');
      second.write('number', ['categoryID'], category);
      first.dispose();
      second.dispose();
      let released = false;
      try {
        second.read('number', ['categoryID']);
      } catch {
        released = true;
      }
      if (!released) throw Error('Released item still accessible');
    } finally {
      session.dispose();
    }
    runs.push({ gesture, path, frames, models, inputs, sharesSourceItem });
  }
  for (let i = 0; i < 5; i++)
    if (new Set(runs.map((r) => r.frames[i])).size !== 1) throw Error('Control diverged before input');
  if (new Set(runs.map((r) => r.frames[8])).size !== 3)
    throw Error('The two live drag paths did not produce distinct output');
  if (runs[3].frames.some((hash, frame) => hash !== runs[4].frames[frame]))
    throw Error('Cancelled gesture diverged from exit and release outside the control');
  for (const run of runs.filter(r => r.gesture.startsWith('store-') || r.gesture.endsWith('-loaded'))) {
    const slot = ['store-left','store-right'].indexOf(run.gesture);
    const before = run.models[15], after = run.models.at(-1);
    if (!before.grid.length || before.mode !== 0 || !run.models.some(m => m.mode === 1) || after.mode !== 0)
      throw Error('Missing loaded-item drag and release for ' + run.gesture);
    const sizes = after.bottom.map(tile => tile.items.length);
    const expected = [0,1].map(i => Number(i === slot));
    if (JSON.stringify(sizes) !== JSON.stringify(expected) || after.grid.some((item, i) => item.inactive !== (slot >= 0 && i === 0)))
      throw Error('Incorrect model transfer after ' + run.gesture);
    if (['weapon','backpack','medical'].some(key => after[key].some(tile => tile.items.length)))
      throw Error('Unrelated slot changed after ' + run.gesture);
    if (slot >= 0 && after.bottom[slot].items[0].category !== before.grid[0].category)
      throw Error('Transferred unexpected item category');
  }
  result.textContent = JSON.stringify({ backend: 'Rive WebGL2 development reference', runs });
  result.dataset.status = 'captured';
} catch (e) {
  result.textContent = String(e.stack ?? e);
  result.dataset.status = 'failed';
}
