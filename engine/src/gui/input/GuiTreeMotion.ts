import type {GuiTreeNode,GuiTreeVisibleNode} from '../components/GuiTree';
import type {GuiRect} from '../GuiTypes';
import {GuiTransition} from '../GuiTransition';

interface Branch<T>{node:GuiTreeNode<T>;parent:Branch<T>|null;depth:number;children:Branch<T>[];factor:number;height:number;}
const rowClips=new WeakMap<object,GuiRect>(),inactiveRows=new WeakSet<object>();
export function guiTreeRowClip(row:object):GuiRect|undefined{return rowClips.get(row);}
export function guiTreeRowActive(row:object):boolean{return !inactiveRows.has(row);}

/** Cache open-subtree extents once; ticks update only animated branches and their ancestors. */
export class GuiTreeMotion<T>{
  private readonly roots:Branch<T>[]=[];
  private readonly byKey=new Map<string,Branch<T>[]>();
  private readonly transitions=new Map<string,GuiTransition>();
  constructor(private readonly nodes:GuiTreeNode<T>[],private readonly expanded:Set<string>,private readonly rowHeight:number){this.build(nodes,null,this.roots);}
  get animating():boolean{return [...this.transitions.values()].some(value=>value.running);}
  matches(nodes:GuiTreeNode<T>[],rowHeight:number):boolean{return this.nodes===nodes&&this.rowHeight===rowHeight;}
  private build(nodes:GuiTreeNode<T>[],parent:Branch<T>|null,output:Branch<T>[]):void{
    const order:Branch<T>[]=[],pending:{nodes:GuiTreeNode<T>[];parent:Branch<T>|null;output:Branch<T>[]}[]=[{nodes,parent,output}];
    while(pending.length){const current=pending.pop()!;
      for(const node of current.nodes){
        const branch:Branch<T>={node,parent:current.parent,depth:(current.parent?.depth??-1)+1,children:[],factor:this.expanded.has(node.key)?1:0,height:0};
        current.output.push(branch);order.push(branch);const matches=this.byKey.get(node.key);if(matches)matches.push(branch);else this.byKey.set(node.key,[branch]);
        if(branch.factor&&node.children?.length)pending.push({nodes:node.children,parent:branch,output:branch.children});
      }
    }
    for(let i=order.length-1;i>=0;i--){const branch=order[i]!;branch.height=branch.children.reduce((height,child)=>height+this.rowHeight+child.height*child.factor,0);}
  }
  start(key:string,target:boolean,duration:number):void{
    const branches=this.byKey.get(key);if(!branches?.length)return;
    for(const branch of branches)if(target&&!branch.children.length&&branch.node.children?.length)this.build(branch.node.children,branch,branch.children);
    // Newly opened descendants were absent from the previous cached extents.
    const ordered=[...this.byKey.values()].flat().sort((a,b)=>b.depth-a.depth);
    for(const branch of ordered)branch.height=branch.children.reduce((height,child)=>height+this.rowHeight+child.height*child.factor,0);
    let transition=this.transitions.get(key);if(!transition){transition=new GuiTransition(branches[0]!.factor);this.transitions.set(key,transition);}
    transition.start(target?1:0,duration*Math.abs((target?1:0)-transition.value));
    if(!transition.running)for(const branch of [...branches].sort((a,b)=>b.depth-a.depth))this.factor(branch,transition.value);
  }
  private factor(branch:Branch<T>,value:number):void{
    let delta=branch.height*(value-branch.factor);branch.factor=value;
    for(let parent=branch.parent;parent;parent=parent.parent){parent.height+=delta;delta*=parent.factor;}
  }
  advance(delta:number):boolean{
    const changes:{branch:Branch<T>;value:number}[]=[];
    for(const [key,transition]of this.transitions)if(transition.advance(delta))for(const branch of this.byKey.get(key)??[])changes.push({branch,value:transition.value});
    changes.sort((a,b)=>b.branch.depth-a.branch.depth);for(const {branch,value}of changes)this.factor(branch,value);
    return changes.length>0;
  }
  rows(content:GuiRect):GuiTreeVisibleNode<T>[] {
    const rows:GuiTreeVisibleNode<T>[]=[],bottom=content.y+content.height;
    const visit=(branches:Branch<T>[],start:number,clip:GuiRect,logical:boolean):void=>{
      let y=start;
      for(const branch of branches){
        if(y>=clip.y+clip.height||y>=bottom)break;
        if(y+this.rowHeight>clip.y){
          const row={node:branch.node,depth:branch.depth,index:rows.length,rowRect:{x:content.x,y,width:content.width,height:this.rowHeight}};
          rows.push(row);rowClips.set(row,clip);if(!logical)inactiveRows.add(row);
        }
        y+=this.rowHeight;const height=branch.height*branch.factor;
        if(height>0){const top=Math.max(y,clip.y),end=Math.min(y+height,clip.y+clip.height,bottom);if(end>top)visit(branch.children,y,{x:clip.x,y:top,width:clip.width,height:end-top},logical&&this.expanded.has(branch.node.key));}
        y+=height;
      }
    };
    visit(this.roots,content.y,content,true);return rows;
  }
}
