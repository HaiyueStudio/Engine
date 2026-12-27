import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { stageReference } from './p0/browser-kit.mjs';
import { readRiv } from './conversion.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { artboard: { type: 'string' }, stateMachine: { type: 'string' } },
});
if (positionals.length !== 1 || !values.artboard || !values.stateMachine)
  throw Error('Supply input.riv --artboard name --stateMachine name');
const source = await readRiv(positionals[0]);
const dir = await mkdtemp(join(tmpdir(), 'rive-live-'));
const routes = new Map();
try {
  await stageReference(dir, '2.57.1');
  for (const [name, type] of [
    ['rive.js', 'text/javascript'],
    ['rive.wasm', 'application/wasm'],
  ])
    routes.set('/' + name, [type, await readFile(join(dir, name))]);
} finally {
  await rm(dir, { recursive: true, force: true });
}
for (const name of ['live-script-page.mjs', 'live-script-session.mjs', 'p0/load-file.mjs'])
  routes.set('/' + name, ['text/javascript', await readFile(new URL(name, import.meta.url))]);
routes.set('/source.riv', ['application/octet-stream', source]);
routes.set('/selection.json', ['application/json', JSON.stringify(values)]);
routes.set('/', [
  'text/html; charset=utf-8',
  '<!doctype html><html lang="zh"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Rive 实时脚本</title><style>body{margin:0;background:#181b20;color:white;font:16px system-ui}output{display:block;padding:8px}canvas{display:block;width:100vw;height:calc(100dvh - 44px);touch-action:none}</style><output>正在载入本地脚本…</output><canvas></canvas><script src="./rive.js"></script><script type="module" src="./live-script-page.mjs"></script></html>',
]);
const server = createServer((req, res) => {
  const port = server.address().port;
  if (req.headers.host !== '127.0.0.1:' + port || req.method !== 'GET' || !routes.has(req.url)) {
    res.writeHead(404);
    res.end();
    return;
  }
  const [type, body] = routes.get(req.url);
  res.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
});
server.listen(0, '127.0.0.1', () =>
  console.log('实时原稿预览 http://127.0.0.1:' + server.address().port + '/  (Ctrl+C 退出)'),
);
