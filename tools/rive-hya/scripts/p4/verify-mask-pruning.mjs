// Compare consecutive local kits without assuming that matching pixels imply
// the same hierarchy. Only unused compositing on empty leaves may differ.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sha} from './identity.mjs';

const [before,after,output]=process.argv.slice(2);
assert(output,'Expected previous kit, current kit and output file');
const cases=root=>join(root,'site','cases');
const names=root=>readdirSync(cases(root)).sort();
assert.deepEqual(names(before),names(after));
const rows=names(after).map(id=>{
  const files=[before,after].map(root=>readFileSync(join(cases(root),id,'composition.json')));
  const [a,b]=files.map(bytes=>JSON.parse(bytes));
  const nodes=b.parts[0].document.nodes;
  const parents=new Set(nodes.map(n=>n.parent));
  let removed=0;
  for(const [i,node] of a.parts[0].document.nodes.entries()) {
    if (!node.composite || nodes[i]?.composite) continue;
    assert.equal(node.id,nodes[i].id);
    assert.equal(node.components.length,0);
    assert(!parents.has(node.id));
    delete node.composite;
    removed++;
  }
  assert.deepEqual(a,b,id);
  return {id,previous:sha(files[0]),current:sha(files[1]),removed};
});
writeFileSync(output,JSON.stringify({rows,total:rows.reduce((sum,r)=>sum+r.removed,0)},null,2)+'\n');
