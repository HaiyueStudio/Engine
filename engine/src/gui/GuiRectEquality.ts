import type {GuiRect} from './GuiTypes';

export function sameGuiRect(a: Readonly<GuiRect>, b: Readonly<GuiRect>): boolean {
  return a.x===b.x&&a.y===b.y&&a.width===b.width&&a.height===b.height;
}
export function finiteGuiRect(rect: Readonly<GuiRect>): boolean {
  return Number.isFinite(rect.x)&&Number.isFinite(rect.y)&&Number.isFinite(rect.width)&&Number.isFinite(rect.height);
}
