/**
 * The Spine 3.7 -> 4.3 converter cannot encode application-set whole-skeleton
 * scale/flip state. Spine-Link's converted preview contract is identity scale:
 * negative scale is a flip, and any non-unit scale can affect offsets,
 * reflections or IK that read the runtime state.
 */
export function inspectSpine37RuntimeControlState(skeleton) {
  const scaleX = Number(skeleton?.scaleX);
  const scaleY = Number(skeleton?.scaleY);
  const finite = Number.isFinite(scaleX) && Number.isFinite(scaleY);
  const supported = finite && scaleX === 1 && scaleY === 1;

  return {
    supported,
    scaleX,
    scaleY,
    reason: supported
      ? ''
      : finite
        ? 'runtime-scale-or-flip-non-identity'
        : 'runtime-scale-unavailable',
  };
}

/**
 * The preview's original binary source is represented by a derived JSON URL
 * after conversion, so skelUrl is intentionally absent from the player config.
 * Use the immutable conversion marker to distinguish it from native 3.7 JSON.
 */
export function isConvertedSpine37BinaryPreview(set) {
  return /^3\\.7(?:\\.|$)/.test(String(set?.skeletonVersion || '')) &&
    String(set?.runtimeVersionOverride || '') === '4.3' &&
    /spine37-binary-convert-v2/.test(String(set?.jsonUrl || ''));
}
