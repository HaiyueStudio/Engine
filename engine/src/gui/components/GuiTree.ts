import * as GuiPaint from '../rendering/GuiControlPaintPrimitives';
import {admitGuiControl} from '../GuiControlIdentity';
import { containsPoint, GuiDirtyFlags, GuiElementOptions, GuiPointerEvent, GuiRect, GuiValueChangeHandler, type GuiActionEvent } from '../GuiTypes';
import { GuiElement } from './GuiElement';
import { requiredItemAt } from '../../math/arrayAccess';
import {GuiTreeMotion,guiTreeRowClip,guiTreeRowActive} from '../input/GuiTreeMotion';
import {guiMilliseconds} from '../GuiTransition';
import {notifyGuiActivity} from '../GuiLayoutState';
import {markGuiStateDirty} from '../GuiInvalidationState';

export interface GuiTreeNode<T = string> {
  key: string;
  label: string;
  value?: T;
  disabled?: boolean;
  children?: GuiTreeNode<T>[];
}

export interface GuiTreeVisibleNode<T = string> {
  node: GuiTreeNode<T>;
  depth: number;
  index: number;
  rowRect: GuiRect;
}

export interface GuiTreeOptions<T = string> extends GuiElementOptions {
  nodes?: GuiTreeNode<T>[];
  expandedKeys?: Iterable<string>;
  selectedKey?: string | null;
  rowHeight?: number;
  indent?: number;
  onExpand?: GuiValueChangeHandler<string[]>;
  onSelect?: GuiValueChangeHandler<GuiTreeNode<T>>;
  /** Expand/collapse duration in milliseconds. 0 keeps immediate changes (default). */
  animationMs?: number;
}

export class GuiTree<T = string> extends GuiElement {
  private static readonly __controlIdentityGuiTree = /* @__PURE__ */ (() => admitGuiControl(GuiTree.prototype, 'GuiTree', undefined, paintGuiTree))();
  static override readonly themeControlType: string = 'GuiTree';
  nodes: GuiTreeNode<T>[];
  expandedKeys: Set<string>;
  selectedKey: string | null;
  rowHeight: number;
  indent: number;
  onExpand: GuiValueChangeHandler<string[]> | null;
  onSelect: GuiValueChangeHandler<GuiTreeNode<T>> | null;
  animationMs: number;

  private visibleRows: GuiTreeVisibleNode<T>[] = [];
  private rowsDirty = true;
  private motion:GuiTreeMotion<T>|undefined;

  constructor(options: GuiTreeOptions<T> = {}) {
    super({ width: 240, height: 180, focus: {mode: 'all'}, ...options });
    this.nodes = options.nodes ?? [];
    this.expandedKeys = new Set(options.expandedKeys ?? []);
    this.selectedKey = options.selectedKey ?? null;
    this.rowHeight = options.rowHeight ?? 28;
    this.indent = options.indent ?? 18;
    this.onExpand = options.onExpand ?? null;
    this.onSelect = options.onSelect ?? null;
    this.animationMs = options.animationMs ?? 0;
  }

  get visibleNodes(): GuiTreeVisibleNode<T>[] {
    if (this.rowsDirty) this.rebuildVisibleRows();
    return this.visibleRows;
  }

  setNodes(nodes: GuiTreeNode<T>[]): void {
    this.finishAnimation();
    this.nodes = nodes;
    this.rowsDirty = true;
    this.markDirty(GuiDirtyFlags.Layout | GuiDirtyFlags.Visual | GuiDirtyFlags.Text);
  }

  setExpanded(key: string, expanded: boolean, emit = false): void {
    const had = this.expandedKeys.has(key);
    if (had === expanded) return;
    const duration=guiMilliseconds(this.animationMs),animate=duration>0&&this.rowHeight>0&&this.visibleNodes.some(row=>row.node.key===key&&guiTreeRowActive(row));
    if(animate&&!this.motion)this.motion=new GuiTreeMotion(this.nodes,this.expandedKeys,this.rowHeight);
    else if(!animate)this.finishAnimation();
    if (expanded) this.expandedKeys.add(key);
    else this.expandedKeys.delete(key);
    if(animate)this.motion!.start(key,expanded,duration);
    if(this.motion&&!this.motion.animating)this.motion=undefined;
    this.rowsDirty = true;
    this.markDirty(GuiDirtyFlags.Layout | GuiDirtyFlags.Visual | GuiDirtyFlags.Text | GuiDirtyFlags.Input);
    notifyGuiActivity(this);
    if (emit) this.onExpand?.(Array.from(this.expandedKeys));
  }

