import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { runChromeWebGpuFixture } from './webgpu-gate/chrome-runner.mjs';
import { decodePng } from './visual-regression/png.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(root, 'artifacts/terrain-camera-inspection');
mkdirSync(out, {recursive:true});
const results = {};
const tiledOnly = process.argv.includes('--tiled-only');
for (const demo of tiledOnly ? ['tilemap'] : ['tilemap', 'bvh-lod', 'camera2d']) {
  const report = await runChromeWebGpuFixture({ root, fixture: 'examples/' + demo + '/index.html',
    query: demo === 'tilemap' ? { room: 1 } : {}, timeoutMs: 90000, visualCapture: { viewportWidth: 1320, viewportHeight: 900 },
    interact: async cdp => {
      async function read(expression) {
        const response = (await cdp.call('Runtime.evaluate', {expression, returnByValue:true, awaitPromise:true})).result;
        assert(!response.exceptionDetails, JSON.stringify(response.exceptionDetails));
        return response.result.value;
      }
      const wait = async expression => {
        for (let i=0; i<150; i++) {
          const value = await read(expression);
          if (value) return value;
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw new Error('Timed out: ' + expression + ' — ' + await read('document.body.innerText.slice(-900)'));
      };
      const click = async (x,y) => {
        for (const type of ['mousePressed','mouseReleased']) await cdp.call('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
      };
      const key = (code, pressed) => cdp.call('Input.dispatchKeyEvent', {type:pressed?'keyDown':'keyUp', key:code, code,
        windowsVirtualKeyCode:code === 'Tab' ? 9 : 39});
      async function exportSamples(selector) {
        // Read the same download as the user without writing to the system Downloads folder.
        return read(`(async () => {
          let url;
          const original = HTMLAnchorElement.prototype.click;
          HTMLAnchorElement.prototype.click = function () { url = this.href; };
          try {
            document.querySelector(${JSON.stringify(selector)}).click();
            const response = await fetch(url);
            return (await response.json()).samples;
          } finally { HTMLAnchorElement.prototype.click = original; }
        })()`);
      }
      async function pixel(label, x, y) {
        const raw = Buffer.from((await cdp.call('Page.captureScreenshot',{format:'png'})).result.data,'base64');
        writeFileSync(resolve(out,label+'.png'),raw);
        const image=decodePng(raw), i=(Math.floor(y)*image.width+Math.floor(x))*4;
        return [...image.data.subarray(i,i+3)];
      }
      if (demo === 'tilemap') {
        await wait("document.querySelector('p[data-camera-x]')?.textContent.includes('grounded')");
        // Tile 11 of the shipped atlas has a green upper lip and a blue underside.
        const [floorX, floorTop, floorBottom] = await read("(()=>{const r=document.querySelector('canvas').getBoundingClientRect(),cx=Number(document.querySelector('p[data-camera-x]').dataset.cameraX);return [r.left+(.5+(336-cx)/640)*r.width,r.top+(1-30/360)*r.height,r.top+(1-1.5/360)*r.height]})()");
        const top=await pixel('tiled-floor-top',floorX,floorTop), bottom=await pixel('tiled-floor-bottom',floorX,floorBottom);
        assert(top[1]>top[2] && bottom[1]<bottom[2] && top[1]-bottom[1]>40,
          'Expected green lip above blue underside: '+JSON.stringify({top,bottom}));
        await key('ArrowRight',true);
        try {
          await wait("Number(document.querySelector('p[data-camera-x]').textContent.match(/player ([\\d.]+)/)[1]) >= 369");
          await new Promise(resolve=>setTimeout(resolve,350));
          const blocked=Number(await read("document.querySelector('p[data-camera-x]').textContent.match(/player ([\\d.]+)/)[1]"));
          assert(blocked >= 369 && blocked <= 374, 'character and contact clearance must stay west of the wall: ' + blocked);
          await new Promise(resolve => setTimeout(resolve, 250));
          assert.equal(Number(await read("document.querySelector('p[data-camera-x]').textContent.match(/player ([\\d.]+)/)[1]")), blocked);
        } finally { await key('ArrowRight',false); }
        const [x,y] = await read("(()=>{const r=document.querySelector('canvas').getBoundingClientRect(),cx=Number(document.querySelector('p[data-camera-x]').dataset.cameraX);return [r.left+(0.5+(400-cx)/640)*r.width,r.top+(0.5-(48-180)/360)*r.height]})()");
        await click(x,y); await wait("document.querySelector('#cell').textContent.includes('collision 32')");
        const before=await pixel('room-before',x,y);
        await read("document.querySelector('#mode').click()"); await click(x,y);
        await wait("document.querySelector('#cell').textContent.includes('collision empty')");
        await read("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
        const after=await pixel('room-after',x,y);
        await read("document.querySelector('#undo').click()");
        await read("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
        assert.deepEqual(await pixel('room-undo',x,y),before);
        await read("document.querySelector('#redo').click()");
        await read("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
        assert.deepEqual(await pixel('room-redo',x,y),after);
        assert(before.some((v,i)=>Math.abs(v-after[i])>15),'Wall pixels failed to change '+JSON.stringify({before,after}));
        // The standing body and the Box2D contact skin need headroom above the bottom cell.
        const cellHeight = await read("document.querySelector('canvas').getBoundingClientRect().height * 32 / 360");
        await click(x, y - cellHeight);
        await wait("document.querySelector('#cell').textContent.includes('12, 2') && document.querySelector('#cell').textContent.includes('collision empty')");
        await key('ArrowRight',true);
        try { await wait("document.querySelector('p[data-camera-x]').textContent.includes('East room')"); }
        finally { await key('ArrowRight',false); }
        await read("document.querySelector('#shot').click()");
        await wait("document.querySelector('p[data-camera-x]').textContent.includes('Overview')");
        await read("document.querySelector('#shot').click()");
        await wait("document.querySelector('p[data-camera-x]').textContent.includes('East room')");
        results[demo]={top,bottom,before,after,wallBlocked:true,passedOpenedWall:true,shotRestored:true};
      } else if (demo === 'bvh-lod') {
        await wait("document.body?.dataset.bvhLodStatus==='passed'");
        const [x,y]=await read("(()=>{const r=document.querySelector('canvas').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()");
        await click(x,y);
        results[demo]=await wait("document.querySelector('#picked-lod').textContent.includes('thresholds') && document.querySelector('#picked-lod').textContent");
        const samples = await exportSamples('#export-lod');
        assert(samples.length > 0 && samples.length <= 32);
        assert(samples.every(sample => Number.isFinite(sample.distance) && sample.view && sample.thresholds.at(-1) === null));
      } else {
        await wait("document.querySelector('#state')?.textContent.startsWith('Camera ')");
        await read("document.querySelector('#inspect').open=true");
        await wait("document.querySelector('#route').textContent.includes('Click')");
        await click(90,85);
        await key('Tab',true); await key('Tab',false);
        results[demo]=await wait("document.querySelector('#route').textContent.includes('focus-navigation') && document.querySelector('#route').textContent");
        const samples = await exportSamples('#export');
        assert(samples.some(sample => sample.event === 'pointerdown' && sample.target === 'switch-target'));
        assert(samples.some(sample => sample.consumer === 'focus-navigation' && sample.focused === 'shake-camera'));
      }
      await read("(()=>{const r=document.querySelector('#result')??document.body.appendChild(document.createElement('pre'));r.id='result';r.textContent=JSON.stringify({status:'passed'});r.dataset.status='passed';})()");
    }});
  assert.equal(report.status,'passed');
  assert.equal(report.browserDiagnostics.unclassifiedFailureCount, 0);
  if (!tiledOnly || process.platform !== 'linux' || process.env.WEBGPU_REQUIRE_NATIVE === '1') {
    assert.equal(report.browserEvidence.nativeBackend, true);
  }
  results[demo] = { checks: results[demo], browser: report.browserEvidence.product, backend: report.browserEvidence.angleBackend, errors: report.browserDiagnostics };
  writeFileSync(resolve(out,tiledOnly ? 'tiled-browser.json' : 'browser.json'), JSON.stringify(results,null,2));
  console.log(demo,results[demo]);
}
