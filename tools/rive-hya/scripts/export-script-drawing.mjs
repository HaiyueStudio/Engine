// A presentation-only derivative for a chosen artboard, viewport, clock and initial model.
// This explicit export is independent of the semantic converter and its script gates.
import { parseArgs } from 'node:util';
import { mkdir, mkdtemp, copyFile, readFile, writeFile, rename, rm, lstat, stat } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseAnimation, encodeAnimationBinary } from '@haiyue/animation-spec';
import { encodeHyaComposition } from '@haiyue/animation-spec/hya-production';
import { importFrozenRiv } from '../dist/import/index.js';
import { prepareBrowser } from './p0/browser-kit.mjs';
import { readRiv, sha256 } from './conversion.mjs';
import { drawingInputs, frameStarts } from './drawing-inputs.mjs';

const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(
    ['engine', 'artboard', 'animation', 'stateMachine', 'width', 'height', 'frames', 'fps', 'inputs'].map(
      (k) => [k, { type: 'string' }],
    ),
  ),
});
if (positionals.length !== 2 || !v.artboard)
  throw Error(
    'Usage: export:script-drawing -- input.riv new-folder --artboard name [--width 256 --height 256 --frames 12 --fps 12 --engine engine-checkout]',
  );
function integer(value, fallback, max) {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > max)
    throw RangeError('Invalid capture dimension, frame count or rate');
  return n;
}
const width = integer(v.width, 256, 2048),
  height = integer(v.height, 256, 2048),
  fps = integer(v.fps, 12, 120),
  frames = integer(v.frames, 12, 300);
const tileWidth = width + 2,
  tileHeight = height + 2;
const columns = Math.min(
  frames,
  Math.floor(4096 / tileWidth),
  Math.max(1, Math.ceil(Math.sqrt((frames * tileHeight) / tileWidth))),
);
const aw = columns * tileWidth,
  ah = Math.ceil(frames / columns) * tileHeight;
if (aw * ah > 8_388_608 || ah > 4096)
  throw RangeError('Drawing atlas exceeds the 4096 edge or 8M pixel budget');
const bytes = await readRiv(positionals[0]),
  destination = resolve(positionals[1]);
if (
  await lstat(destination).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  })
)
  throw Error('Choose a new output directory');
const { report, ir } = await importFrozenRiv(bytes);
const raw = new Map(ir.objects.map((o) => [o.id, o]));
const name = (r) => {
  const field = r.properties.find((p) => p.sourceName === 'name')?.neutralFieldIds[0];
  return raw.get(r.neutralObjectId)?.properties.find((p) => p.id === field)?.value.value;
};
const boards = report.objects.filter((o) => o.sourceName === 'Artboard' && name(o) === v.artboard);
if (boards.length !== 1) throw Error('Expected exactly one matching source artboard');
const start = report.objects.indexOf(boards[0]) + 1,
  next = report.objects.findIndex((o, i) => i >= start && o.sourceName === 'Artboard');
const scope = report.objects.slice(start, next < 0 ? undefined : next);
const drawables = scope.filter((o) => o.sourceName === 'ScriptedDrawable').map((o) => o.neutralObjectId);
const effects = scope.filter(o => ['ScriptedLayout','ScriptedInterpolator','ScriptedPathEffect'].includes(o.sourceName))
  .map(o => ({type:o.sourceName, objectId:o.neutralObjectId}));
if (!drawables.length && !effects.length) throw Error('Selected artboard has no authored drawing, layout, path or interpolation callback');
const scriptAssets = report.objects.flatMap((r, i) => {
  if (r.sourceName !== 'ScriptAsset') return [];
  const contents = report.objects[i + 1];
  if (contents?.sourceName !== 'FileAssetContents') return [];
  const field = contents.properties.find((p) => p.sourceName === 'bytes')?.neutralFieldIds[0];
  const payload = raw.get(contents.neutralObjectId)?.properties.find((p) => p.id === field)?.value;
  return payload?.type === 'bytes'
    ? [{ name: name(r), sha256: sha256(Buffer.from(payload.base64, 'base64')) }]
    : [];
});
if (!scriptAssets.length) throw Error('Missing embedded script assets for this drawing');
for (const [key, type] of [
  ['animation', 'LinearAnimation'],
  ['stateMachine', 'StateMachine'],
])
  if (v[key] && !scope.some((o) => o.sourceName === type && name(o) === v[key]))
    throw Error('Unknown ' + key);
const selection = Object.fromEntries(
  ['artboard', 'stateMachine', 'animation'].filter((k) => v[k]).map((k) => [k, v[k]]),
);
if (v.inputs && (await stat(v.inputs)).size > 1048576) throw RangeError('Input recording exceeds 1 MiB');
const inputs = drawingInputs(v.inputs ? JSON.parse(await readFile(v.inputs, 'utf8')) : [], frames);
if (inputs.some((r) => r.inputs?.length) && !selection.stateMachine)
  throw Error('Pointer replay requires an authored state machine');
const config = { selection, width, height, frames, fps, columns, scriptAssets, inputs };
const here = dirname(fileURLToPath(import.meta.url)),
  engine = resolve(v.engine ?? join(here, '../../..'));