  toggleExpanded(key: string, emit = false): void {
    this.setExpanded(key, !this.expandedKeys.has(key), emit);
  }

  setSelectedKey(key: string | null, emit = false): void {
    if (this.selectedKey === key) return;
    this.selectedKey = key;
    this.markDirty(GuiDirtyFlags.Visual | GuiDirtyFlags.Input);
    if (emit && key !== null) {
      const node = this.findNode(key);
      if (node) this.onSelect?.(node);
    }
  }

  findNode(key: string): GuiTreeNode<T> | null {
    const stack = [...this.nodes];
    for (let i = 0; i < stack.length; i++) {
      const node = requiredItemAt(stack, i, 'GUI tree traversal');
      if (node.key === key) return node;
      if (node.children) stack.push(...node.children);
    }
    return null;
  }

  getRowAt(x: number, y: number): GuiTreeVisibleNode<T> | null {
    if (!containsPoint(this.rect, x, y)) return null;
    return this.visibleNodes.find(row=>guiTreeRowActive(row)&&containsPoint(row.rowRect,x,y)&&(!guiTreeRowClip(row)||containsPoint(guiTreeRowClip(row)!,x,y)))??null;
  }

  get animating():boolean{return this.motion?.animating??false;}
  advanceAnimation(deltaMs:number):void {
    if(!this.motion)return;
    if(!guiMilliseconds(this.animationMs)){this.finishAnimation();return;}
    const before=new Set(this.visibleNodes.map(row=>row.node.label));
    if(!this.motion.advance(deltaMs))return;
    this.rowsDirty=true;if(!this.motion.animating)this.motion=undefined;
    const changedText=this.visibleNodes.some(row=>!before.has(row.node.label));
    if(changedText)this.markDirty(GuiDirtyFlags.Visual|GuiDirtyFlags.Text|GuiDirtyFlags.Input);else markGuiStateDirty(this);
    notifyGuiActivity(this);
  }
  finishAnimation():void {if(!this.motion)return;this.motion=undefined;this.rowsDirty=true;this.markDirty(GuiDirtyFlags.Visual|GuiDirtyFlags.Text|GuiDirtyFlags.Input);notifyGuiActivity(this);}

  isOnExpander(row: GuiTreeVisibleNode<T>, x: number): boolean {
    if (!row.node.children?.length) return false;
    const expanderX = expanderLeft(this, row) - 4;
    return x >= expanderX && x <= expanderX + 16;
  }

  override handleClick(event: GuiPointerEvent): void {
    super.handleClick(event);
    const row = this.getRowAt(event.x, event.y);
    if (!row || row.node.disabled) return;
    if (this.isOnExpander(row, event.x)) {
      this.toggleExpanded(row.node.key, true);
      return;
    }
    this.setSelectedKey(row.node.key, true);
  }

  override handleAction(event: GuiActionEvent): void {
    super.handleAction(event);
    if(event.consumed)return;
    const rows=this.visibleNodes.filter(guiTreeRowActive),enabled=rows.filter(row=>!row.node.disabled);
    const selected=rows.find(row=>row.node.key===this.selectedKey);
    if(event.action==='up'||event.action==='down') {
      if(!enabled.length)return;
      const index=enabled.findIndex(row=>row.node.key===this.selectedKey);
      const next=enabled[index<0?0:Math.max(0,Math.min(enabled.length-1,index+(event.action==='down'?1:-1)))];
      if(next)this.setSelectedKey(next.node.key,true);
      event.consume();
    } else if(event.action==='right'&&selected&&!selected.node.disabled&&selected.node.children?.length) {
      if(!this.expandedKeys.has(selected.node.key))this.setExpanded(selected.node.key,true,true);
      else {const after=rows.slice(rows.indexOf(selected)+1),end=after.findIndex(row=>row.depth<=selected.depth);const child=(end<0?after:after.slice(0,end)).find(row=>row.depth===selected.depth+1&&!row.node.disabled);if(child)this.setSelectedKey(child.node.key,true);}
      event.consume();
    } else if(event.action==='left'&&selected&&!selected.node.disabled) {
      if(this.expandedKeys.has(selected.node.key))this.setExpanded(selected.node.key,false,true);
      else {const parent=rows.slice(0,rows.indexOf(selected)).reverse().find(row=>row.depth<selected.depth&&!row.node.disabled);if(!parent)return;this.setSelectedKey(parent.node.key,true);}
      event.consume();
    } else if(event.action==='confirm'&&enabled.length) {
      const row=selected&&!selected.node.disabled?selected:enabled[0];
      if(row){if(this.selectedKey===row.node.key)this.onSelect?.(row.node);else this.setSelectedKey(row.node.key,true);event.consume();}
    }
  }

