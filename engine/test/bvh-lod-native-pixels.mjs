/** Global distance order is a separate visual requirement from per-object history. */
export function analyzeBvhLodDistanceOrder(rows) {
  const sorted=[...rows].sort((a,b)=>a.distance-b.distance),counts=[0,0,0],first=[];
  let inversionPairs=0,maxDistanceGap=0,example=null;
  for(const row of sorted){
    for(let level=row.level+1;level<3;level++)if(counts[level]){
      inversionPairs+=counts[level];const nearer=first[level],gap=row.distance-nearer.distance;
      if(gap>maxDistanceGap){maxDistanceGap=gap;example={near:{name:nearer.name,distance:nearer.distance,level:nearer.level},far:{name:row.name,distance:row.distance,level:row.level}};}
    }
    first[row.level]??=row;counts[row.level]++;
  }
  return {inversionPairs,maxDistanceGap,example};
}

// Check unoccluded projected sphere centres against the example's three flat
// material colours. Exclude HUD, near-plane clipping and foreground occlusion.
export function validateBvhLodPixels(image, snapshot) {
  const {width, height, data} = image, m = snapshot.matrix, panel = snapshot.panel;
  const projected = snapshot.rows.map(row => {
    const [x, y, z] = row.position;
    const depth = m[3] * x + m[7] * y + m[11] * z + m[15];
    return {...row, depth,
      x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / depth * .5 + .5) * width,
      y: (.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / depth * .5) * height,
      radius: Math.abs(height * snapshot.projection[5] * 1.1 / depth / 2),
    };
  });
  const levels = [0, 0, 0], errors = [];
  for (const row of projected) {
    if (row.depth <= 1.2 || row.depth > 238.9 || row.x < 8 || row.x > width - 8 || row.y < 8 || row.y > height - 35) continue;
    if (row.x >= panel.left - 5 && row.x <= panel.right + 5 && row.y >= panel.top - 5 && row.y <= panel.bottom + 5) continue;
    if (projected.some(other => other.id !== row.id && other.depth > 0 && other.depth < row.depth
      && Math.hypot(other.x - row.x, other.y - row.y) < other.radius * 1.15)) continue;
    const votes = [0, 0, 0, 0];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const offset = ((Math.floor(row.y) + dy) * width + Math.floor(row.x) + dx) * 4;
      const [r, g, b] = data.subarray(offset, offset + 3);
      const color = g > r + 20 ? 0 : g > b + 20 ? 1 : r > g + 20 && b > g + 10 ? 2 : 3;
      votes[color]++;
    }
    const actual = votes.indexOf(Math.max(...votes));
    levels[row.level]++;
    if (actual !== row.expected) errors.push({name: row.name, expected: row.expected, actual, x: row.x, y: row.y});
  }
  return {checked: levels.reduce((a, b) => a + b, 0), levels, errors};
}
