type Values = {
  number: number;
  string: string;
  boolean: boolean;
  enum: number;
  color: readonly [number, number, number, number];
};
export interface LiveModelValues {
  list(path: readonly string[]): LiveModelList;
  read<K extends keyof Values>(kind: K, path: readonly string[]): Values[K];
  write<K extends keyof Values>(kind: K, path: readonly string[], value: Values[K]): void;
}

export interface LiveListItem extends LiveModelValues {
  readonly model: string;
  readonly name: string;
  dispose(): void;
}

export interface LiveModelList {
  readonly size: number;
  item(index: number): LiveListItem;
  insert(index: number, item: LiveListItem): void;
  remove(index: number): void;
  replace(index: number, item: LiveListItem): void;
  move(from: number, to: number): void;
}

export interface LiveScriptSession extends LiveModelValues {
  /** Install encoded bytes on a named image in the live file. Takes effect on the next draw. */
  replaceImage(name:string, bytes:Uint8Array, expectedSha256:string):
    Promise<'applied' | 'missing' | 'integrity-failure' | 'superseded'>;
  newItem(model: string, preset?: string): LiveListItem;
  cancelPointer(id: number): void;
  /** DOM scroll deltas in backing pixels, monotonic timestamp in seconds. */
  scroll(
    x: number,
    y: number,
    dx: number,
    dy: number,
    seconds: number,
    precise?: boolean,
    phase?: 0 | 1 | 2 | 3 | 4,
    id?: number,
  ): number;
  /** Coordinates are in canvas backing pixels, with origin at the top left. */
  pointer(
    kind: 'pointer-down' | 'pointer-move' | 'pointer-up' | 'pointer-exit',
    x: number,
    y: number,
    id: number,
  ): void;
  advance(seconds: number): void;
  dispose(): void;
}
/** Pass the initialized low-level runtime from @rive-app/webgl2, verified at 2.57.1. */
export function openLiveSession(
  runtime: unknown,
  canvas: HTMLCanvasElement,
  bytes: Uint8Array,
  selection: { artboard?: string; stateMachine?: string },
): Promise<LiveScriptSession>;
export function runLiveCanvas(canvas:HTMLCanvasElement,session:LiveScriptSession,signal:AbortSignal,
  onError?:(error:unknown)=>void):()=>void;
