export const cacheProfiles = {
  immutable: 'public, max-age=31536000, immutable',
  immutableCdn: 'public, s-maxage=31536000, immutable',
  dynamicHtmlBrowser: 'public, max-age=15, stale-while-revalidate=30',
  dynamicHtmlCdn: 'public, s-maxage=30, stale-while-revalidate=60',
  listBrowser: 'public, max-age=30, stale-while-revalidate=60',
  listCdn: 'public, s-maxage=45, stale-while-revalidate=90',
  sitemapBrowser: 'public, max-age=0',
  sitemapCdn: 'public, s-maxage=3600, stale-while-revalidate=86400',
  mediaBrowser: 'public, max-age=3600, stale-while-revalidate=86400',
  mediaCdn: 'public, s-maxage=604800, stale-while-revalidate=2592000',
  // Preview videos are overwritten in-place by the asset pipeline. Revalidate
  // at the edge quickly so a successful Git push becomes visible without a
  // manual purge or a new URL.
  videoBrowser: 'public, max-age=0, must-revalidate',
  videoCdn: 'public, s-maxage=30, stale-while-revalidate=30',
  assetBrowser: 'public, max-age=300, stale-while-revalidate=3600',
  assetCdn: 'public, s-maxage=3600, stale-while-revalidate=86400',
  noStore: 'no-store',
};

export function setCacheHeaders(response, browserCacheControl, cdnCacheControl = browserCacheControl) {
  response.setHeader('Cache-Control', browserCacheControl);
  if (cdnCacheControl && cdnCacheControl !== cacheProfiles.noStore) {
    response.setHeader('CDN-Cache-Control', cdnCacheControl);
    response.setHeader('Vercel-CDN-Cache-Control', cdnCacheControl);
  }
}

export function setNoStoreHeaders(response) {
  response.setHeader('Cache-Control', cacheProfiles.noStore);
  response.setHeader('CDN-Cache-Control', cacheProfiles.noStore);
  response.setHeader('Vercel-CDN-Cache-Control', cacheProfiles.noStore);
}
