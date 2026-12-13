export function sharedDownloadOptions(files, formats, qualities) {
  const animations = Object.values(files && typeof files === 'object' ? files : {});
  if (!animations.length) return {};
  const result = {};
  for (const format of formats) {
    const shared = qualities.filter((quality) => animations.every((animation) =>
      Boolean(animation && animation[`${format.id}-${quality.id}`])
    ));
    if (shared.length) result[format.id] = shared.map((quality) => quality.id);
  }
  return result;
}
