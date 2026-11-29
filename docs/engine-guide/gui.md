# Scrollable GUI and rule help

For the 0.2.2 candidate's shared Flex/Grid core, containers and panel/tab adapter, see [Shared layout](shared-layout.md).

## Show a short confirmation

The 0.2.1 candidate includes an engine-rendered Toast
([release scope](../for-ai/adr/0128-toast-in-021-release.md)):

```ts
import { GuiToast } from '@haiyue/engine/gui';
const saved = root.add(new GuiToast({
  x: 24, y: 24, width: 280, height: 48,
  text: 'Image saved', durationMs: 2200, animationMs: 200,
}));
// After the actual save promise succeeds:
saved.show();
// Supply icon: yourLoadedImage to display an optional borrowed image.
```

Try `GuiToast` in the [GUI Runtime playground](../../examples/gui-runtime/index.html).
Press **Show toast**, adjust timings, or trigger it again to replace the message.
It does not interrupt clicks. Call `hide()` to cancel. For long explanations,
use the help dialog. See [Toast options](../api/gui-controls.md#toast-notifications).

Use the stable `@haiyue/engine/gui` entrypoint. These controls render through
Haiyue GUI on both WebGPU browser and Native hosts; they do not create DOM views.
The new controls are a local development candidate (ADR 0102), pending a reviewed
minor release for public distribution.

```ts
import { GuiRoot, GuiScrollView, GuiButton, GuiHelpDialog } from '@haiyue/engine/gui';

const root = new GuiRoot();
const list = root.add(new GuiScrollView({
  x: 16, y: 80, width: 320, height: 240, contentHeight: 20 * 48,
}));
const help = root.add(new GuiHelpDialog({ width: '92%', height: 390 }));
for (let i = 0; i < 20; i++) {
  list.add(new GuiButton({
    x: 270, y: i * 48 + 7, width: 34, height: 34,
    text: '?', variant: 'outline', style: { radius: 17 },
    onClick: () => {
      help.setTitle(`Rule ${i + 1}`);
      help.setMessage('Describe the rule here. Long text wraps and can be scrolled.');
      help.show();
    },
  }));
}
// Attach root to the ordinary GuiSystem; layout uses logical viewport pixels.
```

`contentHeight` describes the complete vertical content, while the viewport uses
the ordinary width/height options. Call `setContentHeight` after content changes.
`scrollTo`, `scrollBy`, `scrollY` and `maxScrollY` use logical pixels. Offsets clamp
when content or viewport dimensions change. `showScrollbar` defaults to true.
Children are positioned relative to the scrolled content and clipped for drawing
and input, including nested views. Wheel and touch dragging are handled by
GuiSystem. Dragging suppresses button/switch clicks after a six-pixel threshold;
short taps still activate controls. A modal remains above its containing viewport.

Help stays open after a click. Its close button and outside backdrop dismiss it;
clicking inside the dialog does not. The inherited `setTitle`, `setMessage`,
`show`, `hide`, and `onClose` API applies. `body` is the read-only scroll viewport
reference; the dialog owns its generated text children. Configure colors with
`style` and `messageLabel.style`, and font size through `messageLabel.setFontSize`.
For non-Latin content, include those characters in the GuiSystem font options.

GUI serialization restores scroll offsets, contents, help text, and the outline
button variant. Do not send the new tags to older engine readers. The runnable
integration is [LED Sudoku](../../../Games/games/led-sudoku/README.md), shared by
its browser and Native app.

For touch lists that should coast after a quick swipe, set `inertia: true` on
`GuiScrollView`. Start with `inertiaStrength: 1`; increase it to coast farther or
reduce it for a shorter stop. A new contact stops momentum before activating a
row. The default is no inertia. Enable the same option on `help.body` for long
rule explanations.

## Animate Tree, Modal and wheel scrolling

Development workspace additions use the existing GUI frame clock:

```ts
const tree = root.add(new GuiTree({nodes, animationMs: 220}));
const modal = root.add(new GuiModal({title: 'Confirm', animationMs: 180}));
const list = root.add(new GuiScrollView({height: 240, contentHeight: 1200,
  inertia: true, inertiaStrength: 1, wheelAnimationMs: 180}));
```

Import these classes from `@haiyue/engine/gui`. `animationMs: 0` keeps immediate Tree expansion and Modal visibility, which remains the default. Tree clips expanding/collapsing branches and moves the following rows; disappearing children cannot receive clicks. Reversing a transition continues from its current position. `setNodes()` settles an active Tree transition before replacing the data.

Modal fades its panel, backdrop, text, images and controls together. `show()`/`hide()`/`setVisible()` request the transition. `open` is the logical requested state; `visible` stays true during a closing fade so it can still be drawn. Close callbacks run once when closure is requested. Keyboard focus is restored by normal input reconciliation without waiting for the fade to end. The closing presentation blocks pointer clicks until the fade ends. Removing or destroying the modal discards its remaining presentation; leave it mounted to see the complete fade.

`inertia` and `inertiaStrength` control drag-release momentum. A mechanical mouse wheel previously used immediate offsets; opt into `wheelAnimationMs` for a decelerating wheel burst. Further ticks accumulate their distance, reversal cancels the old direction, and a new contact or `stopInertia()` cancels the coast. Keep `wheelAnimationMs: 0` for native touchpad/OS momentum. The runtime playground exposes this duration and enables it with its inertia checkbox.

The existing `GuiSystem.animating` signal wakes demand-rendered views. Tree/Modal transitions settle when hidden or suspended and respect reduced motion; wheel smoothing becomes immediate when `motionScale` is zero. Do not add a second animation timer. Serialization stores durations and logical state, not transient progress, momentum or hover. See [API and review](../api/gui-library.md#core-control-motion-and-select-items).

To animate switches, pass `thumbTransitionMs: 200` and
`colorTransitionMs: 200` to `GuiSwitch`. Omit either value for its original
instant behavior. Both settings work independently, and rapid reversals remain
continuous. See [motion options](../api/gui-controls.md#optional-motion).
The regular `world.update(time, delta)` drives these animations. A host which
renders on demand should continue frames while `guiSystem.animating` is true
and stop animations on suspension with `guiSystem.stopAnimations()`.


## Edit a component color

Add a color picker and apply its canonical HEX value to a supported GUI style:

```ts
import { GuiButton, GuiColorPicker } from '@haiyue/engine/gui';

const button = root.add(new GuiButton({ x: 24, y: 24, text: 'Preview' }));
root.add(new GuiColorPicker({
  x: 24, y: 80, width: 260, height: 144, value: '#2563eb',
  onChange: color => button.setStyle({ backgroundColor: color }),
}));
```

Try the [GUI Runtime playground](../../examples/gui-runtime/index.html): choose
`GuiColorPicker`, edit HEX or RGB, or scroll another component's properties to
its color editors. Editing a style color enables `customColors`; switch it off
to restore theme/variant colors. Reset restores both values and theme behavior.
Image tint uses the same picker. Only style fields consumed by each component's
renderer are offered (for example slider/progress background is the track color).
See the [color-picker API](../api/gui-controls.md#rgb-color-picker) for events and
serialization.
## Horizontal game shelves

For composed display/feedback and menus/dialogs, see the development [GUI component library](./gui-library.md). It retains the same renderer, style overrides, input domain and activity clock.

`GuiScrollView` accepts `axis: 'horizontal'`, `contentWidth` and `scrollX`. The default
remains vertical. `scrollTo`, `scrollBy` and fling inertia use the chosen axis;
`scrollOffset` / `maxScrollOffset` report that axis, while `scrollX` and `scrollY`
report their actual direction. Horizontal views accept trackpad X and ordinary
mouse-wheel Y, clip drawing and hits, and cancel card clicks when dragged.

```ts
const shelf = root.add(new GuiScrollView({
  axis: 'horizontal', width: 600, height: 150, contentWidth: 1200, inertia: true,
}));
for (let index = 0; index < 8; index++) {
  shelf.add(new GuiButton({ x: index * 150, width: 140, height: 120, text: String(index + 1) }));
}
```
