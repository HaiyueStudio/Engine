# 0148 · Gameplay authoring utilities

The gameplay kit uses one action map and one sampler per player. Help prompts read the same live bindings
as gameplay. The room brush resolves all terrain neighbors against the final cell set and produces one undo entry.
Behavior history is opt-in and bounded per observed tree. Interactive music uses an owned mixer lease and the
source playback clock. Hosts can opt in by exposing the elapsed source time on each voice. Next-bar transitions and
crossfades require this clock and start on the first game update at or after the boundary.

| Extensions entry | Previous | Added exports |
| --- | ---: | --- |
| input-actions | 6 | ActionPrompts, ActionPrompt |
| tilemap | 15 | TerrainStroke |
| experimental/behavior-tree | 2 | BehaviorFrame, recordBehaviorHistory |
| audio | 5 | InteractiveMusic, MusicSection, MusicTransition |

Existing reserves and package size limits apply. The public consumers are the gameplay kit and the tilemap room
and guard examples. Regression coverage is in extensions/test/gameplay-utilities.test.mjs.
