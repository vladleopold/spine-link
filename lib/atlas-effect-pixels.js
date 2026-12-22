/**
 * Apply SpineApp's PMA effect-region alpha cleanup to a raw RGBA pixel buffer.
 * Mutates the supplied Uint8ClampedArray and returns the number of changed pixels.
 */
export function transparentizeAtlasEffectPixels(data, width, height, regions) {
  if (!data || data.length !== width * height * 4) {
    throw new RangeError('RGBA pixel buffer dimensions do not match its length');
  }

  let changedPixels = 0;
  for (const region of Array.isArray(regions) ? regions : []) {
    const startX = Math.max(0, Number(region.x) || 0);
    const startY = Math.max(0, Number(region.y) || 0);
    const endX = Math.min(width, (Number(region.x) || 0) + (Number(region.width) || 0));
    const endY = Math.min(height, (Number(region.y) || 0) + (Number(region.height) || 0));

    for (let y = startY; y < endY; y += 1) {
      for (let x = startX; x < endX; x += 1) {
        const pixel = (y * width + x) * 4;
        const brightness = Math.max(data[pixel], data[pixel + 1], data[pixel + 2]);
        if (brightness > 48) continue;
        data[pixel] = 0;
        data[pixel + 1] = 0;
        data[pixel + 2] = 0;
        data[pixel + 3] = 0;
        changedPixels += 1;
      }
    }
  }

  return changedPixels;
}
