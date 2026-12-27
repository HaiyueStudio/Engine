import assert from 'node:assert/strict';

// Both tests use the same layer order as the pinned authoring files.
export function checkModelChanges({Self, Named, SourceFirst, TargetFirst, ListTiming, NestedTiming,
  Increment, Cascade, Stateful, Watch, TriggerWatch}) {
  assert.deepEqual(SourceFirst.map(f=>f.xy),[[250,250],[111,250],[111,222]]);
  assert.deepEqual(TargetFirst.map(f=>f.xy),[[252.5,182],[111,182],[111,222]]);
  assert.deepEqual(Stateful.map(f=>f.amount),[12,12,100,100,150,150,100]);
  for(const [frames,index] of [[ListTiming,1],[NestedTiming,12]]) {
    assert.equal(frames.length,5);
    // The two fixtures enumerate the same twelve delays in different orders.
    // Editing one instance must not reset or retime any of the other eleven.
    const delays=frames===ListTiming ? [1,2,3,4,5,6,7,8,9,10,11,12] : [10,11,12,7,8,9,4,5,6,3,2,1];
    for(const [i,elapsed] of [0,50,150,250,266].entries()) {
      for(const [j,n] of delays.entries()) {
        if(j+1===index) continue;
        const ratio=elapsed/(100*n);
        assert(Math.abs(frames[i].mix[j+1]-(ratio>=1?0:ratio))<1e-8);
      }
    }
    for(const [i,mix] of [0,.5,.75,0,0].entries()) {
      assert.equal(frames[i].mix.length,13);
      assert(Math.abs(frames[i].mix[index]-mix)<1e-8);
    }
  }
  assert.deepEqual(Increment.map(f=>f.amount),[0,1,1,2,2]);
  assert.deepEqual(Cascade.map(f=>f.amount),[0,10,10,20,20].map(n=>[n,n,n]));
  assert.deepEqual(Watch.map(f=>f.events),[[],['ding'],[],['ding']]);
  const initial=['Initial value','Initial value'],changed=['changed-text-1','changed-text-2'];
  assert.deepEqual(TriggerWatch.map(f=>f.labels),[initial,initial,changed,changed]);
  for (const f of Named.slice(1)) assert.deepEqual(f.color,[1,0,0,1]);
  const clips=(frames,i)=>frames.map(f=>f.states[i].split('::').at(-1));
  // A change is local to one advance. The trigger and number must coincide.
  assert.deepEqual(clips(Self,1).slice(0,8),[4,4,4,4,0,0,0,0].map(n=>'clip-'+n));
  assert.deepEqual(clips(Self,0).slice(0,8),[4,4,4,3,2,2,2,2].map(n=>'clip-'+n));
  // Add, observe the same list, remove. Only the two mutations fire.
  assert.deepEqual(clips(Self,2),[...Array(8).fill('clip-2'),'clip-1','clip-1','clip-0']);
  for(const i of [3,4,5]) assert.deepEqual(clips(Self,i).slice(0,8),[2,2,2,2,2,2,1,1].map(n=>'clip-'+n));
  assert(Named.every(f=>f.states.length===62));
  assert.deepEqual(clips(Named,4),[261,261,261,266,266,266,266].map(n=>'clip-'+n));
  assert.deepEqual(clips(Named,18),['clip-100',...Array(4).fill('exit-object:00004663'),'clip-100','clip-100']);
  assert.deepEqual(clips(Named,51),[30,28,28,28,28,30,30].map(n=>'clip-'+n));
  assert.deepEqual(clips(Named,59),[3,2,2,2,2,3,3].map(n=>'clip-'+n));
  for (const i of [2,4,6]) assert.deepEqual(Named[i].states,Named[i-1].states);
}
