import type {GuiElement} from '../components/GuiElement';
import {markGuiPaintDirty} from '../GuiInvalidationState';

const pointerFocus = new WeakSet<GuiElement>();
/** Pointer activation retains semantic focus. */
export function guiFocusRingVisible(element: GuiElement): boolean {return !pointerFocus.has(element);}
export function setGuiPointerFocus(element: GuiElement | null, pointer: boolean): void {
  if (!element || pointerFocus.has(element) === pointer) return;
  if (pointer) pointerFocus.add(element); else pointerFocus.delete(element);
  markGuiPaintDirty(element);
}
