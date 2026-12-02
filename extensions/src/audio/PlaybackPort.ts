import { EngineError, EngineErrorCode } from '@haiyue/engine/core';
import { gameAudioOwner } from './GameAudio.js';
import type { GameAudio } from './types';

type VoiceLease = NonNullable<ReturnType<typeof gameAudioOwner>>['lease'];
interface PlaybackLease extends VoiceLease {
  attenuate(id: string, factor: number): (() => void) | null;
  onEnd(id: string, callback: () => void): (() => void) | null;
  playbackSeconds?(id: string): number | null;
  stop(id: string): boolean;
  gain(id: string, value: number): boolean;
}

function playbackLease(lease: VoiceLease): PlaybackLease {
  const playback = lease as Partial<PlaybackLease>;
  if (typeof playback.attenuate !== 'function' || typeof playback.onEnd !== 'function' ||
    typeof playback.stop !== 'function' || typeof playback.gain !== 'function') {
    throw new EngineError(EngineErrorCode.AudioCapabilityUnavailable, 'Playback requires the original mixer playback lease.');
  }
  return playback as PlaybackLease;
}

/** Independent consumers borrow voice leases; disposing GameAudio closes its children. */
export function gameAudioPlaybackPort(audio: GameAudio) {
  const owner = gameAudioOwner(audio);
  const closed = () => new EngineError(EngineErrorCode.ResourceOwnerReleased, 'Playback requires a live GameAudio owner.');
  if (!owner || owner.mixer.stats.state === 'closed') throw closed();
  const music = playbackLease(owner.lease);
  const kind = () => gameAudioOwner(audio) === owner ? owner.mixer.stats.state : 'closed';
  return {
    kind,
    open: (): PlaybackLease => {
      if (kind() === 'closed') throw closed();
      const lease = owner.acquire();
      const release = () => { if (owner.cleanup.delete(release)) lease.release(); };
      try {
        const child = { ...playbackLease(lease), release };
        owner.cleanup.add(release);
        return child;
      } catch (error) { lease.release(); throw error; }
    },
    duck: (id: string, factor: number) => music.attenuate(id, factor),
  };
}
