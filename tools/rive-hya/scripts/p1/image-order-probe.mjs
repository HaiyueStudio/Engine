import { waitForReferenceImages } from './load-file.mjs';

// Recolour the two coincident masks independently. With equal alpha, ordinary
// source-over gives the front paint more weight in either colour assignment.
async function mark(runtime, images, names) {
  if (images.length !== 2 || !names.every(name => images.some(i => i.asset.name === name)))
    throw Error('Expected both named embedded images');
  const [first, second] = images.map(i => i.bytes);
  if (first.length !== second.length || !first.every((b,i) => b === second[i]))
    throw Error('Image order probe requires identical source masks');
  for (const {asset, bytes} of images) {
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    try { ctx.drawImage(bitmap,0,0); } finally { bitmap.close(); }
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = asset.name === names[0] ? 'rgba(255,0,0,0.5)' : 'rgba(0,255,0,0.5)';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    const png = await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
    const before = new Set(runtime.images?.values() ?? []);
    const data = new Uint8Array(await png.arrayBuffer());
    const image = await new Promise(resolve => runtime.decodeImage(data,resolve));
    try { await waitForReferenceImages(runtime,before); asset.setRenderImage(image); }
    finally { image.unref(); }
  }
}

function measureOverlap(raw) {
  let red = 0, green = 0;
  for (let i = 0; i < raw.length; i += 4) {
    if (raw[i+3] < 32 || Math.min(raw[i],raw[i+1]) < 16) continue;
    if (raw[i] > raw[i+1]+4) red++;
    if (raw[i+1] > raw[i]+4) green++;
  }
  return {red,green};
}

export async function observeImageOrder(capture, asset, original) {
  const names = Object.keys(asset.imageOrderOwners);
  const captures = [];
  for (const order of [names, [...names].reverse()]) {
    const observe = Object.assign(raw => measureOverlap(raw), {prepareImages: (rt,images) => mark(rt,images,order)});
    const run = await capture(asset,asset.steps,observe);
    if (run.error || run.observations.length !== asset.steps.length) throw Error(run.error ?? 'Incomplete image order probe');
    captures.push(run.observations);
  }
  for (const [i,frame] of original.observations.entries()) {
    const samples = captures.map(run => run[i]);
    if (!samples.every(s => s.id === frame.id)) throw Error('Image order probe clock mismatch');
    const [a,b] = samples.map(s => s.image);
    frame.imageOrderWitness = {forward:a,reverse:b};
    const red = a.red > 0 && !a.green && b.green > 0 && !b.red;
    const green = a.green > 0 && !a.red && b.red > 0 && !b.green;
    if (red || green) frame.logicalOrder = (red ? [...names].reverse() : names).map(n => asset.imageOrderOwners[n]);
  }
}
