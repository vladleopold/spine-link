/**
 * Extract atlas effect regions for one texture page using the same page and
 * region parsing rules as SpineApp's PMA texture preparation.
 */

function basename(value) {
  return String(value || '').replace(/\\/g, '/').split('/').pop() || '';
}

export function extractAtlasRegions(atlasText = '', pageName = '') {
  const regions = [];
  const lines = String(atlasText).split(/\r?\n/);
  let activePage = '';
  let activeRegion = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      activeRegion = '';
      continue;
    }

    if (/^[^\s].*\.(png|jpe?g|webp)$/i.test(rawLine)) {
      activePage = basename(line);
      activeRegion = '';
      continue;
    }

    if (!rawLine.startsWith(' ') && !rawLine.startsWith('\t') && activePage === basename(pageName)) {
      activeRegion = line;
      continue;
    }

    if (activeRegion && activePage === basename(pageName)) {
      const match = line.match(/^bounds:\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      if (match) {
        regions.push({
          name: activeRegion,
          x: Number(match[1]),
          y: Number(match[2]),
          width: Number(match[3]),
          height: Number(match[4]),
        });
      }
    }
  }

  return regions;
}

export function extractAtlasEffectRegions(atlasText, pageName) {
  return extractAtlasRegions(atlasText, pageName)
    .filter((region) => /(^|_)(sw|glow)|(_g$)/i.test(region.name));
}
