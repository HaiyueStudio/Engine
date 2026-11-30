import { createInspectionChannel } from '../../core/InspectionTrace';
export interface GuiRouteSample {
  readonly event: string;
  readonly target: string | null;
  readonly focused: string | null;
  readonly consumed: boolean;
  readonly consumer: string | null;
}
export const guiRouteTrace = /* @__PURE__ */ createInspectionChannel<GuiRouteSample>();