const { runChromeWebGpuFixture } = await import(
  pathToFileURL(join(engine, 'scripts/webgpu-gate/chrome-runner.mjs'))
);
await mkdir(dirname(destination), { recursive: true });
const stage = await mkdtemp(join(dirname(destination), '.drawing-')),
  out = join(stage, 'output');
try {
  const reference = await prepareBrowser(stage, engine, '2.57.1');
  for (const name of ['official.mjs','load-file.mjs']) await copyFile(join(here,'p0',name), join(stage,name));
  await copyFile(join(here, 'script-drawing-browser.mjs'), join(stage, 'browser.mjs'));
  await writeFile(
    join(stage, 'index.html'),
    '<pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./browser.mjs"></script>',
  );
  await writeFile(join(stage, 'source.riv'), bytes);
  await mkdir(join(out, 'assets'), { recursive: true });
  async function capture(mode) {
    await writeFile(join(stage, 'config.json'), JSON.stringify({ ...config, mode }));
    return runChromeWebGpuFixture({
      root: stage,
      fixture: 'index.html',
      acceptedStatuses: ['captured'],
      timeoutMs: 180000,
    });
  }
  const png = Buffer.from((await capture('capture')).png, 'base64'),
    digest = sha256(png),
    path = 'assets/' + digest;
  if (png.readUInt32BE(16) !== aw || png.readUInt32BE(20) !== ah) throw Error('Atlas dimensions mismatch');
  await writeFile(join(out, path), png);
  const tile = (i) => [
    ((i % columns) * tileWidth + 1) / aw,
    (Math.floor(i / columns) * tileHeight + 1) / ah,
    width / aw,
    height / ah,
  ];
  const indices = Array.from({ length: frames }, (_, i) => i);
  const core = {
    format: 'haiyue-animation',
    version: '1.0',
    name: v.artboard,
    canvas: { width, height, coordinateSystem: 'screen-y-down' },
    duration: frames / fps,
    frameRate: fps,
    endBehavior: 'hold',
    resources: [
      {
        id: 'atlas',
        type: 'image',
        uri: path,
        mimeType: 'image/png',
        width: aw,
        height: ah,
        integrity: 'sha256-' + digest,
      },
    ],
    nodes: [
      {
        id: 'drawing',
        components: [
          {
            type: 'sprite2d',
            resource: 'atlas',
            size: [width, height],
            position: [width / 2, height / 2],
            uvRect: tile(0),
            ...(frames > 1 && {
              uvRectTrack: {
                times: frameStarts(frames, fps),
                valueSize: 4,
                interpolation: 'step',
                values: indices.flatMap(tile),
              },
            }),
          },
        ],
      },
    ],
    tracks: [],
  };
  const encoded = encodeAnimationBinary(core);
  parseAnimation(encoded);
  const hya = new Uint8Array(encoded);
  const composition = encodeHyaComposition({
    format: 'haiyue-composition',
    version: 1,
    parts: [
      {
        id: 'core',
        extension: 'org.haiyue.animation-core@1',
        document: core,
        required: true,
        requires: [],
        dependencies: [],
      },
    ],
    targets: [],
  });
  await writeFile(join(out, 'animation.hya'), hya);
  await writeFile(join(out, 'composition.json'), composition);
  await writeFile(
    join(out, 'manifest.json'),
    JSON.stringify({
      format: 'haiyue-script-drawing-clip',
      version: 1,
      hya: 'animation.hya',
      composition: 'composition.json',
      assets: [{ path, byteLength: png.length, sha256: digest }],
    }),
  );
  const replay = await capture('verify');
  if (replay.differences.length !== frames || replay.differences.some((f) => f.overBudget))
    throw Error('Native HYA vs independent Rive replay: ' + JSON.stringify(replay));
  if (!replay.scriptControl.observed)
    throw Error('No visible contribution from the embedded scripts was observed over the selected interval.');
  await writeFile(
    join(out, 'drawing-report.json'),
    JSON.stringify(
      {
        representation: 'sampled-artboard-drawing',
        interactive: false,
        sourceSha256: sha256(bytes),
        drawables,
        effects,
        config,
        reference,
        hyaSha256: sha256(hya),
        atlasSha256: digest,
        replay,
      },
      null,
      2,
    ),
  );
  await writeFile(join(out,'script-delivery.json'),JSON.stringify({
    version:1, scope:'sampled-artboard', coverage:'baked', liveSourceIncluded:false,
    externalRuntime:null, fixedSequenceOnly:true, interactive:false,
    sourceSha256:sha256(bytes), hyaSha256:sha256(hya), verifiedFrames:frames,
    fidelity:'verified-samples-only', evidence:'drawing-report.json',
  },null,2)+'\n');
  await rename(out, destination);
  console.log(
    JSON.stringify({
      destination,
      verifiedFrames: frames,
      maxDelta: Math.max(...replay.differences.map((f) => f.maxDelta)),
    }),
  );
} finally {
  await rm(stage, { recursive: true, force: true });
}
