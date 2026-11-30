# Tiled 关卡、镜头编排与对象诊断

打开 [Tilemap 示例](../../examples/tilemap/index.html)，选择 **Playable Tiled room**。用 A／D 行走，空格跳跃。点击格子可读出 tile ID、连接掩码及碰撞尺寸。点击 **Inspect tiles** 切换到笔刷模式，再点击格子即可挖墙或补墙。前往东侧房间会触发镜头过渡，**Toggle overview** 可随时插入或退出全景镜头。

## 地图与碰撞

从 `@haiyue/extensions/tilemap` 导入 `importTiledMap`、`bindTileCollisions`。把解析后的 TMJ 和借用的图集纹理源传给导入器。返回的每层含名称、可见性和普通 Tilemap2DComponent。可用 `image` 和 `atlas` 确认图片与布局，源纹理由应用释放。

```ts
const { layers, tileSet } = importTiledMap(json, textureSource);
const map = layers[0]!.map;
const binding = bindTileCollisions(scene.world, map, tileSet);
tileSet.paint(map, 12, 2, "stone");
tileSet.paint(map, 12, 2, null);
binding.dispose();
```

首版支持有限正交网格、单个内嵌图集、无压缩数字数组、多个等尺寸 tile layer，以及 tile 上的轴对齐矩形碰撞。外部 TSX、翻转 GID、动画 tile、地图对象层和多边形碰撞会报错。Tiled 左上原点在导入时转为海月左下原点。每个 tile 的标量自定义属性保留在定义中。设置字符串属性 `terrain` 和整数属性 `edges` 即可声明四邻接变体，北、东、南、西分别占 1、2、4、8。为每种地形提供一个省略 edges 的兜底变体，或给全 16 种掩码配置图块。笔刷只检查目标及四邻，调用原有分块更新。静态碰撞要求地图实体为单位变换；用 map 的 origin 放置地图。直接修改 cells 数组后须调用原有 markDirty。

## 镜头

从 `@haiyue/extensions/camera2d` 导入 `createCamera2DDirector`。传入相机实体、返回世界位置的跟随目标，以及按 id 命名的 shots。每个镜头提供 priority、durationMs 和目标函数，可选世界矩形 area 或 enabled 条件。每帧用已有时钟调用 update(deltaMs)。高优先级先选，同级按声明顺序；打断从当前展示位置过渡，退出最后一个触发区后回跟随。reset 可瞬移复位，dispose 释放相机写入权。

## 检查运行中的对象

在 [BVH LOD](../../examples/bvh-lod/index.html) 点球体，可看当前视图的表面距离、前后档位、阈值和滞回比例，并导出最近 32 条渲染决定。在 [Camera 2D](../../examples/camera2d/index.html) 展开 **Inspect GUI input**，点击 GUI 或按 Tab，可以查看事件发给谁、最后焦点以及是否被 GUI 消费。

代码中分别用组件的 `openSelectionTrace()` 和 GUI 系统的 `openInputTrace()` 开启记录，调用 snapshot() 读取，完成后 dispose()。键盘记录只显示导航键名称。未渲染的 LOD 对象不会产生新的选档样本。

Scene Editor 播放时可用 Alt + 单击选中网格对象，也可从原有实体选择入口查看。Inspector 显示刚体碰撞形状，使用提供追踪接口的 SDK 时还会显示 LOD 或 GUI 事件，诊断导出包含当前选中对象的最近记录。

## 图集与分块渲染

图块按行优先排列，编号从 1 开始，0 为空格。图集声明接受整数 `sourceWidth`、`sourceHeight`、`tileWidth`、`tileHeight` 和非负的 `margin`、`spacing`。通过 AssetManager 上传预乘 RGBA（`premultipliedAlpha: true`），最近邻采样位于首尾纹素中心。地图借用纹理；应用保存资源 ID，加载后重新绑定可恢复的纹理句柄，并在地图销毁后释放。`setAtlas(null)` 切回调色板，原 Int16Array 存档兼容。

`setCellTransform(column,row,value)` 支持 none、flip-x、flip-y、rotate-90、rotate-180 和 rotate-270 六种互斥选择。调整地图大小或克隆时按格子坐标保留变换。

每个渲染实体的块边长默认 32 格、上限 64 格；驻留块数 `maxResidentChunks` 默认 64、上限 256。图集或显式分块模式最多 1,048,576 个格子。轴对齐镜头裁剪不可见块；旋转或不适合裁剪的投影绘制全图。缓存已满时用独立工作流绘制其余可见块。统计 GPU 资源时计入工作流、uniform 和退役缓冲。未提交的录制快照最多同时保留 32 个，调用方需提交或取消。静止画面复用顶点，设备恢复和销毁走原有提交回调与 GPUResourceTracker。