  private rebuildVisibleRows(): void {
    if(this.motion?.animating){this.visibleRows=this.motion.rows(this.getContentRect());this.rowsDirty=false;return;}
    const rows: GuiTreeVisibleNode<T>[] = [];
    const content = this.getContentRect(), bottom = content.y + content.height;
    const visit = (nodes: GuiTreeNode<T>[], depth: number): boolean => {
      for (const node of nodes) {
        const index = rows.length;
        const y = content.y + index * this.rowHeight;
        if (y >= bottom) return false;
        rows.push({
          node,
          depth,
          index,
          rowRect: {
            x: content.x,
            y,
            width: content.width,
            height: this.rowHeight,
          },
        });
        if (node.children?.length && this.expandedKeys.has(node.key)) {
          if (!visit(node.children, depth + 1)) return false;
        }
      }
      return true;
    };
    visit(this.nodes, 0);
    this.visibleRows = rows;
    this.rowsDirty = false;
  }

  override layout(parentRect: GuiRect): void {
    if(this.motion&&!this.motion.matches(this.nodes,this.rowHeight))this.finishAnimation();
    super.layout(parentRect);
    this.rowsDirty = true;
  }
}

function expanderLeft<T>(tree: GuiTree<T>, row: GuiTreeVisibleNode<T>, offset?: number): number {
  if (offset === undefined) {
    const box = GuiPaint.guiContentBox(tree, 0, tree.getTheme().fontSize);
    offset = box.text.x - box.rect.x;
  }
  return row.rowRect.x + offset + row.depth * tree.indent + 8;
}

/** Original built-in painter; retained with this control, not every GUI owner. */
function paintGuiTree(context:GuiPaint.GuiControlPaintContext, tree: GuiTree, theme: GuiPaint.GuiTheme): void {
    const content = GuiPaint.guiContentBox(tree, 0, theme.fontSize);
    const radius = context.styleFor(tree).radius ?? theme.radius;
    context.addRect(tree.rect.x, tree.rect.y, tree.rect.width, tree.rect.height, radius, GuiPaint.colorToRgba(context.styleFor(tree).borderColor, theme.colors.border));
    context.addRect(tree.rect.x + 1, tree.rect.y + 1, tree.rect.width - 2, tree.rect.height - 2, Math.max(0, radius - 1), GuiPaint.colorToRgba(context.styleFor(tree).backgroundColor, theme.colors.surface));

    for (const row of tree.visibleNodes) {
      const rowClip=guiTreeRowClip(row);
      if (!rowClip&&row.rowRect.y + row.rowRect.height > content.rect.y + content.rect.height) continue;
      const previousClip=context.currentClip;if(rowClip)context.currentClip=context.clipRect(rowClip);
      try {
      const selected = row.node.key === tree.selectedKey;
      if (selected) {
        context.addRect(row.rowRect.x + 2, row.rowRect.y + 2, row.rowRect.width - 4, row.rowRect.height - 4, Math.max(0, radius - 2), GuiPaint.withAlpha(GuiPaint.colorToRgba(theme.colors.primary, theme.colors.primary), 0.34));
      }

      const baseX = expanderLeft(tree, row, content.text.x - content.rect.x);
      if (row.node.children?.length) {
        const arrowColor = GuiPaint.colorToRgba(theme.colors.textMuted, theme.colors.textMuted);
        const cy = row.rowRect.y + row.rowRect.height * 0.5;
        context.addRect(baseX, cy - 1, 10, 2, 1, arrowColor);
        if (!tree.expandedKeys.has(row.node.key)) context.addRect(baseX + 4, cy - 5, 2, 10, 1, arrowColor);
      }

      const labelX = baseX + 18;
      const color = row.node.disabled
        ? GuiPaint.withAlpha(GuiPaint.colorToRgba(theme.colors.textMuted, theme.colors.textMuted), 0.55)
        : GuiPaint.colorToRgba(theme.colors.text, theme.colors.text);
      context.addText(row.node.label, labelX, row.rowRect.y, Math.max(0, row.rowRect.x + row.rowRect.width - labelX - 8), row.rowRect.height, theme.fontSize, color, true);
      }finally{context.currentClip=previousClip;}
    }
  }
