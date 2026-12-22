/**
 * Match SpineApp's atlas PMA detection: any explicit page-level pma:true
 * enables PMA rendering for the atlas as a whole.
 */
export function atlasUsesPremultipliedAlpha(text) {
  return /^\s*pma\s*:\s*true\s*$/im.test(String(text ?? ''));
}
