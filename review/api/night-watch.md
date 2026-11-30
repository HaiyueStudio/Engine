# Grid navigation, world lighting and guard behavior

The navigation facade adds GridPathfinder2D. The existing heightfield and the independent grid search share the indexed priority queue. Search reads caller-owned cell data and does not require physics, an ECS world or a renderer.

The focused lighting2d entry exposes LightLayer2DSystem and the LightField2D and LightLayerBounds types. A caller selects the world region, resolution, receiving pass and occluders. The system reuses tile geometry, its shader and GPU retirement tracking. The experimental/behavior-tree entry exposes BehaviorTree and BehaviorNode. Stabilization requires a second independent consumer.

The runnable tilemap night-watch scene consumes all three entries. Its browser verifier compares actual pixels for the light switch, the open doorway and the unlit HUD, and checks the route and decision trace. See the [guide](../../docs/engine-guide/night-watch.md).

Focused installed consumers retain the lighting class under the same 48,000 B gzip limit as tilemap, and the experimental tree under 2,800 B. The package envelopes are independent of these leaf checks.
