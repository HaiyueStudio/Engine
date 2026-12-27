// Invoked inside the runtime's realm. The original steps, including silent
// frames, precede a separate positive control using the same hooks and file.
import {observeOutput} from './audio-output-witness.mjs';

export async function captureWithSchedule(capture, asset, steps, measure, side) {
  const control = {...asset, freshReference:false};
  const {connect} = AudioNode.prototype;
  const {start,stop} = AudioBufferSourceNode.prototype;
  const sources = new WeakMap();
  const starts = [];
  let output, frame = 0;
  const advance = async () => { await output.advance(frame); frame++; };
  try {
    output = await observeOutput(control,side);
    AudioBufferSourceNode.prototype.start = function(when=0, offset=0, ...rest) {
      const ctx = this.context;
      // Measure dispatch before the native call. Keep its return clock too
      // so a mixer tick inside start() remains visible in the evidence.
      const atEntry = ctx.currentTime;
      const result = start.call(this,when,offset,...rest);
      const atReturn = ctx.currentTime;
      if(!this.buffer)throw Error('Missing source buffer');
      const row = {frame,offset,when,rate:this.playbackRate.value,loop:this.loop,
        state:ctx.state,sampleRate:ctx.sampleRate,frames:this.buffer.length,sourceRate:this.buffer.sampleRate,
        lead:Math.round((when-atEntry)*ctx.sampleRate),returnLead:Math.round((when-atReturn)*ctx.sampleRate)};
      sources.set(this,row);
      starts.push(row);
      output.start(this.buffer);
      return result;
    };
    AudioBufferSourceNode.prototype.stop = function(when=0) {
      const result = stop.call(this,when);
      const row = sources.get(this);
      if(row && row.durationError===undefined)row.durationError=(when-row.when-row.frames/row.sourceRate)*row.sampleRate;
      return result;
    };
    const observer = Object.assign(async (...args)=>{
      const snapshot = await measure(...args);
      await advance();
      return snapshot;
    },measure);
    const captured = await capture(asset,steps,observer);
    const schedule = {side,frames:frame,events:output.observations.splice(0),starts:starts.splice(0)};
    frame = 0;
    // Keep the control out of all pixel, state, timing and replay counts.
    const exercised = await capture(control,control.steps,async ()=>{
      await advance();
      return {hash:'audio-control'};
    });
    if(exercised.error || exercised.errors?.length)throw Error('Audio control failed: '+JSON.stringify(exercised.error??exercised.errors));
    schedule.control = {frames:frame,events:output.observations,starts};
    captured.audioSchedule = schedule;
    return captured;
  } finally {
    AudioNode.prototype.connect = connect;
    AudioBufferSourceNode.prototype.start = start;
    AudioBufferSourceNode.prototype.stop = stop;
  }
}
