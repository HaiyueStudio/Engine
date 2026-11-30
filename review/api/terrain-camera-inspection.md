# Terrain, shot and inspection API review

The tilemap subpath adds three runtime exports, `TileSet2D`, `importTiledMap` and `bindTileCollisions`, and two data types, `TileDefinition2D` and `TileCollisionRect`. The camera2d subpath adds the `createCamera2DDirector` factory and the `CameraShot2D` type. These seven named additions are attributed in the public capability inventory. Root exports and growth reserves stay fixed.

The TMJ reader lowers its supported orthogonal subset to ordinary map components and shared tile definitions. Atlas ownership belongs to the caller. Static collision bindings use the public backend-free body type and the caller's physics world. Dispose a binding before replacing the layer or destroying its world. Shots use the existing camera writer and application clock.

`BvhLod3D.openSelectionTrace()` records renderer decisions with view identity. `GuiSystem.openInputTrace()` records input routes on its surface. Each lease retains the last 32 samples. Snapshots contain scalar data, with no typed text, native events, mesh references or GPU handles. Requesting a lease is optional. The Editor uses capability detection with its older SDK.

See the [usage and format limits](../../docs/engine-guide/terrain-camera-inspection.md).
