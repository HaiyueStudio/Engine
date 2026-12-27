// Read the authored PCM extent; a truncated RIFF chunk must never produce a playable cue.
export function waveFormat(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 44) return;
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const tag = offset => String.fromCharCode(...bytes.subarray(offset,offset+4));
  const end=view.getUint32(4,true)+8;
  if (tag(0)!=='RIFF' || tag(8)!=='WAVE' || end>bytes.length) return;
  let format, dataLength, factFrames;
  let offset=12;
  for (;offset+8<=end;) {
    const size=view.getUint32(offset+4,true), start=offset+8;
    if (start+size>end) return;
    if (tag(offset)==='fmt ') {
      if (format || size<16) return;
      const encoding=view.getUint16(start,true),channels=view.getUint16(start+2,true),sampleRate=view.getUint32(start+4,true);
      const align=view.getUint16(start+12,true),bits=view.getUint16(start+14,true);
      const companded = (encoding===6 || encoding===7) && bits===8;
      if (companded && (size!==18 || view.getUint16(start+16,true)!==0)) return;
      if (!(encoding===1 && [8,16,24,32].includes(bits) || encoding===3 && bits===32 || companded) ||
          channels<1 || channels>32 || sampleRate<8000 || sampleRate>384000 || align!==channels*bits/8) return;
      format={channels,sampleRate,align,companded};
    } else if(tag(offset)==='fact') {
      if (size<4 || factFrames!==undefined) return;
      factFrames=view.getUint32(start,true);
    } else if(tag(offset)==='data') {
      if(dataLength!==undefined)return;
      dataLength=size;
    }
    offset=start+size+(size%2);
  }
  if (offset!==end || !format || !dataLength || dataLength%format.align) return;
  if (format.companded && factFrames!==dataLength/format.align) return;
  return {channels:format.channels,sampleRate:format.sampleRate,frameLength:dataLength/format.align};
}

export function eventAudioDocument(graph,assets,warnings) {
  const events=new Map(), resources=new Map(), cues=[];
  const collect=e=>{if(e && Number.isInteger(e.audioAsset)) events.set(e.target,e);};
  for (const clip of graph.state?.clips ?? []) for(const track of clip.tracks)
    for(const key of track.keys) collect(key.value);
  for (const machine of graph.state?.stateMachines ?? []) for (const layer of machine.layers) {
    for (const state of layer.states) for (const effect of [...(state.entryEffects ?? []),...(state.exitEffects ?? [])]) collect(effect.payload);
    for (const transition of layer.transitions) for (const effect of transition.effects ?? []) collect(effect.payload);
  }
  for (const listener of graph.interaction?.listeners ?? []) for (const action of listener.actions)
    if (action.kind==='report-event') collect(action.payload);
  for (const event of events.values()) {
    const asset=assets.get(event.audioAsset), format=asset?.sourceName==='AudioAsset' && waveFormat(asset.bytes);
    if (!format || !(asset.volume>=0 && asset.volume<=4)) {
      warnings.push({objectId:event.target.split('/').at(-1).split('::').at(-1),message:'AudioEvent needs resolved PCM, float or G.711 WAV bytes and a supported gain.'});
      continue;
    }
    const id=asset.resourceId, cue='rive-audio/'+event.target.slice('rive-event/'.length);
    resources.set(id,{id,codec:'wav',mediaType:'audio/wav',integrity:{algorithm:'sha256',digest:asset.contentSha256},...format,
      source:{kind:'referenced',uri:'assets/'+asset.contentSha256}});
    cues.push({id:cue,resource:id,owner:event.scope,bus:'master',gain:asset.volume,rate:1,offsetFrames:0,overlap:'allow',priority:0});
  }
  if (!cues.length) return;
  return {format:'haiyue-audio-events',version:1,extension:'org.haiyue.audio-events@1',playbackProfile:'sample-accurate',
    clock:{sampleRate:48000,lookAheadFrames:128,driftToleranceFrames:128,driftPolicy:'resync',lateDecodePolicy:'catch-up',
      visibilityPolicy:'pause-resume',suspendedPolicy:'queue-until-resume'},browser:{autoplay:'require-user-gesture'},
    limits:{maxVoices:64,maxVoicesPerResource:32,maxDecodeJobs:4,maxEventTokens:65536,maxDecodedFrames:32000000,maxDecodedBytes:128000000},
    voiceStealing:'steal-oldest',resources:[...resources.values()],buses:[{id:'master',gain:1}],cues,timelineEvents:[]};
}
