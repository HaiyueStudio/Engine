import assert from 'node:assert/strict';
import test from 'node:test';
import { chromeCanvasArguments, connectCdp } from './chrome-runner.mjs';

test('Linux SwiftShader canvas capture explicitly selects the verified ANGLE interop path', () => {
  assert.deepEqual(chromeCanvasArguments('swiftshader', 'linux'), [
    '--enable-unsafe-swiftshader', '--use-gl=angle', '--ignore-gpu-blocklist',
    '--use-webgpu-adapter=opengles', '--disable-skia-graphite',
  ]);
});

test('native canvas capture retains each platform backend', () => {
  assert.deepEqual(chromeCanvasArguments('d3d11', 'win32'), []);
  assert.deepEqual(chromeCanvasArguments('metal', 'darwin'), []);
  assert.deepEqual(chromeCanvasArguments('vulkan', 'linux'), []);
  assert.deepEqual(chromeCanvasArguments('swiftshader', 'win32'), []);
});

test('Chrome closing a target without acknowledging Browser.close settles all commands', async t => {
  let socket;
  class TargetSocket extends EventTarget {
    static OPEN = 1;
    readyState = TargetSocket.OPEN;
    constructor() { super(); socket = this; }
    send() {}
    close() {
      this.readyState = 3;
      this.dispatchEvent(new Event('close'));
    }
  }
  const original = globalThis.WebSocket;
  globalThis.WebSocket = TargetSocket;
  t.after(() => { globalThis.WebSocket = original; });

  const connecting = connectCdp('ws://fixture', 1_000);
  socket.dispatchEvent(new Event('open'));
  const cdp = await connecting;
  await assert.rejects(cdp.call('Page.captureScreenshot', {}, 10), /timed out.*captureScreenshot/);
  const closing = cdp.call('Browser.close');
  socket.close();
  await assert.rejects(closing, /connection closed/);
  await assert.rejects(cdp.call('Runtime.evaluate'), /connection is closed/);

  const interrupted = connectCdp('ws://fixture', 1_000);
  socket.close();
  await assert.rejects(interrupted, /closed during handshake/);
  await assert.rejects(connectCdp('ws://fixture', 10), /handshake timed out/);
});
