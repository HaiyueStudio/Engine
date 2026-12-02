import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { runChromeWebGpuFixture } from './webgpu-gate/chrome-runner.mjs';
import { decodePng } from './visual-regression/png.mjs';

const root = fileURLToPath(new URL('..',import.meta.url)), out = resolve(root,'artifacts/night-watch');
mkdirSync(out,{recursive:true});
const report = await runChromeWebGpuFixture({ root, fixture:'examples/tilemap/index.html',query:{night:1},
  timeoutMs:90000, visualCapture:{viewportWidth:1200,viewportHeight:760}, interact: async cdp => {
    async function read(expression) {
      const {result} = await cdp.call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
      assert(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));
      return result.result.value;
    }
    for (let i=0;i<150 && !await read("!!document.querySelector('#watch')");i++)
      await new Promise(resolve=>setTimeout(resolve,100));
    const viewport=await read("(()=>{const r=document.querySelector('canvas').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};})()");
    const click=id=>read("document.getElementById("+JSON.stringify(id)+").click()");
    const route=()=>read("JSON.parse(document.getElementById('watch').dataset.route)");
    async function pixels(label) {
      await read("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))");
      const bytes=Buffer.from((await cdp.call('Page.captureScreenshot',{format:'png'})).result.data,'base64');
      writeFileSync(resolve(out,label+'.png'),bytes);
      const image=decodePng(bytes);
      function rgb(x,y) {
        const col=Math.floor(viewport.x+x/320*viewport.w), row=Math.floor(viewport.y+(1-y/160)*viewport.h);
        const offset=(row*image.width+col)*4;
        return [...image.data.subarray(offset,offset+3)];
      }
      return { west:rgb(74,80),east:rgb(246,80),westLamp:rgb(80,80),eastLamp:rgb(240,80),corner:rgb(179,82),hud:rgb(25,145) };
    }
    const before=await pixels('west'), closed=await route();
    await click('torch');
    const after=await pixels('east');
    assert(before.west[0]>before.east[0]+40 && after.east[0]>after.west[0]+40,JSON.stringify({before,after}));
    assert(before.westLamp[0] > before.westLamp[2]+70 && after.eastLamp[0] > after.eastLamp[2]+70,
      'The torch bearer must move with the light: ' + JSON.stringify({before,after}));
    assert.deepEqual(before.hud,after.hud);
    assert(before.hud[1]>130 && before.hud[1]>before.hud[0]+30,JSON.stringify(before));
    await click('torch'); await click('door');
    const opened=await pixels('door-open'), direct=await route();
    assert(opened.corner[0]>before.corner[0]+25,JSON.stringify({before,opened}));
    assert(direct.length<closed.length && direct.some(([x,y])=>x===4 && y===2));
    assert(!closed.some(([x,y])=>(x===4 && y===2)||(x===3 && y===0)));
    await click('record-guard');
    await click('alert'); await click('alert');
    assert.equal(await read("document.querySelector('#guard-frames').options.length"),2);
    assert.match(await read("document.querySelector('#watch').nextElementSibling.textContent"),/chase cancelled/);
    await click('record-guard');
    const trace=await read("document.getElementById('watch').dataset.trace");
    for (const event of ['target visible failure','chase cancelled','patrol running']) assert(trace.includes(event),trace);
    await click('step');
    assert.deepEqual((await route())[0],direct[1]);
    await read("(()=>{const r=document.getElementById('result');r.textContent=JSON.stringify({status:'passed'});r.dataset.status='passed';})()");
    writeFileSync(resolve(out,'pixels.json'),JSON.stringify({before,after,opened,closed,direct,trace},null,2));
  }});
assert.equal(report.status,'passed');
assert.equal(report.browserDiagnostics.unclassifiedFailureCount,0);
assert.equal(report.browserEvidence.nativeBackend,true);
console.log('Passed native WebGPU lighting, unobscured HUD, live door path and NPC cancellation:',out);
