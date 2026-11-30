# 2D 巡逻、寻路和照明

运行 `npm run build:target -- example:tilemap`，从 Tilemap 示例进入 **Night watch**。打开门可以缩短守卫路线；移动火把可观察墙后的投影，左上角绿色状态标记保持原色。使用 Alert guard、Lose target 和 Step guard 查看决策和行进路径。

## 网格寻路

从 `@haiyue/engine/navigation` 导入 `GridPathfinder2D`。构造时指定列、行和格子费用函数。`findPath(start, goal, 4 | 8)` 返回包含起终点的有序坐标，不可达返回空数组。费用为零或 Infinity 表示阻挡，其他费用必须有限且至少为 1。斜移距离按 √2 计费，斜向相邻的两个正交格均须可通过。每次查询读取当前地图，门和地形修改在下一次查询生效。一次查询内应保持费用稳定。

```ts
const grid = new GridPathfinder2D(map.columns, map.rows, (x, y) => {
  const tile = tileSet.get(map.getCell(x, y));
  return tile?.collision?.length ? Infinity : Number(tile?.properties?.cost ?? 1);
});
const route = grid.findPath([1, 2], [8, 2], 8);
```

## 照明与遮挡

从 `@haiyue/extensions/lighting2d` 导入 `LightLayer2DSystem`。指定相机、世界矩形、光照图栅格的列数／行数和初始光场。按渲染优先级依次绘制受光的瓦片和精灵、光照系统、常亮的 HUD。光照乘到已有 RGB，保留目标颜色的 alpha。接收范围是此阶段已经画出的内容。灯、简单遮挡多边形与光照层都可指定 32 位 mask；三者共享的位决定遮挡。每层只应接收一次叠加，多个系统作用于同一目标区域会相乘。

调用 `setField({ambient, lights, occluders})` 可整体替换光场。世界坐标以矩形左下角为原点偏移；RGB 分量范围均为 0 到 1。纹理分辨率独立于视窗尺寸。光场变化时会在 CPU 重新生成整张光照图，并在下次绘制时上传；未变化的帧复用 GPU 纹理。移动大量点灯时应按实际场景测试更新成本。每层上限为 64 个点灯、256 个遮挡多边形、1,048,576 个纹素。

## 实验性行为树

`@haiyue/extensions/experimental/behavior-tree` 提供 `BehaviorTree` 和 `BehaviorNode`。每个 NPC 有自己的黑板和运行状态，节点 ID 在一棵树内唯一。选择器默认从第一分支重查，序列默认从上次运行的子项继续。需要每次重查视线条件的追击序列可指定 `reactive: true`。动作用 `running` 跨 tick 保持运行，分支切换或 reset 时调用动作的 `cancel` 释放资源。`inspect()` 返回最近一次决策的有序快照，示例中可看到视线条件失败、追击取消、巡逻运行。第二个独立产品接入前保持实验入口。
