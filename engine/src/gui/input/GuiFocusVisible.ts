import type {GuiElement} from '../components/GuiElement';
import type {GuiActionEvent} from '../GuiTypes';
import {markGuiPaintDirty} from '../GuiInvalidationState';

const pointerFocus = new WeakSet<GuiElement>();
interface FocusOwner {readonly focused: GuiElement | null;}
const navigationFocus = new WeakSet<FocusOwner>();
/** Pointer activation retains semantic focus. */
export function guiFocusRingVisible(element: GuiElement): boolean {return !pointerFocus.has(element);}
export function setGuiPointerFocus(element: GuiElement | null, pointer: boolean): void {
  if (!element || pointerFocus.has(element) === pointer) return;
  if (pointer) pointerFocus.add(element); else pointerFocus.delete(element);
  // Unfocused targets are painted by handleFocus; notifying earlier can re-enter focus before its transaction starts.
  if (element.focused) markGuiPaintDirty(element);
}

/** One input domain owns the modality, including focus transferred by popup callbacks. */
export function setGuiFocusNavigation(owner: FocusOwner, visible: boolean): void {
  if (visible) navigationFocus.add(owner); else navigationFocus.delete(owner);
  setGuiPointerFocus(owner.focused, !visible);
}

export function inheritGuiFocusVisibility(owner: FocusOwner, element: GuiElement | null): void {
  setGuiPointerFocus(element, !navigationFocus.has(owner));
}

export function showGuiFocusForAction(owner: FocusOwner, action: GuiActionEvent['action'], source: GuiActionEvent['source']): void {
  if (source === 'gamepad' || action === 'next' || action === 'previous' || action === 'left' || action === 'right' || action === 'up' || action === 'down')
    setGuiFocusNavigation(owner, true);
}
