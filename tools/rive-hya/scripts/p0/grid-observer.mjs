import { RIVE_OBJECTS, RIVE_PROPERTIES } from '../../dist/import/registry.js';
import { sha256 } from '../conversion.mjs';

// The official fixture has no paint and the WASM API cannot address its unnamed layout cell.
// Append a white rectangle under that cell; its existing clip reveals its extent. The unchanged
// original is always rendered separately. These component slots belong to this immutable input.
export function observeGrid(input) {
  if (sha256(input) !== GRID_HASH) throw Error('Grid observer requires the frozen fixture');
  const extra = [];
  function uint(n) {
    do {
      const b = n & 127;
      n >>>= 7;
      extra.push(b | (n ? 128 : 0));
    } while (n);
  }
  function record(type, fields) {
    const object = RIVE_OBJECTS.find((o) => o.name === type);
    uint(object.typeKey);
    for (const [name, value] of Object.entries(fields)) {
      const p = RIVE_PROPERTIES.find((v) => v.name === name && object.lineage.includes(v.owner));
      uint(p.key);
      if (p.wireKind === 'double') {
        const bytes = Buffer.alloc(4);
        bytes.writeFloatLE(value);
        extra.push(...bytes);
      } else if (p.wireKind === 'color') extra.push(255, 255, 255, 255);
      else uint(value);
    }
    uint(0);
  }
  record('Shape', { parentId: 6 });
  record('Rectangle', { parentId: 10, width: 2000, height: 2000, originX: 0, originY: 0 });
  record('Fill', { parentId: 10 });
  record('SolidColor', { parentId: 12, colorValue: 0xffffffff });
  return Buffer.concat([input, Uint8Array.from(extra)]);
}
const GRID_HASH = '02dca529414c584c38e7c438e501e276d89337588d9042381120d330784380d0';
