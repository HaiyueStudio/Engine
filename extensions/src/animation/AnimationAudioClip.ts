import {AnimationBufferedAudioClip} from './AnimationBufferedAudioClip.js';
import type {AnimationAudioResources} from './AnimationAudioResources.js';
import type {AnimationAudioResource} from '@haiyue/animation-spec';
import type { AnimationAudioComponent, AnimationNode } from '@haiyue/animation-spec';

/** Buffered effects by default; explicit stream clips use HTML media transport. */
export class AnimationAudioClip {
  private readonly buffered:AnimationBufferedAudioClip|undefined;
  private readonly element: HTMLAudioElement | null;
  private readonly nodeStart: number;
  private readonly nodeEnd: number;
  private readonly startOffset: number;
  private readonly baseVolume: number;
  private readonly clipRate: number;
  private readonly loop: boolean;
  private playPending = false;
  private destroyed = false;
  private stateMachineActive = false;
  private playRequestEpoch = 0;
  private lastTime = Number.NaN;
  private wasPlaying = false;
  private lastCorrection = -Infinity;
  private streamFailed = false;

  constructor(resource:Readonly<AnimationAudioResource>, component: AnimationAudioComponent, node: Readonly<AnimationNode>, animationDuration: number,private readonly resources?:AnimationAudioResources, private readonly onFailure?:()=>void) {
    this.nodeStart = node.start ?? 0;
    this.nodeEnd = this.nodeStart + (node.duration ?? animationDuration - this.nodeStart);
    this.startOffset = component.startOffset ?? 0;
    this.baseVolume = component.volume ?? 1;
    this.clipRate = component.playbackRate ?? 1;
    this.loop = component.loop ?? false;
    if (component.playbackProfile === 'stream') {
      this.element = typeof Audio === 'undefined' ? null : new Audio(resource.uri);
    } else {
      if (!resources) throw new Error('Buffered audio requires a shared resource owner');
      this.buffered = new AnimationBufferedAudioClip(resources, resource, component, node, animationDuration, onFailure);
      this.element = null;
    }
    if (this.element) {
      this.element.preload = 'auto';
      this.element.loop = this.loop;
      this.element.onerror = () => {
        const code = this.element?.error?.code;
        if (code === 3 || code === 4) this._failStream();
      };
    }
  }

  sync(compositionTime: number, playing: boolean, speed: number, opacity: number, seek = false): void {
    if(this.buffered){this.buffered.sync(compositionTime,playing,speed,opacity);return;}
    const element = this.element;
    if (!element || this.destroyed || this.streamFailed) return;
    const active = compositionTime >= this.nodeStart && compositionTime <= this.nodeEnd;
    const running = active && playing && speed > 0;
    const synchronize = seek || !Number.isFinite(this.lastTime) || compositionTime < this.lastTime - 1e-6 || running && !this.wasPlaying;
    this.lastTime = compositionTime; this.wasPlaying = running;
    element.volume = clamp(this.baseVolume * opacity * (this.resources?.volume??1), 0, 1);
    element.playbackRate = clamp(this.clipRate * speed, 0.0625, 16);
    if (!active || !playing || speed <= 0) {
      this._cancelPendingPlay();
      return;
    }
    let target = this.startOffset + (compositionTime - this.nodeStart) * this.clipRate;
    if (this.loop && Number.isFinite(element.duration) && element.duration > 0) target %= element.duration;
    const drift = Math.abs(element.currentTime - target);
    // Decode/render jitter must not turn continuous music into repeated 120 ms seeks.
    // Explicit timeline seeks remain immediate; ordinary transport uses a wide, rate-limited guard.
    if (Number.isFinite(target) && (synchronize && drift > .02 || drift > 1 && Math.abs(compositionTime - this.lastCorrection) > 2)) {
      try { element.currentTime = Math.max(0, target); } catch { /* Metadata may not be loaded yet. */ }
      this.lastCorrection = compositionTime;
    }
    if (element.paused) this._requestPlay();
  }

  enterStateMachine(
    playing: boolean,
    speed: number,
    opacity: number,
    rejected: (reason: unknown) => void,
  ): void {
    if(this.buffered){this.buffered.enterStateMachine(playing,speed,opacity,rejected);return;}
    const element = this.element;
    if (!element || this.destroyed) return;
    this.stateMachineActive = true;
    element.volume = clamp(this.baseVolume * opacity * (this.resources?.volume??1), 0, 1);
    element.playbackRate = clamp(this.clipRate * Math.max(speed, 0.0625), 0.0625, 16);
    try { element.currentTime = Math.max(0, this.startOffset); } catch { /* Metadata may not be loaded yet. */ }
    if (playing && speed > 0) this._requestPlay(rejected);
    else this._cancelPendingPlay();
  }

  restartStateMachine(
    playing: boolean,
    speed: number,
    opacity: number,
    rejected: (reason: unknown) => void,
  ): void {
    this.enterStateMachine(playing, speed, opacity, rejected);
  }

  setStateMachinePlaying(
    playing: boolean,
    speed: number,
    rejected: (reason: unknown) => void,
  ): void {
    if(this.buffered){this.buffered.setStateMachinePlaying(playing,speed,rejected);return;}
    const element = this.element;
    if (!element || this.destroyed || !this.stateMachineActive) return;
    element.playbackRate = clamp(this.clipRate * Math.max(speed, 0.0625), 0.0625, 16);
    if (playing && speed > 0) this._requestPlay(rejected);
    else this._cancelPendingPlay();
  }

  updateStateMachineProperties(speed: number, opacity: number): void {
    if(this.buffered){this.buffered.updateStateMachineProperties(speed,opacity);return;}
    const element = this.element;
    if (!element || this.destroyed || !this.stateMachineActive) return;
    element.volume = clamp(this.baseVolume * opacity * (this.resources?.volume??1), 0, 1);
    element.playbackRate = clamp(this.clipRate * Math.max(speed, 0.0625), 0.0625, 16);
  }

  exitStateMachine(): void {
    this.buffered?.exitStateMachine();
    this.stateMachineActive = false;
    this._cancelPendingPlay();
  }

  pause(): void { this.wasPlaying = false;this.buffered?.pause();this._cancelPendingPlay(); }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;this.buffered?.destroy();
    this.stateMachineActive = false;
    const element = this.element;
    if (!element) return;
    element.onerror = null;
    this._cancelPendingPlay();
    element.removeAttribute('src');
    element.load();
  }

  private _requestPlay(rejected?: (reason: unknown) => void): void {
    const element = this.element;
    if (!element || this.playPending || this.destroyed || this.streamFailed) return;
    const epoch = ++this.playRequestEpoch;
    const stateMachineRequest = rejected !== undefined;
    this.playPending = true;
    void element.play()
      .then(() => {
        if (epoch !== this.playRequestEpoch
          || this.destroyed
          || (stateMachineRequest && !this.stateMachineActive)) element.pause();
      })
      .catch(reason => {
        if (epoch !== this.playRequestEpoch) return;
        if (reason?.name === 'NotSupportedError' || reason?.name === 'EncodingError') this._failStream();
        rejected?.(reason);
      })
      .finally(() => {
        if (epoch === this.playRequestEpoch) this.playPending = false;
      });
  }

  private _failStream(): void {
    if (this.destroyed || this.streamFailed) return;
    this.streamFailed = true;
    this._cancelPendingPlay();
    this.onFailure?.();
  }

  private _cancelPendingPlay(): void {
    this.playRequestEpoch++;
    this.playPending = false;
    this.element?.pause();
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
