// Browser-only diagnostic for isolated Police Files clicks. Pumping the
// mixer deliberately removes wall-clock timing and cannot prove deadlines.
export async function observeOutput(asset, side, probe) {
  const base = 'cases/' + asset.id + '/';
  const doc = await (await fetch(base + 'composition.json')).json();
  const audio = doc.parts.find(p => p.extension === 'org.haiyue.audio-events@1').document;
  const bytes = await Promise.all(audio.resources.map(async resource => {
    const response = await fetch(base + resource.source.uri);
    if (!response.ok) throw Error('Audio fixture is unavailable');
    return {id:resource.id, bytes:await response.arrayBuffer()};
  }));
  const banks = new Map();
  function references(rate) {
    if (!banks.has(rate)) {
      const decoder = new OfflineAudioContext(2, rate, rate);
      banks.set(rate, Promise.all(bytes.map(async item => {
        const buffer = await decoder.decodeAudioData(item.bytes.slice(0));
        return {id:item.id, data:buffer.getChannelData(0)};
      })));
    }
    return banks.get(rate);
  }
  const power = samples => samples.reduce((sum, value) => sum + value * value, 0);
  const observations = [];
  async function identify(frame, samples, rate) {
    const energy = power(samples);
    if (!energy) return;
    const first = samples.findIndex(value => value !== 0);
    const scores = (await references(rate)).map(({id, data}) => {
      let score = -1, lag;
      const norm = Math.sqrt(energy * power(data));
      // Different resamplers shift the onset by a few samples.
      const onset = first - data.findIndex(value => value !== 0);
      for (let k = onset - 12; k <= onset + 12; k++) {
        let dot = 0;
        for (let i = Math.max(0, -k); i < Math.min(data.length, samples.length - k); i++)
          dot += data[i] * samples[i + k];
        const correlation = dot / norm;
        if (correlation > score) { score = correlation; lag = k; }
      }
      return {id, score, lag};
    }).sort((a,b) => b.score - a.score);
    observations.push({frame, rate, ...scores[0], runnerUp:scores[1]?.score});
  }
  // Disconnect only the isolated probe iframe's mixer. The reference still
  // renders PCM with its own WASM callback. Never change system audio state.
  let processor;
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function(destination, ...args) {
    if (side === 'rive' && this instanceof ScriptProcessorNode) {
      processor = this;
      return destination;
    }
    return connect.call(this, destination, ...args);
  };
  const inputs = [null, null];
  for (const point of [[230,367],[300,405],[450,420]]) {
    for (const kind of ['pointer-move','pointer-down','pointer-up'])
      inputs.push({kind, pointerId:1, point, consumed:false});
    inputs.push(null, null, {kind:'pointer-move',pointerId:1,point:[10,12],consumed:false});
  }
  asset.steps = inputs.map((input, i) => ({
    id:String(i), dt:i ? (probe?.step ?? 0.125) : 0, viewport:[1080,1080], dpr:1,
    input:input ? [input] : [], values:{}, actions:[],
  }));
  const starts = [];
  return {
    observations,
    start(buffer) { starts.push(buffer); },
    async advance(frame) {
      for (const buffer of starts.splice(0))
        await identify(frame, buffer.getChannelData(0), buffer.sampleRate);
      if (!processor) return;
      const rate = processor.context.sampleRate, size = processor.bufferSize;
      const outputBuffer = processor.context.createBuffer(2, size, rate);
      // Drain a complete short cue before the next input.
      const count = Math.ceil(0.65 * rate / size);
      const blocks = probe?.overlap && frame < asset.steps.length - 1 ? 1 : count;
      const samples = new Float32Array(blocks * size);
      const right = probe && new Float32Array(samples.length);
      for (let offset = 0; offset < samples.length; offset += size) {
        processor.onaudioprocess({outputBuffer});
        samples.set(outputBuffer.getChannelData(0), offset);
        right?.set(outputBuffer.getChannelData(1), offset);
      }
      probe?.collect(frame, [samples,right], rate, size);
      if (!probe?.overlap) await identify(frame, samples, rate);
    },
  };
}
