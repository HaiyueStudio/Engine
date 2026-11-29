/** Private easing state; the existing GUI frame owner supplies every delta. */
export class GuiTransition {
  private from: number;
  target: number;
  value: number;
  private elapsed = 0;
  private duration = 0;
  private fresh = false;
  constructor(value = 0) {this.from = this.target = this.value = value;}
  get running(): boolean {return this.value !== this.target;}
  reset(value: number): void {this.from = this.target = this.value = value;this.elapsed = this.duration = 0;this.fresh = false;}
  start(target: number, durationMs: number): void {
    const fresh = this.running ? this.fresh : true;
    this.from = this.value;this.target = target;this.elapsed = 0;this.duration = guiMilliseconds(durationMs);this.fresh = fresh;
    if (!this.duration) this.reset(target);
  }
  advance(deltaMs: number): boolean {
    if (!this.running) return false;
    if (this.fresh) {this.fresh = false;return false;}
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return false;
    const before = this.value;
    this.elapsed = Math.min(this.duration, this.elapsed + deltaMs);
    const t = this.elapsed / this.duration;
    this.value = t === 1 ? this.target : this.from + (this.target - this.from) * (1 - (1 - t) ** 3);
    return this.value !== before;
  }
  snapshot() {return {from:this.from,target:this.target,value:this.value,elapsed:this.elapsed,duration:this.duration,fresh:this.fresh};}
  restore(state: ReturnType<GuiTransition['snapshot']>): void {Object.assign(this,state);}
}
export function guiMilliseconds(value: number): number {return Number.isFinite(value) ? Math.max(0,value) : 0;}
