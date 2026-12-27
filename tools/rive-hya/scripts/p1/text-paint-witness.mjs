import { readFrozenRiv } from '../../dist/import/read-riv.js';
import { RIVE_IMPORT_HARD_LIMITS } from '../../dist/import/index.js';

// The pinned text fixtures have one artboard and opaque solid paints. Only RGB is
// tagged. Ownership comes from Rive component parent slots; file order is never
// used as a predicted paint order. Preserve geometry, alpha, clocks and inputs.
export function makeTextPaintWitness(bytes, allowTransparency = false) {
  const { objects } = readFrozenRiv(bytes, RIVE_IMPORT_HARD_LIMITS, {});
  const boards = objects.filter(o => o.source.name === 'Artboard');
  if (boards.length !== 1) throw Error('Text paint witness requires a single artboard');
  const slots = objects.slice(objects.indexOf(boards[0])).filter(o => o.source.lineage.includes('Component'));
  const colors = {}, chunks = [];
  let cursor = 0;
  for (const paint of slots.filter(o => o.source.name === 'SolidColor')) {
    let owner = paint;
    while (!['Text', 'Artboard', 'LayoutComponent', 'Shape'].includes(owner.source.name))
      owner = slots[owner.properties.find(p => p.source.name === 'parentId')?.numberValue ?? 0];
    const color = paint.properties.find(p => p.source.name === 'colorValue');
    const start = color?.valueOffset ?? paint.terminatorOffset;
    const original = color ? new DataView(bytes.buffer, bytes.byteOffset + start, 4).getUint32(0, true) : 0xff747474;
    if (!allowTransparency && (original >>> 24) !== 255) throw Error('Tagged paint requires an opaque source');
    const marker = paint.sourceObjectIndex + 1;
    if (marker > 0xffffff) throw Error('Paint marker overflow');
    const hex = n => '#' + n.toString(16).padStart(6, '0');
    colors[hex(marker)] = { owner: owner.neutralObjectId, original: hex(original & 0xffffff) };
    const replacement = Buffer.alloc(color ? 4 : 5);
    // SolidColor.colorValue is frozen wire key 37; absent values use its default.
    if (!color) replacement[0] = 37;
    replacement.writeUInt32LE((original >>> 24) * 0x1000000 + marker, color ? 0 : 1);
    chunks.push(bytes.subarray(cursor, start), replacement);
    cursor = start + (color ? 4 : 0);
  }
  if (!Object.keys(colors).length) throw Error('No author paints to observe');
  return { bytes: Buffer.concat([...chunks, bytes.subarray(cursor)]), colors };
}
