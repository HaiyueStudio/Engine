export {
  ANIMATION_PROCEDURAL_RASTER_EXTENSION_ID,
  ANIMATION_FILE_EXTENSION,
  ANIMATION_FORMAT,
  ANIMATION_MIME_TYPE,
  ANIMATION_VERSION,
  ANIMATION_VECTOR_SHAPE_EXTENSION_ID,
} from './types.js';
export type {
  AnimationProceduralRasterComponent,
  AnimationBinaryResource,
  AnimationAudioComponent,
  AnimationAudioResource,
  AnimationCanvas,
  AnimationComponent,
  AnimationCoordinateSystem,
  AnimationComposite,
  AnimationCompositeKind,
  AnimationCompositeLayer,
  AnimationCompositeMode,
  AnimationCompositeOperation,
  AnimationCompositeStack,
  AnimationDocument,
  AnimationEndBehavior,
  AnimationExtensionComponent,
  AnimationImageResource,
  AnimationInterpolation,
  AnimationLayerEffect,
  AnimationTintEffect,
  AnimationFillEffect,
  AnimationOpacityEffect,
  AnimationColorMatrixEffect,
  AnimationBlurEffect,
  AnimationDropShadowEffect,
  AnimationFillRule,
  AnimationNode,
  AnimationParseLimits,
  AnimationParseOptions,
  AnimationPath2DComponent,
  AnimationPathCommand,
  AnimationParticle2DComponent,
  AnimationResource,
  AnimationShape2DComponent,
  AnimationSource,
  AnimationSprite2DComponent,
  AnimationText2DComponent,
  AnimationTextAnimator,
  AnimationTextDocumentKeyframe,
  AnimationTextRangeSelector,
  AnimationTextStyleRun,
  AnimationTextSelectorShape,
  AnimationTextSelectorUnits,
  AnimationTrack,
  AnimationTrackProperty,
  AnimationTransform2D,
  AnimationVectorFeather,
  AnimationVectorGradientPaint,
  AnimationVectorShapeComponent,
  AnimationVectorSolidPaint,
  AnimationVectorStrokePaint,
  AnimationVectorValueTrack,
  ParsedAnimation,
  ParsedAnimationTrack,
} from './types.js';
export { AnimationFormatError } from './errors.js';
export type { AnimationFormatErrorCode } from './errors.js';
export {
  HYA_SAFE_EXPRESSION_VERSION,
  evaluateSafeExpression,
  safeExpressionDataResources,
} from './expression.js';
export type {
  AnimationSafeExpressionContext,
  AnimationSafeExpressionInstruction,
  AnimationSafeExpressionProgram,
} from './expression.js';
export { AnimationExtensionRegistry, extensionIdFromComponentType, validateExtensionId } from './extensions.js';
export type { AnimationExtensionHandler, AnimationExtensionValidationContext } from './extensions.js';
export { parseAnimation } from './parser.js';
export { HYA_PARTICLE_DYNAMICS_EXTENSION_ID, parseParticleDynamics } from './particle-dynamics.js';
export type { AnimationParticleDynamics } from './particle-dynamics.js';
export { HYA_IMAGE_EFFECTS_EXTENSION_ID, parseHyaImageEffects } from './image-effects.js';
export type { HyaImageEffect, HyaImageEffects } from './image-effects.js';
export { decodeAnimationBinary, encodeAnimationBinary, isAnimationBinary } from './binary.js';
export {
  HYA_STATE_MACHINE_CHANNEL_REGISTRY,
  HYA_STATE_MACHINE_EXTENSION_ID,
  hyaStateMachineChannelCapability,
  parseHyaStateMachineExtension,
} from './state-machine.js';
export type {
  HyaAnimationClipRange,
  HyaStateMachineBindingMask,
  HyaStateMachineBlendMode,
  HyaStateMachineChannelCapability,
  HyaStateMachineChannelId,
  HyaStateMachineChannelKind,
  HyaStateMachineChannelSupport,
  HyaStateMachineCondition,
  HyaStateMachineDefinition,
  HyaStateMachineExtension,
  HyaStateMachineLayer,
  HyaStateMachineLoopMode,
  HyaStateMachineMotion,
  HyaStateMachineParameter,
  HyaStateMachineState,
  HyaStateMachineTransition,
} from './state-machine.js';

export type {HyaResourceIntegrity,HyaResourceSource,HyaResourceDescriptor} from './resources.js';
export {encodeHyaBase64,decodeHyaBase64,encodeHyaDataUri,decodeHyaDataUri,hyaResourceSha256,normalizeHyaResourceIntegrity,hyaResourceIntegritySri,normalizeHyaResourceSource,describeHyaResource} from './resources.js';

export {encodeHyaResourcePack,decodeHyaResourcePack,isHyaResourcePack} from './resource-pack.js';
export type {HyaResourcePackEntry,HyaResourcePack} from './resource-pack.js';
