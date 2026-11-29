# Core GUI motion and Select hover

Problem: Tree and Modal switch instantly, mechanical wheel events never enter the drag inertia path, and Select has no item hover presentation.

Method: additive optional fields in existing GUI options/classes: Tree/Modal `animationMs`, ScrollView `wheelAnimationMs` and `scrollByWheel`. Durations default to zero. The original GUI frame owner drives intrinsic transitions; application activity leases remain untouched. Tree caches subtree extents and paints only clipped visible rows. Modal opacity covers all batches/fonts, retains ordered draw ranges at zero alpha, separates requested `open` from closing presentation, restores focus through normal input reconciliation without waiting for the fade and prevents click-through. Select uses its original popup painter and the named `item` style part.

Compatibility: no new export or package entry, no root aggregate change, no budget adjustment. Old configurations keep immediate transitions and native wheel timing. Existing drag integration, selection, normal borders and caller styles remain. Save data adds optional durations and logical visibility; progress, hover and momentum are transient. Modal close callbacks run once at request time, with the outgoing presentation retained only while mounted.

Validation requires complete GUI behavior/type checks, native WebGPU intermediate pixels including text opacity and clipping, normalized wheel input/deceleration, stopped static work, serialization, and the standard repository/build/API gates. Final measurements and preserved failures belong in the task artifacts, not this review.
