import { createInspectionChannel } from '../core/InspectionTrace';
export interface LodSelectionSample {
  readonly frame: number;
  readonly view: string;
  readonly distance: number;
  readonly previousLevel: number;
  readonly level: number;
  readonly hysteresis: number;
  /** Unbounded final threshold is encoded as null for JSON export. */
  readonly thresholds: readonly (number | null)[];
}
export const lodSelectionTrace = /* @__PURE__ */ createInspectionChannel<LodSelectionSample>();
