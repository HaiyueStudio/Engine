import { EngineError, EngineErrorCode } from '../core/EngineError';
import { NavigationHeap } from './NavigationHeap';

type Cell = readonly [column: number, row: number];
const neighbors: readonly Cell[] = [[0,1],[1,0],[0,-1],[-1,0],[1,1],[1,-1],[-1,-1],[-1,1]];
function invalid(message: string): never {
  throw new EngineError(EngineErrorCode.GameplayInvalidInput, message);
}

/** A* over logical cells. The cost callback reads the current map on each query. */
export class GridPathfinder2D {
  private readonly distance: Float64Array;
  private readonly priority: Float64Array;
  private readonly parent: Int32Array;
  private readonly open: NavigationHeap;

  constructor(readonly columns: number, readonly rows: number,
    private readonly cost: (column: number, row: number) => number = () => 1) {
    if (![columns, rows].every(n => Number.isSafeInteger(n) && n > 0) || columns * rows > 1048576)
      invalid('Expected a finite grid of at most 1,048,576 cells.');
    this.distance = new Float64Array(columns * rows);
    this.priority = new Float64Array(columns * rows);
    this.parent = new Int32Array(columns * rows);
    this.open = new NavigationHeap(this.priority);
  }

  /** Zero or Infinity blocks a cell. Traversal weights start at one. */
  private weight(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.columns || y >= this.rows) return Infinity;
    const value = this.cost(x, y);
    if (value === 0 || value === Infinity) return Infinity;
    if (!Number.isFinite(value) || value < 1) invalid('Expected a traversal weight >= 1 or a blocked cell.');
    return value;
  }

  findPath(start: Cell, goal: Cell, directions: 4 | 8 = 4): Cell[] {
    if ((directions !== 4 && directions !== 8) || ![...start, ...goal].every(Number.isSafeInteger))
      invalid('Expected integer grid coordinates and four or eight directions.');
    const [gx, gy] = goal;
    if (!Number.isFinite(this.weight(...start)) || !Number.isFinite(this.weight(gx, gy))) return [];
    const origin = start[1] * this.columns + start[0], end = gy * this.columns + gx;
    this.distance.fill(Infinity);
    this.open.reset();
    this.distance[origin] = this.priority[origin] = 0;
    this.open.pushOrDecrease(origin);
    while (this.open.size) {
      const cell = this.open.pop(), x = cell % this.columns, y = Math.floor(cell / this.columns);
      if (cell === end) {
        const path: Cell[] = [];
        for (let at = end; ; at = this.parent[at]!) {
          path.push([at % this.columns, Math.floor(at / this.columns)]);
          if (at === origin) return path.reverse();
        }
      }
      for (let i = 0; i < directions; i++) {
        const [dx, dy] = neighbors[i]!, nx = x + dx, ny = y + dy;
        const weight = this.weight(nx, ny);
        if (!Number.isFinite(weight)) continue;
        const diagonal = dx !== 0 && dy !== 0;
        if (diagonal && (!Number.isFinite(this.weight(nx, y)) || !Number.isFinite(this.weight(x, ny)))) continue;
        const next = ny * this.columns + nx;
        const score = this.distance[cell]! + weight * (diagonal ? Math.SQRT2 : 1);
        if (score >= this.distance[next]!) continue;
        const ax = Math.abs(gx - nx), ay = Math.abs(gy - ny);
        const heuristic = ax + ay + (directions === 8 ? (Math.SQRT2 - 2) * Math.min(ax, ay) : 0);
        this.distance[next] = score;
        this.priority[next] = score + heuristic;
        this.parent[next] = cell;
        this.open.pushOrDecrease(next);
      }
    }
    return [];
  }
}
