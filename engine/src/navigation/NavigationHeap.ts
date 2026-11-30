import { requiredNumberAt } from '../math/arrayAccess';

/** Indexed binary heap with a deterministic cell-index tie break. */
export class NavigationHeap {
  private readonly _heap: Int32Array;
  private readonly _heapPosition: Int32Array;
  private _heapSize = 0;
  constructor(private readonly _fScore: Float64Array) {
    this._heap = new Int32Array(_fScore.length);
    this._heapPosition = new Int32Array(_fScore.length);
    this.reset();
  }
  get size(): number { return this._heapSize; }
  reset(): void { this._heapSize = 0; this._heapPosition.fill(-1); }
  pushOrDecrease(node: number): void {
    let position = requiredNumberAt(this._heapPosition, node, 'Navigation heap positions');
    if (position < 0) {
      position = this._heapSize++;
      this._heap[position] = node;
      this._heapPosition[node] = position;
    }
    while (position > 0) {
      const parent = (position - 1) >> 1;
      const parentNode = requiredNumberAt(this._heap, parent, 'Navigation heap');
      if (this._compareHeapNodes(parentNode, node) <= 0) break;
      this._heap[position] = parentNode;
      this._heapPosition[parentNode] = position;
      position = parent;
    }
    this._heap[position] = node;
    this._heapPosition[node] = position;
  }

  pop(): number {
    const result = requiredNumberAt(this._heap, 0, 'Navigation heap');
    this._heapPosition[result] = -1;
    this._heapSize--;
    if (this._heapSize === 0) return result;
    const last = requiredNumberAt(this._heap, this._heapSize, 'Navigation heap');
    let position = 0;
    while (true) {
      const left = position * 2 + 1;
      if (left >= this._heapSize) break;
      const right = left + 1;
      let child = left;
      if (right < this._heapSize) {
        const leftNode = requiredNumberAt(this._heap, left, 'Navigation heap');
        const rightNode = requiredNumberAt(this._heap, right, 'Navigation heap');
        if (this._compareHeapNodes(rightNode, leftNode) < 0) child = right;
      }
      const childNode = requiredNumberAt(this._heap, child, 'Navigation heap');
      if (this._compareHeapNodes(last, childNode) <= 0) break;
      this._heap[position] = childNode;
      this._heapPosition[childNode] = position;
      position = child;
    }
    this._heap[position] = last;
    this._heapPosition[last] = position;
    return result;
  }

  private _compareHeapNodes(a: number, b: number): number {
    return requiredNumberAt(this._fScore, a, 'Navigation scores')
      - requiredNumberAt(this._fScore, b, 'Navigation scores') || a - b;
  }

}
