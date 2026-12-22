/**
 * Read Spine atlas page PMA metadata.
 * Only an explicit `pma: true` enables premultiplied-alpha rendering.
 */
export function atlasUsesPremultipliedAlpha(text) {
  const match = String(text ?? '').match(/^\s*pma\s*:\s*(true|false)\s*$/im);
  return match ? match[1].toLowerCase() === 'true' : false;
}
