import type { GameAudio } from './types';
import { gameAudioPlaybackPort } from './PlaybackPort.js';

export interface MusicSection {
  readonly id: string;
  readonly bufferId: string;
  readonly bpm: number;
  readonly beatsPerBar?: number;
  readonly transition?: MusicTransition;
}
export interface MusicTransition {
  readonly at?: 'immediate' | 'next-bar';
  readonly fadeMs?: number;
}
type Track = { id: string; section: MusicSection; gain: number };
let nextOwner = 0;

function checkTransition(rule: MusicTransition): void {
  if (rule.fadeMs !== undefined && (!Number.isFinite(rule.fadeMs) || rule.fadeMs < 0) ||
      rule.at !== undefined && rule.at !== 'immediate' && rule.at !== 'next-bar') throw new RangeError('Invalid music transition.');
}

/** Call update from the game's update loop. Boundaries use the playing source clock;
 * transitions start on the first update at or after the requested boundary. */
export class InteractiveMusic {
  private readonly owner = 'interactive-music:' + ++nextOwner;
  private readonly sections = new Map<string, MusicSection>();
  private readonly port: ReturnType<typeof gameAudioPlaybackPort>;
  private readonly voices: ReturnType<ReturnType<typeof gameAudioPlaybackPort>['open']>;
  private readonly ducks = new Map<object, number>();
  private active: Track | undefined;
  private outgoing: Track | undefined;
  private pending: { section: MusicSection; at: 'immediate' | 'next-bar'; boundary: number; fadeMs: number } | undefined;
  private fadeMs = 0;
  private sequence = 0;
  private disposed = false;

  constructor(audio: GameAudio, sections: readonly MusicSection[]) {
    for (const section of sections) {
      const beats = section.beatsPerBar ?? 4;
      if (!section.id || !section.bufferId || this.sections.has(section.id) || !Number.isFinite(section.bpm) ||
        section.bpm <= 0 || !Number.isSafeInteger(beats) || beats < 1) throw new RangeError('Invalid music section.');
      if (section.transition) checkTransition(section.transition);
      this.sections.set(section.id, { ...section, beatsPerBar: beats, ...(section.transition && {transition: {...section.transition}}) });
    }
    this.port = gameAudioPlaybackPort(audio);
    this.voices = this.port.open();
  }

  get current(): string | null { return this.active?.section.id ?? null; }

  private clock(track: Track): number {
    const seconds = this.voices.playbackSeconds?.(track.id);
    if (seconds == null || !Number.isFinite(seconds)) throw new Error('Music transitions require a host playback clock.');
    return seconds;
  }

  request(id: string, override?: MusicTransition): void {
    if (this.disposed || this.port.kind() === 'closed') throw new Error('Music player is disposed.');
    const section = this.sections.get(id);
    if (!section) throw new RangeError('Unknown music section: ' + id);
    const transition = { ...section.transition, ...override };
    checkTransition(transition);
    const fadeMs = transition.fadeMs ?? 0;
    if (id === this.current) { this.pending = undefined; return; }
    const at = transition.at ?? 'immediate';
    if (this.pending?.section === section && this.pending.at === at && this.pending.fadeMs === fadeMs) return;
    let boundary = 0;
    if (this.active && transition.at === 'next-bar') {
      const bar = 60 * this.active.section.beatsPerBar! / this.active.section.bpm;
      boundary = (Math.floor(this.clock(this.active) / bar) + 1) * bar;
    }
    this.pending = { section, at, boundary, fadeMs };
    this.update();
  }

  /** Independent attenuation handles compose with crossfades and mixer bus settings. */
  duck(factor: number): () => void {
    if (this.disposed || this.port.kind() === 'closed') throw new Error('Music player is disposed.');
    if (!Number.isFinite(factor) || factor < 0 || factor > 1) throw new RangeError('Invalid music duck factor.');
    const token = {};
    this.ducks.set(token, factor);
    this.refreshGains();
    return () => { if (this.ducks.delete(token)) this.refreshGains(); };
  }

  private level(): number {
    let gain = 1;
    for (const value of this.ducks.values()) gain *= value;
    return gain;
  }
  private refreshGains(): void {
    const gain = this.level();
    if (this.active) this.voices.gain(this.active.id, this.active.gain * gain);
    if (this.outgoing) this.voices.gain(this.outgoing.id, this.outgoing.gain * gain);
  }

  update(): void {
    if (this.disposed || this.port.kind() !== 'running') return;
    if (this.active && this.outgoing) {
      const t = Math.min(1, this.clock(this.active) * 1000 / this.fadeMs);
      this.active.gain = t;
      this.outgoing.gain = 1 - t;
      this.refreshGains();
      if (t < 1) return;
      this.voices.stop(this.outgoing.id);
      this.outgoing = undefined;
    }
    const request = this.pending;
    if (!request || (this.active && request.boundary > 0 && this.clock(this.active) < request.boundary)) return;
    const previous = this.active;
    const fade = previous && request.fadeMs > 0;
    const serial = ++this.sequence;
    const id = this.voices.play({ owner: this.owner, channel: 'track-' + serial, eventId: this.owner + ':' + serial,
      bufferId: request.section.bufferId, bus: 'music', startTick: serial, loop: true, volume: fade ? 0 : this.level() });
    if (!id) return;
    const crossfade = fade && previous === this.active;
    const track = { id, section: request.section, gain: crossfade ? 0 : 1 };
    if (fade && !crossfade) this.voices.gain(id, this.level());
    if (crossfade) {
      try { this.clock(track); } catch (error) { this.voices.stop(id); this.pending = undefined; throw error; }
    }
    this.active = track;
    this.pending = undefined;
    if (crossfade) { this.outgoing = previous; this.fadeMs = request.fadeMs; }
    else if (previous) this.voices.stop(previous.id);
    this.voices.onEnd(id, () => {
      if (this.active === track) { this.active = undefined; if (this.outgoing) this.voices.stop(this.outgoing.id); }
      if (this.outgoing === track) { this.outgoing = undefined; if (this.active) { this.active.gain = 1; this.refreshGains(); } }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.active = this.outgoing = this.pending = undefined;
    this.ducks.clear();
    this.voices.release();
  }
}
