import { EngineError, EngineErrorCode } from '@haiyue/engine/core';

type Status = 'success' | 'failure' | 'running';
export type BehaviorNode<B> = { readonly id: string } & (
  | { readonly kind: 'condition'; test(board: B): boolean }
  | { readonly kind: 'action'; tick(board: B, delta: number): Status; cancel?(board: B): void }
  | { readonly kind: 'selector' | 'sequence'; readonly children: readonly BehaviorNode<B>[]; readonly reactive?: boolean }
);
type Visit = { readonly id: string; readonly status: Status | 'cancelled' };

function invalid(message: string): never {
  throw new EngineError(EngineErrorCode.GameplayInvalidInput, message);
}

/** One instance per NPC. Selectors recheck priority by default, sequences resume by default. */
export class BehaviorTree<B> {
  readonly #cursors = new Map<string, number>();
  #active?: BehaviorNode<B> | undefined;
  #visits: Visit[] = [];
  #busy = false;
  readonly #root: BehaviorNode<B>;
  constructor(root: BehaviorNode<B>, readonly blackboard: B) {
    this.#root = root;
    const ids = new Set<string>();
    const check = (node: BehaviorNode<B>, depth: number) => {
      if (!node.id || ids.has(node.id) || depth > 128) invalid('Behavior nodes need unique IDs and a depth of at most 128.');
      ids.add(node.id);
      if (node.kind === 'selector' || node.kind === 'sequence') {
        if (!node.children.length) invalid('A composite behavior needs children.');
        for (const child of node.children) check(child, depth + 1);
      }
    };
    check(root, 1);
  }

  inspect(): readonly Visit[] { return this.#visits.map(visit => ({ ...visit })); }

  #cancelActive(): void {
    const node = this.#active;
    this.#active = undefined;
    if (node?.kind === 'action') {
      this.#visits.push({ id: node.id, status: 'cancelled' });
      node.cancel?.(this.blackboard);
    }
  }

  reset(): void {
    if (this.#busy) invalid('Cannot reset a behavior during a tick.');
    this.#visits = [];
    this.#cursors.clear();
    this.#cancelActive();
  }

  tick(delta: number): Status {
    if (this.#busy || !Number.isFinite(delta) || delta < 0) invalid('Expected a non-reentrant tick with finite nonnegative delta.');
    this.#busy = true;
    this.#visits = [];
    const running = new Map<string, number>();
    const visit = (node: BehaviorNode<B>): Status => {
      let status: Status;
      if (node.kind === 'condition') {
        status = node.test(this.blackboard) ? 'success' : 'failure';
      } else if (node.kind === 'action') {
        const previous = this.#active;
        try {
          status = node.tick(this.blackboard, delta);
          if (status !== 'running' && status !== 'success' && status !== 'failure') invalid('Unknown behavior action result.');
        } catch (error) {
          if (previous !== node) node.cancel?.(this.blackboard);
          throw error;
        }
        if (status === 'running' && previous !== node) {
          try { this.#cancelActive(); }
          catch (error) {
            try { node.cancel?.(this.blackboard); }
            catch (cleanup) { throw new AggregateError([error, cleanup], 'Behavior handoff failed'); }
            throw error;
          }
          this.#active = node;
        } else if (previous === node && status !== 'running') {
          this.#active = undefined;
        }
      } else {
        const sequence = node.kind === 'sequence';
        const advance = sequence ? 'success' : 'failure';
        const reactive = node.reactive ?? !sequence;
        status = advance;
        for (let i = reactive ? 0 : this.#cursors.get(node.id) ?? 0; i < node.children.length; i++) {
          status = visit(node.children[i]!);
          if (status === 'running') running.set(node.id, i);
          else if (this.#cursors.get(node.id) === i) this.#cancelActive();
          if (status !== advance) break;
        }
      }
      this.#visits.push({ id: node.id, status });
      return status;
    };
    try {
      const result = visit(this.#root);
      if (result !== 'running') this.#cancelActive();
      this.#cursors.clear();
      for (const [id, cursor] of running) this.#cursors.set(id, cursor);
      return result;
    } catch (error) {
      this.#cursors.clear();
      this.#cancelActive();
      throw error;
    } finally { this.#busy = false; }
  }
}
