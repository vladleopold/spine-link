// Public share URLs have used both the internal sentinel and the shorter alias.
// Normalize them before they can be mistaken for a literal Spine track name.
export function isAutomaticAnimationRequest(value) {
  const normalized = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return normalized === '__SPINE_AUTO__' ||
    normalized === 'SPINE_AUTO' ||
    normalized === '**SPINE_AUTO**';
}

// Preserve explicit animation selections byte-for-byte. Automatic playback uses
// a valid indexed default, then exact Idle, then the first real runtime track.
// Never pass an automatic sentinel to Spine Player.
export function choosePreviewAnimation(names, preferred = '', automaticDefault = '') {
  const available = Array.isArray(names) ? names.filter((name) => typeof name === 'string' && name.length > 0) : [];
  const requested = typeof preferred === 'string' ? preferred : '';
  if (isAutomaticAnimationRequest(requested)) {
    const indexedDefault = typeof automaticDefault === 'string' ? automaticDefault : '';
    if (indexedDefault && available.includes(indexedDefault)) return indexedDefault;
    const idle = available.find((name) => name.toLowerCase() === 'idle');
    return idle || available[0] || '';
  }
  if (requested) return requested;
  const idle = available.find((name) => name.toLowerCase() === 'idle');
  if (idle) return idle;
  return available.length === 1 ? available[0] : '';
}
