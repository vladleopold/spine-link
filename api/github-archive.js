import { metricCountsForId, parseMetricsJson } from '../lib/spine-metrics.js';
import { cacheProfiles, setCacheHeaders, setNoStoreHeaders } from '../lib/cache-headers.js';
import { appendAssetVersion, assetVersionForEntry } from '../lib/asset-version.js';
import { cachedGithubText } from '../lib/github-content-cache.js';
import { libraryCollectionFromPreviewPath } from '../lib/github-metrics-collections.js';

const defaultOwner = 'vladleopold';
const defaultRepo = 'spine';
const defaultBranch = 'main';
const defaultBasePath = 'library';
// Second library folder that receives new uploads; read alongside the first.
const recoveredArchiveRef = 'f4e51c6c420d4ff1f4d2028c12492b04153cc862';
const archivePageSize = 12;
// Keep the first 40 compact card records in HTML; the rest arrive via prefetched API pages.
const archiveEmbeddedCardCount = 40;

function cleanRepoPath(value = '') {
  return String(value).trim().replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/');
}

function base64ToText(base64) {
  return Buffer.from(String(base64).replace(/\s/g, ''), 'base64').toString('utf8');
}

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function jsonScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function cleanPublicText(value = '', maxLength = 240) {
  return String(value).replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

// Low-quality posters are permitted only as the matching pair selected by
// archiveFeedEntry. Do not rewrite or suppress a real installed low rendition.
function isBlockedPosterUrl(value = '') {
  return false;
}

function safeImage(value = '') {
  const url = String(value).trim();
  if (isBlockedPosterUrl(url)) return '';
  return /^https:\/\/[^\s"'<>]+$/i.test(url) || /^data:image\/webp;base64,/i.test(url) ? url : '';
}

function safeVideo(value = '') {
  const url = String(value).trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : '';
}

function entryImageAsset(value = '', entry = {}, fallback = '') {
  return appendAssetVersion(safeImage(value), assetVersionForEntry(entry, fallback));
}

function entryVideoAsset(value = '', entry = {}, fallback = '') {
  return appendAssetVersion(safeVideo(value), assetVersionForEntry(entry, fallback));
}

function archivePreviewAnimationName(entry = {}) {
  const previewAnimation = typeof entry?.previewAnimation === 'string' ? entry.previewAnimation.trim() : '';
  const defaultAnimation = typeof entry?.defaultAnimation === 'string' ? entry.defaultAnimation.trim() : '';
  if (previewAnimation || defaultAnimation) return previewAnimation || defaultAnimation;
  const previews = entry?.allAnimationPreviews && typeof entry.allAnimationPreviews === 'object'
    ? Object.keys(entry.allAnimationPreviews).filter(name => name.trim())
    : [];
  const animations = Array.isArray(entry?.animations) ? entry.animations.map(item =>
    typeof item === 'string' ? item.trim() : String(item?.name || item?.animation || '').trim()
  ).filter(Boolean) : [];
  if (animations.length === 1) {
    // The indexed source declares exactly one possible track. If a per-track
    // preview map exists, it must agree with that name; contradictory metadata
    // remains fail-closed.
    return previews.length === 0 || previews.includes(animations[0]) ? animations[0] : '';
  }
  if (animations.length > 1) return '';
  return previews.length === 1 ? previews[0] : '';
}

function selectedAnimationVideo(entry = {}, inferredAnimation = '') {
  const previews = entry?.allAnimationPreviews && typeof entry.allAnimationPreviews === 'object'
    ? entry.allAnimationPreviews
    : null;
  const previewAnimation = typeof entry?.previewAnimation === 'string' ? entry.previewAnimation : '';
  const defaultAnimation = typeof entry?.defaultAnimation === 'string' ? entry.defaultAnimation : '';
  const name = previewAnimation.trim() ? previewAnimation : (defaultAnimation.trim() ? defaultAnimation : inferredAnimation);
  const selected = name.trim() && previews ? previews[name] : null;
  const isDefaultTrack = Boolean(name.trim() && defaultAnimation.trim() && name === defaultAnimation);
  const isPreviewTrack = Boolean(name.trim() && previewAnimation.trim() && name === previewAnimation);
  const isUniqueInferredTrack = Boolean(name.trim() && !defaultAnimation.trim() &&
    !previewAnimation.trim() && inferredAnimation === name);
  const useRootSource = isDefaultTrack || isPreviewTrack || isUniqueInferredTrack;
  const defaultSource = useRootSource ? {
    poster: entryImageAsset(entry?.webpPoster || '', entry, 'poster'),
    posterMedium: entryImageAsset(entry?.webpPosterMedium || '', entry, 'preview-medium'),
    posterLow: entryImageAsset(entry?.webpPosterLow || '', entry, 'preview-low'),
    full: entryVideoAsset(entry?.webmPreview || '', entry, 'webm'),
    medium: entryVideoAsset(entry?.webmPreviewMedium || '', entry, 'preview-medium'),
    low: entryVideoAsset(entry?.webmPreviewLow || '', entry, 'preview-low'),
  } : null;
  const animationSource = {
    poster: entryImageAsset(selected?.webpPoster || '', entry, 'poster'),
    posterMedium: entryImageAsset(selected?.webpPosterMedium || '', entry, 'preview-medium'),
    posterLow: entryImageAsset(selected?.webpPosterLow || '', entry, 'preview-low'),
    full: entryVideoAsset(selected?.webmPreview || '', entry, 'webm'),
    medium: entryVideoAsset(selected?.webmPreviewMedium || '', entry, 'preview-medium'),
    low: entryVideoAsset(selected?.webmPreviewLow || '', entry, 'preview-low'),
  };
  return {
    name,
    poster: defaultSource?.poster || animationSource.poster,
    posterMedium: defaultSource?.posterMedium || animationSource.posterMedium,
    posterLow: defaultSource?.posterLow || animationSource.posterLow,
    full: defaultSource?.full || animationSource.full,
    medium: defaultSource?.medium || animationSource.medium,
    low: defaultSource?.low || animationSource.low,
  };
}

function entryVideoSrc(origin, entry = {}) {
  const selected = selectedAnimationVideo(entry);
  return selected.full || selected.medium || selected.low;
}

function entryVideoLowSrc(origin, entry = {}) {
  const selected = selectedAnimationVideo(entry);
  return selected.low || selected.medium || selected.full;
}
function safeAsset(value = '') {
  const url = String(value).trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : '';
}

function encodeRepoPath(path) {
  return cleanRepoPath(path)
    .split('/')
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join('/');
}

function sanitizeSha256(value = '') {
  const hash = String(value || '').trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(hash) ? hash : '';
}

function shortHash(value = '') {
  const hash = String(value || '').trim();
  return hash.length > 22 ? `${hash.slice(0, 12)}...${hash.slice(-8)}` : hash;
}

function textFromEntry(entry, field = 'all') {
  if (!entry || typeof entry !== 'object') return '';
  const files = Array.isArray(entry.files) ? entry.files.join(' ') : '';
  const animations = Array.isArray(entry.animations) ? entry.animations.join(' ') : '';
  const values = {
    all: [
      entry.id,
      entry.title,
      entry.ownerEmail,
      entry.ownerName,
      entry.note,
      entry.skeleton,
      entry.atlas,
      files,
      animations,
      entry.previewPath,
      entry.repositoryUrl,
    ],
    id: [entry.id],
    title: [entry.title],
    ownerEmail: [entry.ownerEmail],
    ownerName: [entry.ownerName],
    publicOwnerId: [entry.publicOwnerId],
    owner: [entry.publicOwnerId, entry.ownerAnonId, entry.ownerAnonFingerprint, entry.id],
    ownerAnonId: [entry.ownerAnonId],
    ownerAnonFingerprint: [entry.ownerAnonFingerprint],
    note: [entry.note],
    files: [files],
    animations: [animations],
    path: [entry.previewPath, entry.repositoryUrl],
  };
  return (values[field] || values.all).filter(Boolean).join(' ');
}

function exclusionRuleMatches(entry, rule) {
  if (!rule || rule.enabled === false) return false;
  const pattern = String(rule.pattern || '').trim();
  if (!pattern) return false;
  const haystack = textFromEntry(entry, String(rule.field || 'all'));
  if (!haystack) return false;
  if (rule.type === 'exact') {
    const wanted = pattern.toLowerCase();
    return haystack.toLowerCase().split(/\s+/).some((value) => value === wanted);
  }
  if (rule.type === 'regex') {
    try {
      const flags = String(rule.flags || 'i').replace(/[^dgimsuvy]/g, '') || 'i';
      return new RegExp(pattern, flags).test(haystack);
    } catch {
      return false;
    }
  }
  return haystack.toLowerCase().includes(pattern.toLowerCase());
}

// Правило вида { "allow": true } возвращает работу в ленту: так закрытого
// автора можно оставить одно конкретное исключение.
function allowRuleMatches(entry, allowRules) {
  return allowRules.some((rule) => exclusionRuleMatches(entry, rule));
}

// The admin page edits library/censorship.json directly. Its id lists are folded
// into the exclusion rules here so the existing filter picks them up.
async function withCensorshipLists(settings, exclusions, preloadedText = null) {
  try {
    const text = preloadedText === null ? await githubText(settings, 'library/censorship.json') : preloadedText;
    const parsed = text ? JSON.parse(text) : null;
    const blocked = Array.isArray(parsed?.blocked) ? parsed.blocked : [];
    const allowed = Array.isArray(parsed?.allowed) ? parsed.allowed : [];
    // `blocked` holds account ids, so the rule targets the owner fields; an id is
    // matched there too so a raw work id can be listed directly.
    const ownerRules = (ids) => ids.map((id) => ({ enabled: true, type: 'exact', field: 'owner', pattern: String(id) }));
    // An exception names a work, not an account: closed authors can keep one piece
    // visible while the rest of their catalogue stays hidden.
    const workRules = (ids) => ids.map((id) => ({ enabled: true, type: 'exact', field: 'id', pattern: String(id) }));
    return {
      rules: [...(exclusions?.rules || []), ...ownerRules(blocked)],
      allow: [...(exclusions?.allow || []), ...workRules(allowed)],
    };
  } catch (e) {
    return exclusions;
  }
}

function entryExcludedFromArchive(entry, exclusions) {
  const rules = Array.isArray(exclusions?.rules) ? exclusions.rules : [];
  if (!rules.some((rule) => exclusionRuleMatches(entry, rule))) return false;
  const allow = Array.isArray(exclusions?.allow) ? exclusions.allow : [];
  return !allowRuleMatches(entry, allow);
}

function sameWorkAssetPath(value = '', entry = {}) {
  const id = String(entry?.id || '').trim();
  const previewPath = cleanRepoPath(entry?.previewPath || (id ? `library/${id}` : ''));
  if (!id || !previewPath) return false;
  let pathname = '';
  try { pathname = decodeURIComponent(new URL(String(value || '')).pathname); }
  catch { return false; }
  return pathname.includes(`/${previewPath}/`) || pathname.includes(`/library/${id}/`);
}

function isGeneratedAnimationRenditionUrl(value = '', entry = {}, quality = '', extension = '') {
  const url = String(value || '').trim();
  if (!sameWorkAssetPath(url, entry) || !['medium', 'low'].includes(quality) ||
      !['webm', 'webp'].includes(extension)) return false;
  let pathname = '';
  try { pathname = decodeURIComponent(new URL(url).pathname); }
  catch { return false; }
  const parts = pathname.split('/');
  const filename = String(parts.pop() || '').toLowerCase();
  const animationDirectory = String(parts.pop() || '').toLowerCase();
  const animationParent = String(parts.pop() || '').toLowerCase();
  const match = /^animation-(\d+)$/.exec(animationDirectory);
  const id = String(entry?.id || '').trim().toLowerCase();
  const selectedName = archivePreviewAnimationName(entry);
  const animations = Array.isArray(entry?.animations) ? entry.animations.map(item =>
    typeof item === 'string' ? item.trim() : String(item?.name || item?.animation || '').trim()
  ).filter(Boolean) : [];
  const expectedIndex = animations.indexOf(selectedName);
  if (!match || animationParent !== 'animations' || !id || expectedIndex < 0 ||
      Number(match[1]) !== expectedIndex) return false;
  const expected = id + '-anim-animation-' + match[1] + '-preview-' + quality + '.' + extension;
  return filename === expected;
}

function isGeneratedRenditionUrl(value = '', entry = {}, quality = '', extension = '') {
  const url = String(value || '').trim();
  if (!sameWorkAssetPath(url, entry)) return false;
  let pathname = '';
  try { pathname = decodeURIComponent(new URL(url).pathname); }
  catch { return false; }
  const filename = pathname.split('/').pop()?.toLowerCase() || '';
  if (filename === 'preview-' + quality + '.' + extension &&
      ['medium', 'low'].includes(quality) && ['webm', 'webp'].includes(extension)) return true;
  return isGeneratedAnimationRenditionUrl(url, entry, quality, extension);
}

function isGeneratedWebpPosterUrl(value = '', entry = {}) {
  return isGeneratedRenditionUrl(value, entry, 'medium', 'webp') ||
    isGeneratedRenditionUrl(value, entry, 'low', 'webp');
}

function isGeneratedWebmUrl(value = '', entry = {}) {
  const url = String(value || '').trim();
  if (!sameWorkAssetPath(url, entry)) return false;
  let pathname = '';
  try { pathname = decodeURIComponent(new URL(url).pathname); }
  catch { return false; }
  if (/\/preview\.webm$/i.test(pathname)) return true;
  return isGeneratedRenditionUrl(value, entry, 'medium', 'webm') ||
    isGeneratedRenditionUrl(value, entry, 'low', 'webm');
}

function generatedThumbnailUrl(origin, entry) {
  const id = String(entry?.id || '').trim();
  const previewPath = cleanRepoPath(entry?.previewPath || (id ? `library/${id}` : ''));
  const poster = String(entry?.webpPosterLow || entry?.webpPosterMedium || entry?.webpPoster || entry?.thumbnailPoster || '');
  if (!origin || !id || !/^data:image\/webp;base64,/i.test(poster)) return '';
  if (!/^library(?:_\d+)?\/[a-z0-9][a-z0-9._-]{0,180}$/i.test(previewPath)) return '';
  return appendAssetVersion(`${origin}/assets/${encodeRepoPath(`${previewPath}/generated-preview.webp`)}`, assetVersionForEntry(entry, 'generated-preview'));
}

function isoDate(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : '';
}

function durationToIso8601(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  return `PT${Math.max(1, Math.round(seconds))}S`;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

function githubHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function githubApiFetch(url, token) {
  let response = await fetch(url, { headers: githubHeaders(token) });
  if (!response.ok && token && (response.status === 401 || response.status === 403)) {
    response = await fetch(url, { headers: githubHeaders('') });
  }
  return response;
}

// Постоянные сборки лежат в папках library_NN. Перечисляем их вместо того,
// чтобы держать список в коде: ротация создаёт новую папку, и сайт начинает
// видеть её сразу, без правки кода и деплоя.
// Works are spread across library_01, library_02, ... folders, each capped at the
// GitHub limit. They are listed at runtime so a folder added by a rotation shows up
// without a code change or a deploy.
const archiveCollectionCache = { key: '', expiresAt: 0, value: null };
async function libraryCollectionPaths(settings) {
  const cacheKey = [settings.owner,settings.repo,settings.branch,settings.basePath].join('/');
  if (archiveCollectionCache.key === cacheKey && archiveCollectionCache.expiresAt > Date.now()) {
    return archiveCollectionCache.value;
  }
  // Always include the established public collections. GitHub root listings can
  // succeed while being truncated by pagination, which would otherwise hide
  // library_01/library_02 and make existing user works disappear from the archive.
  const paths = [cleanRepoPath(settings.basePath || defaultBasePath), 'library_02', 'library_01'];
  try {
    const response = await githubApiFetch(
      `https://api.github.com/repos/${settings.owner}/${settings.repo}/contents/?ref=${encodeURIComponent(settings.branch)}&per_page=100`,
      settings.token,
    );
    if (!response.ok) return paths;
    const items = await response.json();
    if (!Array.isArray(items)) return paths;
    const folders = items
      .filter((item) => item && item.type === "dir" && /^library(_\d+)?$/.test(String(item.name || "")))
      .map((item) => item.name)
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    for (const name of folders) if (!paths.includes(name)) paths.push(name);
    archiveCollectionCache.key = cacheKey;
    archiveCollectionCache.value = paths;
    archiveCollectionCache.expiresAt = Date.now() + 60000;
  } catch (e) {
    // Listing failed: the configured folder alone still beats an empty site.
  }
  return paths;
}


async function githubText(settings, path, options = {}) {
  return cachedGithubText(settings, path, options);
}

async function githubBuffer(settings, path) {
  const encodedPath = encodeURIComponent(cleanRepoPath(path)).replace(/%2F/g, '/');
  const response = await fetch(`https://api.github.com/repos/${settings.owner}/${settings.repo}/contents/${encodedPath}?ref=${encodeURIComponent(settings.branch)}`, {
    headers: githubHeaders(settings.token),
  });
  if (!response.ok) return null;
  const data = await response.json();
  if (typeof data?.content === 'string' && data.content.trim()) {
    return Buffer.from(data.content.replace(/\s/g, ''), 'base64');
  }
  if (typeof data?.download_url === 'string' && data.download_url) {
    const rawResponse = await fetch(data.download_url, { headers: githubHeaders(settings.token) });
    if (!rawResponse.ok) return null;
    return Buffer.from(await rawResponse.arrayBuffer());
  }
  return null;
}

function compareArchiveEntries(a, b) {
  return String(b?.uploadedAt || '').localeCompare(String(a?.uploadedAt || ''));
}

function entryFileStamp(value) {
  const match = String(value || '').match(/(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{3})?Z?)/i);
  return String(match?.[1] || '').replace(/-(\d{2})-(\d{2})Z?$/i, 'T$1:$2:00Z');
}

function entryBaseTitle(entry) {
  const id = String(entry?.id || '').trim();
  const match = id.match(/^(.*?)(?:-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{3})?Z?)$/i);
  const base = match?.[1] ?? String(entry?.title || '').trim();
  return base.toLowerCase();
}

function archivePreviewStateTimestamp(entry = {}) {
  return Math.max(
    Date.parse(String(entry?.previewBlockedAt || '')) || 0,
    Date.parse(String(entry?.webmGeneratedAt || '')) || 0,
    Date.parse(String(entry?.posterGeneratedAt || '')) || 0,
    Date.parse(String(entry?.previewUpdatedAt || '')) || 0,
    Date.parse(String(entry?.updatedAt || '')) || 0,
  );
}

function hasArchivePreviewState(entry = {}) {
  return Boolean(
    String(entry?.webmStatus || '').trim() ||
    String(entry?.previewStatus || '').trim() ||
    entry?.previewBlockedAt ||
    entry?.webmGeneratedAt ||
    entry?.posterGeneratedAt
  );
}

function dedupeArchiveEntries(entries) {
  // A repeated skeleton filename is not a duplicate work: users may upload
  // multiple revisions or separate projects with the same export filename.
  // Only collapse repeated index records with the exact same immutable work ID.
  // The root library is a pinned recovery snapshot, while library_NN shards
  // contain newer preview status. Prefer explicit preview state and then the
  // latest preview event so a stale recovery copy cannot hide a blocked/ready
  // state written to the active shard.
  const byId = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const id = String(entry?.id || '').trim();
    if (!id) continue;
    if (!byId.has(id)) {
      byId.set(id, entry);
      continue;
    }
    const previous = byId.get(id);
    const previousHasState = hasArchivePreviewState(previous);
    const incomingHasState = hasArchivePreviewState(entry);
    const preferIncoming = incomingHasState !== previousHasState
      ? incomingHasState
      : archivePreviewStateTimestamp(entry) >= archivePreviewStateTimestamp(previous);
    const preferred = preferIncoming ? entry : previous;
    const fallback = preferIncoming ? previous : entry;
    byId.set(id, { ...fallback, ...preferred });
  }
  return Array.from(byId.values());
}

function previewUrl(entry) {
  const id = encodeURIComponent(String(entry?.id || ''));
  const previewAnimation = typeof entry?.previewAnimation === 'string' ? entry.previewAnimation : '';
  const defaultAnimation = typeof entry?.defaultAnimation === 'string' ? entry.defaultAnimation : '';
  const animation = previewAnimation.trim() ? previewAnimation : defaultAnimation;
  return animation.trim() ? `/p/${id}?animation=${encodeURIComponent(animation)}` : `/p/${id}`;
}

function archiveItemUrl(entry) {
  return `/world-spine-archive/${encodeURIComponent(String(entry?.id || ''))}`;
}

function videoWatchUrl(entry) {
  return `/video/${encodeURIComponent(String(entry?.id || ''))}`;
}

function entryHasFile(entry, fileName = '') {
  const name = String(fileName || '').trim().toLowerCase();
  return Array.isArray(entry?.files) && entry.files.some((file) => String(file || '').trim().toLowerCase() === name);
}

function sourceProofUrlForEntry(origin, entry) {
  const direct = safeAsset(entry?.sourceProofUrl || entry?.sourceProof?.proofUrl);
  if (direct) return direct;
  const path = cleanRepoPath(entry?.sourceProofPath || entry?.sourceProof?.proofPath || '');
  if (path) return `${origin}/assets/${encodeRepoPath(path)}`;
  if (entryHasFile(entry, 'source-proof.json') && entry?.previewPath) {
    return `${origin}/assets/${encodeRepoPath(`${entry.previewPath}/source-proof.json`)}`;
  }
  return '';
}

function blockchainAnchorUrlForEntry(origin, entry) {
  const direct = safeAsset(entry?.blockchainAnchor?.anchorUrl || entry?.blockchainAnchor?.github?.anchorUrl);
  if (direct) return direct;
  const path = cleanRepoPath(entry?.blockchainAnchor?.anchorPath || entry?.blockchainAnchor?.github?.anchorPath || '');
  if (path) return `${origin}/assets/${encodeRepoPath(path)}`;
  if (entryHasFile(entry, 'blockchain-anchor.json') && entry?.previewPath) {
    return `${origin}/assets/${encodeRepoPath(`${entry.previewPath}/blockchain-anchor.json`)}`;
  }
  return '';
}

function proofDocumentsForEntry(origin, entry, pageUrl) {
  const sourceProofUrl = sourceProofUrlForEntry(origin, entry);
  const blockchainAnchorUrl = blockchainAnchorUrlForEntry(origin, entry);
  const proofHash = sanitizeSha256(entry?.sourceProof?.proofHash || entry?.blockchainAnchor?.sourceProofHash);
  const anchorHash = sanitizeSha256(entry?.blockchainAnchor?.anchorHash);
  const documents = [];
  if (sourceProofUrl) {
    documents.push({
      '@type': 'DigitalDocument',
      '@id': `${pageUrl}#source-proof`,
      name: 'Spine-Link source origin proof',
      url: sourceProofUrl,
      encodingFormat: 'application/json',
      description:
        'Source-origin proof JSON linking uploaded Spine files to SHA-256 hashes, upload timestamps, and the GitHub repository path; new records omit account and browser/device identifiers.',
      ...(proofHash
        ? {
            identifier: {
              '@type': 'PropertyValue',
              propertyID: 'SHA-256',
              value: proofHash,
            },
          }
        : {}),
    });
  }
  if (blockchainAnchorUrl) {
    documents.push({
      '@type': 'DigitalDocument',
      '@id': `${pageUrl}#blockchain-anchor`,
      name: 'Spine-Link GitHub blockchain anchor',
      url: blockchainAnchorUrl,
      encodingFormat: 'application/json',
      description:
        'Blockchain anchor JSON linking the source proof hash, GitHub commit receipts, browser/account evidence, and optional EVM transaction data.',
      ...(anchorHash
        ? {
            identifier: {
              '@type': 'PropertyValue',
              propertyID: 'SHA-256',
              value: anchorHash,
            },
          }
        : {}),
    });
  }
  return documents;
}

function shuffleEntries(entries) {
  return entries
    .map((entry) => ({ entry, sort: Math.random() }))
    .sort((a, b) => a.sort - b.sort)
    .map(({ entry }) => entry);
}

function feedScore(entry, metrics) {
  const metric = metricCountsForId(metrics, String(entry?.id || ''));
  const uploadedAt = Date.parse(String(entry?.uploadedAt || '')) || 0;
  const recency = uploadedAt ? Math.max(0, 60 - Math.floor((Date.now() - uploadedAt) / 86400000)) : 0;
  return metric.likes * 12 + metric.views * 3 + recency;
}

function previewDurationSeconds(entry) {
  const value = Number(entry?.previewDuration);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function homepageFeedEntries(origin, entries, metrics) {
  const scoredEntries = entries
    .filter((entry) => entry?.hiddenFromPublicLibrary !== true && (entryVideoSrc(origin, entry) || '').length > 0)
    // Only verified-duration motion previews belong in the moving video feed.
    .filter((entry) => previewDurationSeconds(entry) >= 0.5 && Number(entry?.previewFrameCount || entry?.videoFrameCount || 0) !== 1 && (Number(entry?.previewFrameCount || entry?.videoFrameCount || 0) === 0 || Number(entry?.previewFrameCount || entry?.videoFrameCount || 0) > 5))
    .map((entry) => ({ entry, score: feedScore(entry, metrics) }))
    .sort((a, b) => b.score - a.score || compareArchiveEntries(a.entry, b.entry));
  const topPool = scoredEntries.slice(0, Math.min(96, Math.max(24, scoredEntries.length))).map(({ entry }) => entry);
  const randomEntries = shuffleEntries(topPool).slice(0, 100);
  return randomEntries.map((entry) => {
    const id = String(entry?.id || '');
    const metric = metricCountsForId(metrics, id);
    const isGifThumbnail = entry?.thumbnailType === 'gif' || /^data:image\/gif;base64,/i.test(String(entry?.thumbnail || ''));
    const thumbnail = isGifThumbnail ? '' : entryImageAsset(entry?.thumbnail || '', entry, 'thumbnail');
    const selectedPreview = selectedAnimationVideo(entry);
    const poster = selectedPreview.posterMedium || selectedPreview.poster;
    return {
      id,
      title: String(entry?.title || id || 'Spine preview'),
      ownerName: String(entry?.ownerName || 'Spine creator'),
      ownerUrl: entry?.publicOwnerId ? `${origin}/u/${encodeURIComponent(String(entry.publicOwnerId))}` : '',
      previewUrl: `${origin}${previewUrl(entry)}`,
      collectionBasePath: libraryCollectionFromPreviewPath(entry?.previewPath || ''),
      webmPreview: entryVideoLowSrc(origin, entry),
      previewAnimation: selectedPreview.name,
      thumbnailPoster: poster,
      thumbnail,
      thumbnailType: isGifThumbnail ? 'gif' : 'image',
      previewWidth: Number(entry?.previewWidth || 0) || undefined,
      previewHeight: Number(entry?.previewHeight || 0) || undefined,
      // The feed filters on this, so it has to reach the client-facing entry.
      previewDuration: Number(entry?.previewDuration || 0) || undefined,
      previewFrameCount: Number(entry?.previewFrameCount || entry?.videoFrameCount || 0) || undefined,
      mediaAspectRatio: Number(entry?.mediaAspectRatio || 0) || undefined,
      animations: Array.isArray(entry?.animations) && entry.animations.length > 0 ? entry.animations.length : null,
      uploadedAt: entry?.uploadedAt || '',
      pageMode: entry?.portfolioMode === true ? 'Portfolio' : 'Library',
      metrics: metric,
    };
  });
}

function mergeArchiveEntries(currentEntries, recoveredEntries) {
  const merged = new Map();
  for (const entry of [...(Array.isArray(currentEntries) ? currentEntries : []), ...(Array.isArray(recoveredEntries) ? recoveredEntries : [])]) {
    const id = String(entry?.id || '').trim();
    if (id && !merged.has(id)) merged.set(id, entry);
  }
  return Array.from(merged.values());
}

function lightweightAssetUrl(origin, entry, fileName, fallback = '') {
  const previewPath = cleanRepoPath(entry?.previewPath || '');
  if (previewPath) {
    return appendAssetVersion(`${origin}/assets/${encodeRepoPath(`${previewPath}/${fileName}`)}`, assetVersionForEntry(entry, fileName));
  }
  return fallback;
}

function sourceTextureFallbackUrl(origin, entry = {}) {
  // Only the explicit texture manifest is authoritative. Do not infer a
  // fallback from arbitrary files, which may be unrelated images or previews.
  const candidates = Array.isArray(entry?.textures) ? entry.textures : [];
  for (const candidate of candidates) {
    const path = cleanRepoPath(candidate);
    if (!path || path.split('/').some(part => part === '..') || !/\.(?:png|jpe?g|webp)$/i.test(path)) continue;
    const url = lightweightAssetUrl(origin, entry, path);
    if (url) return url;
  }
  return '';
}

function archiveFeedEntry(origin, entry, metrics, preferredQuality = 'medium') {
  const id = String(entry?.id || '').trim();
  const selectedAnimation = archivePreviewAnimationName(entry);
  const selectedPreview = selectedAnimation ? selectedAnimationVideo(entry, selectedAnimation) : null;
  const previewStatus = String(entry?.previewStatus || '').trim();
  const mediumCandidate = {
    quality: 'medium',
    video: selectedPreview?.medium || '',
    poster: selectedPreview?.posterMedium || '',
    videoName: 'preview-medium.webm',
    posterName: 'preview-medium.webp',
  };
  const lowCandidate = {
    quality: 'low',
    video: selectedPreview?.low || '',
    poster: selectedPreview?.posterLow || '',
    videoName: 'preview-low.webm',
    posterName: 'preview-low.webp',
  };
  // Initial archive cards prioritize the smaller low rendition so the first
  // real poster decodes quickly on mobile and cold CDN caches. Keep the
  // medium rendition as a strict paired fallback when low is unavailable.
  const isExactGeneratedPair = candidate => {
    try {
      return Boolean(candidate.video && candidate.poster &&
        isGeneratedWebmUrl(candidate.video, entry) &&
        isGeneratedWebpPosterUrl(candidate.poster, entry) &&
        isGeneratedRenditionUrl(candidate.video, entry, candidate.quality, 'webm') &&
        isGeneratedRenditionUrl(candidate.poster, entry, candidate.quality, 'webp') &&
        new URL(candidate.video).pathname.replace(/\.webm$/i, '').toLowerCase() ===
          new URL(candidate.poster).pathname.replace(/\.webp$/i, '').toLowerCase());
    } catch {
      return false;
    }
  };
  const hasStoredGeneratedPair = isExactGeneratedPair(mediumCandidate) || isExactGeneratedPair(lowCandidate);
  // A stale blocked/failed status must not hide an already-published, exact
  // same-work WebM/WebP pair. The explicit ready flag and strict pair checks
  // remain mandatory, so partial or guessed media never unlocks playback.
  const mediaReady = entry?.webmStatus === 'ready' && Boolean(selectedPreview?.name) &&
    (previewStatus === '' || previewStatus === 'ready' || hasStoredGeneratedPair);
  const candidates = mediaReady
    ? (preferredQuality === 'low' ? [lowCandidate, mediumCandidate] : [mediumCandidate, lowCandidate])
    : [];
  const selected = candidates.find(isExactGeneratedPair) || null;
  return {
    id,
    sourceWebmStatus: String(entry?.webmStatus || '').trim(),
    sourcePreviewStatus: String(entry?.previewStatus || '').trim(),
    title: cleanPublicText(entry?.title || id || 'Spine animation', 120),
    ownerName: cleanPublicText(entry?.ownerName || (entry?.portfolioMode === true ? 'Spine artist' : 'Spine creator'), 80),
    ownerUrl: entry?.publicOwnerId ? `/u/${encodeURIComponent(String(entry.publicOwnerId))}` : '',
    playerUrl: previewUrl(entry),
    archiveUrl: archiveItemUrl(entry),
    poster: selected?.poster || '',
    // Static source texture fallback; never used to unlock video playback.
    ...(!selected?.poster && sourceTextureFallbackUrl(origin, entry)
      ? { posterFallback: sourceTextureFallbackUrl(origin, entry) }
      : {}),
    video: selected?.video || '',
    videoFallback: candidates.find(candidate => candidate !== selected && isExactGeneratedPair(candidate))?.video || '',
    quality: selected?.quality || '',
    width: positiveInteger(entry?.previewWidth),
    height: positiveInteger(entry?.previewHeight),
    mode: entry?.portfolioMode === true ? 'Portfolio' : 'Library',
    animations: Array.isArray(entry?.animations) && entry.animations.length > 0 ? entry.animations.length : null,
    metrics: metricCountsForId(metrics, id),
  };
}

function lightweightCardHtml(item, index = 0, firstPosterIndex = -1) {
  const eagerPoster = index < 4 || index === firstPosterIndex;
  const title = escapeHtml(item.title);
  const poster = escapeHtml(item.poster);
  const video = escapeHtml(item.video);
  const ratio = item.width && item.height ? Math.min(1.8, Math.max(0.62, item.width / item.height)) : 1;
  const animationLabel = item.animations > 0 ? item.animations + ' animations' : 'Open player for animations';
  const posterOnError = `onerror="const c=this.closest('.feed-card');if(c){c.dataset.previewStatus=c.dataset.videoSrc?'ready-video-no-poster':'blocked-poster-load-failed';}this.remove();"`;
  // Never mix assets from different works: the preview poster and WebM must be
  // the matching pair selected by archiveFeedEntry.
  const staticTexture = escapeHtml(item.posterFallback);
  const media = item.poster && item.video
    ? `<img src="${poster}" ${posterOnError} alt="${title} Spine animation preview" width="${item.width || 480}" height="${item.height || 480}" loading="${eagerPoster ? 'eager' : 'lazy'}" decoding="async" fetchpriority="${eagerPoster ? 'high' : 'low'}" />`
    : item.posterFallback
      ? `<img class="feed-source-texture" src="${staticTexture}" alt="${title} uploaded source texture (static preview)" loading="${eagerPoster ? 'eager' : 'lazy'}" decoding="async" onerror="this.remove();" />`
      : `<div class="feed-media-placeholder">Preview pending</div>`;
  const videoAttrs = video && item.poster ? ` data-video-src="${video}"${item.videoFallback ? ` data-video-fallback-src="${escapeHtml(item.videoFallback)}"` : ''}` : '';
  const playerUrlAttr = item.playerUrl ? ` data-player-url="${escapeHtml(item.playerUrl)}"` : '';
  const previewStatus = item.poster && item.video ? 'poster-pending' : item.posterFallback ? 'source-texture-static' : 'blocked-no-webm-poster';
  const openLink = item.playerUrl
    ? `<a class="feed-card-link" href="${escapeHtml(item.playerUrl)}" aria-label="Open interactive Spine preview: ${title}"></a>`
    : '';
  return `<article class="feed-card"${playerUrlAttr}${videoAttrs} data-entry-id="${escapeHtml(item.id)}" data-preview-status="${previewStatus}" data-source-webm-status="${escapeHtml(item.sourceWebmStatus)}" data-source-preview-status="${escapeHtml(item.sourcePreviewStatus)}" style="--media-ratio:${ratio}">
    <div class="feed-media">${media}</div>
    <div class="feed-info">
      <div class="feed-title-row"><span class="feed-title">${title}</span><span class="feed-mode">${escapeHtml(item.mode)}</span></div>
      <div class="feed-meta"><span>${escapeHtml(item.ownerName)}</span><span>${escapeHtml(animationLabel)}</span><span>♡ ${item.metrics.likes}</span><span>◉ ${item.metrics.views}</span></div>
    </div>
    ${openLink}
  </article>`;
}

function imageSizeFromBuffer(buffer) {
  if (!buffer || buffer.length < 32) return null;
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    let offset = 12;
    while (offset + 8 <= buffer.length) {
      const chunkType = buffer.toString('ascii', offset, offset + 4);
      const chunkSize = buffer.readUInt32LE(offset + 4);
      const dataOffset = offset + 8;
      if (chunkType === 'VP8 ' && dataOffset + 10 <= buffer.length) {
        return { width: buffer.readUInt16LE(dataOffset + 6) & 0x3fff, height: buffer.readUInt16LE(dataOffset + 8) & 0x3fff };
      }
      if (chunkType === 'VP8L' && dataOffset + 5 <= buffer.length) {
        const bits = buffer.readUInt32LE(dataOffset + 1);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      if (chunkType === 'VP8X' && dataOffset + 10 <= buffer.length) {
        return {
          width: 1 + buffer.readUIntLE(dataOffset + 4, 3),
          height: 1 + buffer.readUIntLE(dataOffset + 7, 3),
        };
      }
      offset += 8 + chunkSize + (chunkSize % 2);
    }
  }
  if (buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG' && buffer.length >= 24) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buffer[offset + 1];
      const length = buffer.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xc3 && offset + 8 < buffer.length) {
        return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
      }
      offset += 2 + length;
    }
  }
  return null;
}

function repoPathFromAssetUrl(entry, value) {
  const url = String(value || '');
  const marker = '/assets/';
  const markerIndex = url.indexOf(marker);
  if (markerIndex >= 0) return decodeURIComponent(url.slice(markerIndex + marker.length).split(/[?#]/)[0]);
  const path = cleanRepoPath(entry?.thumbnailPosterPath || entry?.thumbnailPath || '');
  return path || '';
}

async function enrichArchiveEntryLayout(settings, origin, entry) {
  if (!entry || typeof entry !== 'object') return entry;
  const width = Number(entry.previewWidth || entry.thumbnailWidth || entry.mediaWidth);
  const height = Number(entry.previewHeight || entry.thumbnailHeight || entry.mediaHeight);
  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    return { ...entry, mediaAspectRatio: width / height };
  }

  const posterUrl = entryImageAsset(entry.webpPosterMedium || '', entry, 'preview-medium') || entryImageAsset(entry.webpPoster || '', entry, 'poster') || entryImageAsset(entry.thumbnailPoster || '', entry, 'poster') || generatedThumbnailUrl(origin, entry) || entryImageAsset(entry.thumbnail || '', entry, 'thumbnail') || fallbackPosterAssetUrl(origin, entry);
  const repoPath = repoPathFromAssetUrl(entry, posterUrl);
  if (!repoPath || repoPath.includes('/generated-preview.webp')) return entry;
  const buffer = await githubBuffer(settings, repoPath);
  const size = imageSizeFromBuffer(buffer);
  return size ? { ...entry, mediaAspectRatio: size.width / size.height, mediaWidth: size.width, mediaHeight: size.height } : entry;
}

async function enrichArchiveLayout(settings, origin, entries) {
  // Process in parallel with concurrency limit to avoid overwhelming GitHub API
  const concurrency = 8;
  const results = [];
  for (let i = 0; i < entries.length; i += concurrency) {
    const batch = entries.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map(entry => enrichArchiveEntryLayout(settings, origin, entry).catch(() => entry))
    );
    results.push(...batchResults);
  }
  return results;
}

function tileClassForRatio(ratio) {
  if (!Number.isFinite(ratio) || ratio <= 0) return 'tile--square';
  if (ratio >= 3.2) return 'tile--full';
  if (ratio >= 1.85) return 'tile--wide';
  if (ratio >= 1.35) return 'tile--horizontal';
  if (ratio >= 1.12) return 'tile--medium-wide';
  if (ratio <= 0.62) return 'tile--vertical';
  if (ratio <= 0.72) return 'tile--medium-narrow';
  return 'tile--square';
}

function tileClassForManualSize(size = '') {
  if (!size || size === 'auto') return '';
  return `tile--${size}`;
}

function fallbackTileClass(index = 0) {
  const fallbackSizes = [
    'tile--horizontal',
    'tile--square',
    'tile--medium-wide',
    'tile--vertical',
    'tile--large-rect',
    'tile--wide',
    'tile--medium-narrow',
    'tile--square',
  ];
  return fallbackSizes[Math.abs(index) % fallbackSizes.length];
}

function tileClassForEntry(entry, index = 0) {
  const manualClass = tileClassForManualSize(entry?.cardSize);
  const fallbackWidth = Number(entry?.previewWidth || entry?.thumbnailWidth || entry?.mediaWidth || 0);
  const fallbackHeight = Number(entry?.previewHeight || entry?.thumbnailHeight || entry?.mediaHeight || 0);
  const fallbackRatio = fallbackWidth > 0 && fallbackHeight > 0 ? fallbackWidth / fallbackHeight : 0;
  if (manualClass === 'tile--medium-narrow' && fallbackRatio >= 0.75 && fallbackRatio <= 1.15) return 'tile tile--square';
  if (manualClass) return `tile ${manualClass}`;
  const ratio = Number(entry?.mediaAspectRatio || 0) || fallbackRatio;
  return `tile ${ratio ? tileClassForRatio(ratio) : fallbackTileClass(index)}`;
}

// Canonical poster fallback used when every poster field is empty or the blocked 360px
// file. preview.webp is written by the exporter for every entry, so its
// canonical name is the reliable guess; thumbnailPath is only tried after it
// because many entries still point at an idle-preview.webp that no longer
// exists in the repository.
function fallbackPosterAssetUrl(origin, entry = {}) {
  const id = String(entry?.id || '').trim();
  if (!id || !origin) return '';
  // Keep fallback within the same work and correct library collection.
  const ownPath = cleanRepoPath(entry?.previewPath || `library/${id}`);
  if (!/^library(?:_\d+)?\/[a-z0-9][a-z0-9._-]{0,180}$/i.test(ownPath)) return '';
  const direct = `${origin}/assets/${encodeRepoPath(`${ownPath}/preview.webp`)}`;
  return isBlockedPosterUrl(direct) ? '' : appendAssetVersion(direct, assetVersionForEntry(entry, 'thumbnail'));
}

function entryImageUrl(origin, entry) {
  const isGifThumbnail = entry?.thumbnailType === 'gif' || /^data:image\/gif;base64,/i.test(String(entry?.thumbnail || ''));
  return entryImageAsset(entry?.webpPosterMedium || '', entry, 'preview-medium') || entryImageAsset(entry?.webpPoster || '', entry, 'poster') || entryImageAsset(entry?.thumbnailPoster || '', entry, 'poster') || generatedThumbnailUrl(origin, entry) || (isGifThumbnail ? '' : entryImageAsset(entry?.thumbnail || '', entry, 'thumbnail')) || fallbackPosterAssetUrl(origin, entry);
}

function mediaHtml(entry, { origin = '', posterClass = '', eagerVideo = false, altText = '', fetchpriority = '' } = {}) {
  const video = entryVideoSrc(origin, entry);
  const poster = entryImageAsset(entry?.webpPosterMedium || '', entry, 'preview-medium') || entryImageAsset(entry?.webpPoster || '', entry, 'poster') || entryImageAsset(entry?.thumbnailPoster || '', entry, 'poster') || generatedThumbnailUrl(origin, entry);
  const isGifThumbnail = entry?.thumbnailType === 'gif' || /^data:image\/gif;base64,/i.test(String(entry?.thumbnail || ''));
  const thumbnail = isGifThumbnail ? poster : entryImageAsset(entry?.thumbnail || '', entry, 'thumbnail');
  const alt = altText || escapeHtml(entry?.title || entry?.id || 'Spine animation preview');
  const fp = fetchpriority ? ` fetchpriority="${escapeHtml(fetchpriority)}"` : '';
  const loading = fetchpriority === 'high' ? '' : ' loading="lazy"';
  if (video) {
    const videoSource = ` src="${escapeHtml(video)}"`;
    const preload = eagerVideo ? 'metadata' : 'metadata';
    const posterAttr = poster || thumbnail ? ` poster="${escapeHtml(poster || thumbnail)}"` : '';
    return `<video class="${posterClass}"${posterAttr}${videoSource} muted playsinline preload="${preload}" loop aria-label="${alt}"${fp} data-video-src="${escapeHtml(video)}"></video>`;
  }
  if (thumbnail) {
    const fallback = poster && poster !== thumbnail ? ` data-fallback-src="${escapeHtml(poster)}"` : '';
    return `<img class="${posterClass}" src="${escapeHtml(thumbnail)}" alt="${alt}"${loading} decoding="async"${fp} data-poster="${escapeHtml(poster || thumbnail)}"${fallback} onerror="if(!this.dataset.fallbackTried&&this.dataset.fallbackSrc){this.dataset.fallbackTried='1';this.src=this.dataset.fallbackSrc;}else{this.style.display='none';}" />`;
  }
  return `<div class="media-fallback" aria-label="${alt}">${Array.isArray(entry?.animations) && entry.animations.length > 0 ? entry.animations.length : 'Spine'}</div>`;
}

function baseStyles() {
  return `
      * { box-sizing: border-box; }
      * { scrollbar-width: thin; scrollbar-color: rgba(74,78,84,.72) transparent; }
      *::-webkit-scrollbar { width: 8px; height: 8px; }
      *::-webkit-scrollbar-track { background: transparent; }
      *::-webkit-scrollbar-thumb { border: 2px solid transparent; border-radius: 999px; background: rgba(74,78,84,.72); background-clip: content-box; }
      html, body { min-height: 100%; margin: 0; }
      body { color: #edf5ff; background: #050607; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      .page { width: 100%; margin: 0; padding: 20px 0 46px; overflow: hidden; }
      .top { display: grid; grid-template-columns: minmax(0, 280px) minmax(0, 1fr) auto; align-items: center; gap: 16px; margin-bottom: 8px; }
      .archive-title-block { min-width: 0; justify-self: center; text-align: center; }
      .brand { display: inline-flex; flex-wrap: nowrap; align-items: center; gap: 10px; max-width: 100%; color: #fff; text-decoration: none; font-size: clamp(26px, 4.2vw, 46px); font-weight: 950; letter-spacing: 0; line-height: .9; white-space: nowrap; }
      .brand span { display: none; }
      .archive-header-right { display: grid; justify-items: end; gap: 12px; }
      .archive-logo { display: inline-flex; align-items: center; gap: 6px; color: #f7fbff; font-family: "Trebuchet MS", Inter, ui-sans-serif, system-ui, sans-serif; font-size: clamp(30px, 4.3vw, 44px); font-weight: 500; line-height: .78; letter-spacing: .18em; text-decoration: none; text-transform: uppercase; text-shadow: 0 0 1px rgba(255,255,255,.86), 0 6px 18px rgba(0,0,0,.42); }
      .archive-logo-mark { display: inline-grid; gap: 4px; width: 16px; margin: 0 -3px 0 -5px; transform: translateY(1px); }
      .archive-logo-mark i { display: block; width: 16px; height: 7px; border-radius: 999px; background: #ff5a1f; box-shadow: 0 0 8px rgba(255,90,31,.22); }
      .archive-logo-mark i:nth-child(1) { transform: translateX(-1px); }
      .archive-logo-mark i:nth-child(2) { width: 14px; transform: translateX(2px); }
      .archive-logo-mark i:nth-child(3) { width: 12px; transform: translateX(4px); }
      .archive-logo-mark i:nth-child(4) { width: 10px; transform: translateX(6px); }
      .archive-logo-mark i:nth-child(5) { width: 8px; transform: translateX(8px); }
      .archive-logo:hover, .archive-logo:focus-visible { color: #fff; }
  .archive-logo:hover .archive-logo-link, .archive-logo:focus-visible .archive-logo-link { color: #fff; }
  .archive-logo-link { margin-left: 8px; color: #ff6a28; transition: color 160ms ease; font-size: .72em; font-weight: 800; letter-spacing: .22em; line-height: 1; transform: translate(-15px, .18em); }
      .item-header-title { display: grid; gap: 8px; min-width: 0; }
      .item-header-title span { display: block; max-width: 100%; overflow: hidden; color: #fff; font-size: clamp(20px, 3vw, 34px); font-weight: 950; line-height: 1; text-overflow: ellipsis; white-space: nowrap; }
      .back { display: inline-flex; align-items: center; justify-content: center; min-height: 48px; padding: 0 22px; border: 1px solid rgba(179,255,64,.62); border-radius: 8px; color: #eaffc2; background: rgba(179,255,64,.1); box-shadow: 0 12px 28px rgba(0,0,0,.24), inset 0 0 18px rgba(179,255,64,.08); font-size: 17px; font-weight: 950; text-decoration: none; white-space: nowrap; }
      .back:hover { border-color: rgba(140,199,255,.78); color: #fff; background: rgba(140,199,255,.12); }
      .muted { color: rgba(237,245,255,.62); }
      @media (max-width: 700px) {
        * { scrollbar-width: none; }
        *::-webkit-scrollbar { width: 0; height: 0; display: none; }
        .page { width: 100%; padding: 18px 0 46px; }
        .top { grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 10px; }
        .archive-title-block { grid-column: 1 / -1; grid-row: 2; justify-self: center; text-align: center; }
        .archive-header-right { justify-items: end; width: auto; }
        .archive-logo { font-size: clamp(28px, 8vw, 38px); }
        .brand { gap: 10px; font-size: clamp(24px, 7vw, 38px); white-space: nowrap; }
        .item-header-title span { max-width: 100%; white-space: normal; }
      }
  `;
}

function legacyArchiveHtml({ origin, entries, exclusions, metrics }) {
  const cards = entries
    .map((entry, index) => {
      const title = escapeHtml(entry?.title || entry?.id || 'Spine preview');
      const archiveUrl = archiveItemUrl(entry);
      const metricId = String(entry?.id || entry?.title || '');
      const metric = metricCountsForId(metrics, metricId);
      const likes = metric.likes;
      const views = metric.views;
      const cardSizeMode = entry?.cardSize && entry.cardSize !== 'auto' ? 'manual' : 'auto';
      const entryId = escapeHtml(String(entry?.id || ''));
      const fp = index < 6 ? 'high' : '';
      return `<div class="${tileClassForEntry(entry, index)}" data-entry-id="${entryId}" data-archive-url="${escapeHtml(archiveUrl)}" data-card-size-mode="${cardSizeMode}" aria-label="${escapeHtml(title)}">
        <div class="tile-media">${mediaHtml(entry, { origin, fetchpriority: fp })}</div>
        <span class="tile-select-check" aria-hidden="true">✓</span>
        <div class="tile-overlay">
          <strong class="tile-title">${title}</strong>
          <span class="tile-stats" data-metric-id="${entryId}" data-metric-base-path="${escapeHtml(libraryCollectionFromPreviewPath(entry?.previewPath || ''))}" data-metric-label="stats" aria-label="${likes} likes and ${views} views">
            <span class="tile-stat tile-like-button" data-metric-id="${entryId}" data-metric-base-path="${escapeHtml(libraryCollectionFromPreviewPath(entry?.previewPath || ''))}" data-metric-like data-metric-current-likes="${likes}" data-metric-current-views="${views}" role="button" tabindex="0" aria-pressed="false" title="Like"><span data-metric-like-icon aria-hidden="true">♡</span><strong data-metric-likes>${likes}</strong></span>
            <span class="tile-stat" data-metric-id="${entryId}" data-metric-base-path="${escapeHtml(libraryCollectionFromPreviewPath(entry?.previewPath || ''))}" data-metric-current-likes="${likes}" data-metric-current-views="${views}"><span aria-hidden="true">◉</span><strong data-metric-views>${views}</strong></span>
          </span>
        </div>
      </div>`;
    })
    .join('');

  const googleClientId = escapeHtml(process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '');
  const archiveRulesJson = JSON.stringify({
    updatedAt: exclusions?.updatedAt || '',
    updatedBy: exclusions?.updatedBy || '',
    rules: Array.isArray(exclusions?.rules) ? exclusions.rules : [],
  }).replace(/</g, '\\u003c');
  const archiveImage = entries.map((entry) => entryImageUrl(origin, entry)).find(Boolean) || `${origin}/spine-link-video-thumbnail.png`;
  const itemListElements = entries.slice(0, 24).map((entry, index) => {
    const id = String(entry?.id || '').trim();
    const itemUrl = `${origin}/world-spine-archive/${encodeURIComponent(id)}`;
    const title = cleanPublicText(entry?.title || id || 'Spine animation work', 120);
    const image = entryImageUrl(origin, entry);
    const video = entryVideoAsset(entry?.webmPreview || '', entry, 'webm');
    const work = {
      '@type': video ? 'VideoObject' : 'CreativeWork',
      '@id': `${itemUrl}${video ? '#video' : '#work'}`,
      name: title,
      url: itemUrl,
      description: cleanPublicText(entry?.note || `${title} public Spine animation work in World SPINE ARCHIVE.`, 260),
      ...(image ? { image, thumbnailUrl: video ? [image] : image } : {}),
      ...(video
        ? {
            contentUrl: video,
            embedUrl: `${origin}${previewUrl(entry)}`,
            uploadDate: isoDate(entry?.uploadedAt) || '2026-05-12T00:00:00.000Z',
            ...(durationToIso8601(entry?.previewDuration) ? { duration: durationToIso8601(entry.previewDuration) } : {}),
            ...(positiveInteger(entry?.previewWidth) ? { width: positiveInteger(entry.previewWidth) } : {}),
            ...(positiveInteger(entry?.previewHeight) ? { height: positiveInteger(entry.previewHeight) } : {}),
          }
        : {}),
    };
    return {
      '@type': 'ListItem',
      position: index + 1,
      url: itemUrl,
      name: title,
      item: work,
    };
  });
  const archiveStructuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        '@id': `${origin}/world-spine-archive#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Spine-Link', item: origin },
          { '@type': 'ListItem', position: 2, name: 'World SPINE ARCHIVE', item: `${origin}/world-spine-archive` },
        ],
      },
      {
        '@type': 'CollectionPage',
        '@id': `${origin}/world-spine-archive#collection`,
        name: 'World SPINE ARCHIVE',
        url: `${origin}/world-spine-archive`,
        description:
          'World SPINE ARCHIVE is a public archive of user Spine animation works. Anyone can add a Spine animation anonymously with Create preview, or sign in with Google to publish through a public portfolio profile with likes and views. Google account profiles can be public portfolios that are searchable and appear in the showcase/archive, or private libraries that are private by default and not listed through the site or Google.',
        image: archiveImage,
        keywords:
          'spine portfolio, portfolio spine, spine animation portfolio, spine animator portfolio, world spine archive, spine library',
        mainEntity: {
          '@id': `${origin}/world-spine-archive#works`,
        },
        potentialAction: [
          {
            '@type': 'CreateAction',
            name: 'Create preview',
            target: `${origin}/?upload=work`,
          },
          {
            '@type': 'RegisterAction',
            name: 'Sign in with Google',
            target: `${origin}/?login=google`,
          },
        ],
      },
      {
        '@type': 'ItemList',
        '@id': `${origin}/world-spine-archive#works`,
        name: 'Public user Spine animation works',
        url: `${origin}/world-spine-archive`,
        numberOfItems: entries.length,
        itemListElement: itemListElements,
      },
    ],
  };

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>World SPINE ARCHIVE - Public Spine Portfolio Library</title>
    <meta name="description" content="World SPINE ARCHIVE is a public archive of user Spine animation works. Anyone can add a Spine animation anonymously with Create preview, or sign in with Google to publish through a public portfolio profile with likes and views." />
    <meta name="keywords" content="spine portfolio, portfolio spine, spine animation portfolio, spine animator portfolio, world spine archive, spine library" />
    <meta name="robots" content="index,follow,max-image-preview:large,max-video-preview:-1,max-snippet:-1" />
    <meta name="googlebot" content="index,follow,max-image-preview:large,max-video-preview:-1,max-snippet:-1" />
    <meta name="application-name" content="Spine Portfolio" />
    <meta name="theme-color" content="#000000" />
    <link rel="canonical" href="${origin}/world-spine-archive" />
    <link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin />
    <link rel="preconnect" href="https://accounts.google.com" crossorigin />
    <link rel="dns-prefetch" href="https://api.github.com" />
    <link rel="stylesheet" href="/page-transitions.css" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="World SPINE ARCHIVE - Public Spine Portfolio Library" />
    <meta property="og:description" content="Public user Spine animation works, anonymous Create preview uploads, and Google-account portfolio profiles with likes, views, showcase, and archive publishing." />
    <meta property="og:url" content="${origin}/world-spine-archive" />
    <meta property="og:site_name" content="Spine Portfolio" />
    <meta property="og:image" content="${escapeHtml(archiveImage)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="World SPINE ARCHIVE - Public Spine Portfolio Library" />
    <meta name="twitter:description" content="Public user Spine animation works, anonymous Create preview uploads, and Google-account portfolio profiles." />
    <meta name="twitter:image" content="${escapeHtml(archiveImage)}" />
    <script type="application/ld+json">${jsonScript(archiveStructuredData)}</script>
    <script src="/page-transitions.js" defer></script>
    <script src="/spine-embers.js?v=2026-09-30" defer></script>
    <style>
      ${baseStyles()}
      .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(clamp(74px, 4.6vw, 96px), 1fr)); grid-auto-flow: dense; grid-auto-rows: clamp(62px, 3.7vw, 78px); gap: 10px; width: 100%; margin: 0; }
      .archive-copy { max-width: min(680px, 74vw); margin: 0 auto 8px; color: rgba(237,245,255,.38); font-size: 9px; font-weight: 500; line-height: 1.02; text-align: left; }
      .tile { position: relative; min-height: 0; overflow: hidden; border: 1px solid rgba(140,199,255,.18); border-radius: 8px; color: inherit; background: #090b0d; text-decoration: none; }
      body.is-archive-selecting .tile { cursor: pointer; }
      body.is-archive-selecting .tile:hover { border-color: rgba(255,214,96,.78); }
      .tile.is-selected { border-color: rgba(179,255,64,.92); box-shadow: 0 0 0 2px rgba(179,255,64,.42), 0 18px 60px rgba(179,255,64,.12); }
      .tile-select-check { position: absolute; right: 10px; bottom: 10px; z-index: 4; display: grid; place-items: center; width: 34px; height: 34px; border: 1px solid rgba(179,255,64,.72); border-radius: 999px; color: #071009; background: #b3ff40; font-size: 18px; font-weight: 950; opacity: 0; transform: scale(.82); transition: opacity 140ms ease, transform 140ms ease; pointer-events: none; }
      body.is-archive-selecting .tile-select-check { opacity: .42; }
      body.is-archive-selecting .tile.is-selected .tile-select-check { opacity: 1; transform: scale(1); }
      .tile--small-square { grid-column: span 2; grid-row: span 2; }
      .tile--square { grid-column: span 3; grid-row: span 3; }
      .tile--horizontal { grid-column: span 4; grid-row: span 2; }
      .tile--wide { grid-column: span 6; grid-row: span 2; }
      .tile--vertical { grid-column: span 2; grid-row: span 7; }
      .tile--medium-narrow { grid-column: span 2; grid-row: span 3; }
      .tile--medium-wide { grid-column: span 4; grid-row: span 3; }
      .tile--large-rect { grid-column: span 4; grid-row: span 4; }
      .tile--full { grid-column: 1 / -1; grid-row: span 3; }
      .tile:hover { border-color: rgba(179,255,64,.68); }
      .tile-media, .tile-media img, .tile-media video { position: absolute; inset: 0; width: 100%; height: 100%; }
      .tile-media img, .tile-media video { object-fit: contain; transform: none; background: #050607; }
      .tile::after { content: ""; position: absolute; inset: 0; z-index: 1; background: linear-gradient(180deg, rgba(0,0,0,.72), rgba(0,0,0,.12) 35%, rgba(0,0,0,.22)); pointer-events: none; }
      .tile-overlay { position: absolute; top: 10px; right: 10px; left: 10px; z-index: 2; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 10px; }
      .tile-title { min-width: 0; overflow: hidden; color: #fff; font-size: 14px; font-weight: 950; text-overflow: ellipsis; text-shadow: 0 2px 14px rgba(0,0,0,.86); white-space: nowrap; }
      .tile-stats { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
      .tile-stat { display: inline-flex; align-items: center; gap: 4px; min-height: 26px; padding: 0 8px; border: 1px solid rgba(255,255,255,.14); border-radius: 999px; color: rgba(237,245,255,.9); background: rgba(5,7,9,.58); box-shadow: 0 10px 24px rgba(0,0,0,.22); font-size: 12px; font-weight: 900; line-height: 1; backdrop-filter: blur(10px); }
      .tile-stat:first-child { color: #ffd6e7; border-color: rgba(255,185,214,.24); }
      .tile-stat strong { color: currentColor; font-size: 12px; line-height: 1; }
      .tile-like-button { cursor: pointer; user-select: none; }
      .tile-like-button.is-liked { border-color: rgba(255,118,171,.78); color: #ff76ab; background: rgba(255,118,171,.16); }
      .media-fallback { display: grid; place-items: center; width: 100%; height: 100%; color: #fff; font-size: 60px; font-weight: 950; background: radial-gradient(circle, rgba(140,199,255,.15), rgba(0,0,0,.92)); }
      .archive-select-control { display: grid; justify-items: end; gap: 8px; pointer-events: none; }
      .archive-select-actions { display: flex; justify-content: flex-end; gap: 8px; pointer-events: auto; }
      .archive-select-control button { min-width: 92px; min-height: 42px; padding: 0 16px; border: 1px solid rgba(179,255,64,.58); border-radius: 8px; color: #eaffc2; background: rgba(7,10,12,.84); font-weight: 950; cursor: pointer; backdrop-filter: blur(10px); pointer-events: auto; }
      .archive-select-control button.is-save { color: #071009; background: #b3ff40; }
      .archive-select-control button.is-delete { border-color: rgba(255,87,87,.72); color: #fff; background: rgba(148,22,22,.88); }
      .archive-select-control button:disabled { cursor: wait; opacity: .7; }
      .archive-select-status { max-width: min(420px, calc(100vw - 28px)); min-height: 18px; padding: 6px 9px; border-radius: 7px; color: rgba(237,245,255,.78); background: rgba(7,10,12,.78); font-size: 12px; line-height: 1.35; text-align: right; pointer-events: none; backdrop-filter: blur(10px); }
      @media (max-width: 1024px) {
        .archive-copy { max-width: min(680px, 74vw); margin-bottom: 8px; font-size: 9px; }
        .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: 92px; gap: 8px; }
        .tile, .tile--small-square, .tile--square, .tile--horizontal, .tile--wide, .tile--vertical, .tile--medium-narrow, .tile--medium-wide, .tile--large-rect, .tile--full { grid-column: 1 / -1; grid-row: span 3; }
        .tile-overlay { grid-template-columns: 1fr; align-items: start; gap: 8px; }
        .tile-stats { justify-self: start; }
      }
    </style>
    ${googleClientId ? '<script src="https://accounts.google.com/gsi/client" async defer></script>' : ''}
  </head>
  <body>
    <main class="page">
      <header class="top">
        <a class="archive-logo" href="/" aria-label="Spine-Link home">
          <span>s</span><span>p</span><span class="archive-logo-mark" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><span>n</span><span>e</span><span class="archive-logo-link">link</span>
        </a>
        <div class="archive-title-block">
          <h1 class="brand"><span>Public user Spine works</span>World ARCHIVE</h1>
        </div>
        <div class="archive-header-right">
          <a class="back" href="/">Create preview</a>
        </div>
      </header>
      <p class="archive-copy">
        Browse public <a href="/spine-animations.html" style="color:inherit">Spine animation</a> works from the worldwide archive.
        Anyone can <a href="/?upload=work" style="color:inherit">add a Spine animation</a> anonymously with
        <a href="/?upload=work" style="color:inherit">Create preview</a>, or <a href="/?login=google" style="color:inherit">sign in with Google</a>
        and publish through a <a href="/spine-portfolio.html" style="color:inherit">Spine portfolio</a> profile.
        <a href="/spine-portfolio.html" style="color:inherit">Portfolio profiles</a> are public,
        searchable, and show likes and views; <a href="/spine-library.html" style="color:inherit">library profiles</a> are private by default
        and are not listed through the site or Google unlike portfolios.
      </p>
      ${entries.length ? `<section class="grid">${cards}</section>` : '<p class="muted">No public previews yet.</p>'}
      <footer class="archive-footer">
        <div class="archive-select-control" aria-live="polite">
          <div class="archive-select-actions">
            <button type="button" id="archive-select-button">Select</button>
            <button type="button" class="is-delete" id="archive-delete-button" hidden>Delete</button>
          </div>
          <div class="archive-select-status" id="archive-select-status"></div>
        </div>
      </footer>
    </main>
    <script>window.SpineLinkMetricsConfig = {};</script>
    <script src="/spine-metrics.js" defer></script>
    <script src="/drop-handoff.js" defer></script>
    <script>
      const archiveRulesState = ${archiveRulesJson};
      const archiveGoogleClientId = "${googleClientId}";
      let archiveGoogleToken = "";
      let archiveSelectMode = false;
      let archivePendingAction = "";
      let archiveBusy = false;
      const archiveSelectedIds = new Set();
      const archiveSelectButton = document.getElementById("archive-select-button");
      const archiveDeleteButton = document.getElementById("archive-delete-button");
      const archiveStatus = document.getElementById("archive-select-status");
      function setArchiveStatus(message) {
        if (archiveStatus) archiveStatus.textContent = message || "";
      }
      function escapeRegex(value) {
        const specialCodes = new Set([92, 94, 36, 46, 124, 63, 42, 43, 40, 41, 91, 93, 123, 125]);
        return String(value || "").split("").map((character) => specialCodes.has(character.charCodeAt(0)) ? String.fromCharCode(92) + character : character).join("");
      }
      function selectedRuleForId(id) {
        return { enabled: true, type: "regex", field: "id", pattern: "^" + escapeRegex(id) + "$", flags: "i" };
      }
      function updateSelectUi() {
        document.body.classList.toggle("is-archive-selecting", archiveSelectMode);
        archiveSelectButton.textContent = archiveSelectMode ? "Save" : "Select";
        archiveSelectButton.classList.toggle("is-save", archiveSelectMode);
        archiveSelectButton.disabled = archiveBusy;
        if (archiveDeleteButton) {
          archiveDeleteButton.hidden = !archiveSelectMode;
          archiveDeleteButton.disabled = archiveBusy;
        }
        document.querySelectorAll(".tile").forEach((tile) => {
          const selected = archiveSelectedIds.has(tile.dataset.entryId || "");
          tile.classList.toggle("is-selected", selected);
          tile.setAttribute("aria-selected", String(selected));
        });
        if (archiveSelectMode) {
          setArchiveStatus(archiveSelectedIds.size ? archiveSelectedIds.size + " selected" : "Choose cards to hide from this archive page.");
        } else {
          setArchiveStatus("");
        }
      }
      function requestArchiveSignIn() {
        if (!archiveGoogleClientId || !window.google?.accounts?.oauth2) {
          setArchiveStatus("Google sign in is not configured.");
          return;
        }
        const client = window.google.accounts.oauth2.initTokenClient({
          client_id: archiveGoogleClientId,
          scope: "openid email profile",
          callback: (response) => {
            archiveGoogleToken = response.access_token || "";
            if (!archiveGoogleToken) {
              setArchiveStatus("Google sign in failed.");
              return;
            }
            const pendingAction = archivePendingAction;
            archivePendingAction = "";
            if (pendingAction === "delete") {
              deleteArchiveSelection();
            } else if (pendingAction === "save") {
              saveArchiveSelection();
            } else {
              setArchiveStatus("Signed in. Press Save.");
            }
          },
        });
        client.requestAccessToken({ prompt: archiveGoogleToken ? "" : "consent" });
      }
      async function saveArchiveSelection() {
        if (!archiveSelectedIds.size) {
          setArchiveStatus("Select at least one card.");
          return;
        }
        if (!archiveGoogleToken) {
          archivePendingAction = "save";
          setArchiveStatus("Sign in with Google to save.");
          requestArchiveSignIn();
          return;
        }
        archiveBusy = true;
        updateSelectUi();
        setArchiveStatus("Saving selection...");
        try {
          const currentRules = (Array.isArray(archiveRulesState.rules) ? archiveRulesState.rules : []).map((rule) => ({
            enabled: rule.enabled !== false,
            type: rule.type === "regex" ? "regex" : "contains",
            field: rule.field || "all",
            pattern: String(rule.pattern || "").trim(),
            flags: String(rule.flags || "i").trim() || "i",
          })).filter((rule) => rule.pattern);
          const existingKeys = new Set(currentRules.map((rule) => [rule.type, rule.field, rule.pattern, rule.flags].join("\\n")));
          const rules = currentRules.slice();
          Array.from(archiveSelectedIds).forEach((id) => {
            const rule = selectedRuleForId(id);
            const key = [rule.type, rule.field, rule.pattern, rule.flags].join("\\n");
            if (!existingKeys.has(key)) {
              existingKeys.add(key);
              rules.push(rule);
            }
          });
          const result = await fetch("/api/github-upload", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + archiveGoogleToken },
            body: JSON.stringify({ action: "update-archive-exclusions", rules, commitPrefix: "Hide selected World SPINE ARCHIVE cards" }),
          });
          const payload = await result.json().catch(() => ({}));
          if (!result.ok) throw new Error(payload.error || "Could not save rules.");
          setArchiveStatus("Saved. Refreshing...");
          window.location.reload();
        } catch (error) {
          setArchiveStatus(error instanceof Error ? error.message : "Could not save selection.");
        } finally {
          archiveBusy = false;
          updateSelectUi();
        }
      }
      async function deleteArchiveSelection() {
        if (!archiveSelectedIds.size) {
          setArchiveStatus("Select at least one card.");
          return;
        }
        if (!archiveGoogleToken) {
          archivePendingAction = "delete";
          setArchiveStatus("Sign in with Google to delete.");
          requestArchiveSignIn();
          return;
        }
        const selectedIds = Array.from(archiveSelectedIds);
        const confirmed = window.confirm("Delete " + selectedIds.length + " selected cards from the archive index?");
        if (!confirmed) {
          setArchiveStatus(selectedIds.length + " selected");
          return;
        }
        archiveBusy = true;
        updateSelectUi();
        setArchiveStatus("Deleting selected cards...");
        try {
          const result = await fetch("/api/github-upload", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + archiveGoogleToken },
            body: JSON.stringify({ action: "delete-archive-entries", entryIds: selectedIds, commitPrefix: "Delete selected World SPINE ARCHIVE cards" }),
          });
          const payload = await result.json().catch(() => ({}));
          if (!result.ok) throw new Error(payload.error || "Could not delete selected cards.");
          setArchiveStatus("Deleted " + (Array.isArray(payload.deleted) ? payload.deleted.length : selectedIds.length) + ". Refreshing...");
          window.location.reload();
        } catch (error) {
          setArchiveStatus(error instanceof Error ? error.message : "Could not delete selected cards.");
        } finally {
          archiveBusy = false;
          updateSelectUi();
        }
      }
      document.querySelectorAll(".tile").forEach((tile) => {
        tile.addEventListener("click", (event) => {
          if (!archiveSelectMode) return;
          event.preventDefault();
          const id = tile.dataset.entryId || "";
          if (!id) return;
          if (archiveSelectedIds.has(id)) archiveSelectedIds.delete(id);
          else archiveSelectedIds.add(id);
          updateSelectUi();
        });
      });
      archiveSelectButton?.addEventListener("click", () => {
        if (!archiveSelectMode) {
          archiveSelectMode = true;
          updateSelectUi();
          return;
        }
        saveArchiveSelection();
      });
      archiveDeleteButton?.addEventListener("click", () => {
        deleteArchiveSelection();
      });
      updateSelectUi();
      function tileClassForAspectRatio(ratio) {
        if (!Number.isFinite(ratio) || ratio <= 0) return "tile--square";
        if (ratio >= 3.2) return "tile--full";
        if (ratio >= 1.85) return "tile--wide";
        if (ratio >= 1.35) return "tile--horizontal";
        if (ratio >= 1.12) return "tile--medium-wide";
        if (ratio <= 0.62) return "tile--vertical";
        if (ratio <= 0.72) return "tile--medium-narrow";
        return "tile--square";
      }
      function mediaContentAspectRatio(video) {
        if (!video.videoWidth || !video.videoHeight || video.readyState < 2) return 0;
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return 0;
        try {
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          const data = image.data;
          const sample = Math.max(2, Math.min(16, Math.floor(Math.min(image.width, image.height) / 8)));
          let red = 0, green = 0, blue = 0, alpha = 0, count = 0;
          function add(x, y) {
            const index = (y * image.width + x) * 4;
            red += data[index]; green += data[index + 1]; blue += data[index + 2]; alpha += data[index + 3]; count += 1;
          }
          for (let y = 0; y < sample; y += 1) {
            for (let x = 0; x < sample; x += 1) {
              add(x, y); add(image.width - 1 - x, y); add(x, image.height - 1 - y); add(image.width - 1 - x, image.height - 1 - y);
            }
          }
          const bg = [red / count, green / count, blue / count, alpha / count];
          const bgLuma = bg[0] * 0.2126 + bg[1] * 0.7152 + bg[2] * 0.0722;
          let minX = image.width, minY = image.height, maxX = -1, maxY = -1;
          for (let y = 0; y < image.height; y += 1) {
            for (let x = 0; x < image.width; x += 1) {
              const index = (y * image.width + x) * 4;
              const r = data[index], g = data[index + 1], b = data[index + 2], a = data[index + 3];
              const rgbDistance = Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]);
              const alphaDistance = Math.abs(a - bg[3]);
              const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
              const chroma = Math.max(r, g, b) - Math.min(r, g, b);
              const isTransparentContent = bg[3] < 32 ? a > 18 : alphaDistance > 80;
              const isVisibleVideoContent = a > 12 && rgbDistance > 72 && (luma > bgLuma + 24 || chroma > 28 || rgbDistance > 120);
              if (isTransparentContent || isVisibleVideoContent) {
                minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
              }
            }
          }
          if (maxX < minX || maxY < minY) return 0;
          return (maxX - minX + 1) / (maxY - minY + 1);
        } catch {
          return 0;
        }
      }
      function selectedVideoAspectRatio(video) {
        return video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 0;
      }
      function applyArchiveVideoAspectClass(video) {
        const tile = video.closest(".tile");
        if (!tile || !video.videoWidth || !video.videoHeight) return;
        if (tile.dataset.cardSizeMode === "manual") return;
        tile.classList.remove(
          "tile--small-square",
          "tile--square",
          "tile--horizontal",
          "tile--wide",
          "tile--vertical",
          "tile--medium-narrow",
          "tile--medium-wide",
          "tile--large-rect",
          "tile--full"
        );
        tile.classList.add(tileClassForAspectRatio(selectedVideoAspectRatio(video)));
      }
      document.querySelectorAll(".tile video").forEach((video) => {
        video.addEventListener("loadedmetadata", () => applyArchiveVideoAspectClass(video));
      });
      function playArchiveVideo(video) {
        const source = video.dataset.videoSrc || video.getAttribute("src") || "";
        if (!source) return;
        if (!video.getAttribute("src")) video.setAttribute("src", source);
        video.muted = true;
        video.loop = false;
        video.playsInline = true;
        try { video.currentTime = 0; } catch {}
        video.play().catch(() => {});
      }
      function stopArchiveVideo(video) {
        video.pause();
        video.onended = null;
        try { video.currentTime = 0; } catch {}
      }
        function installLazyPosterLoading() {
          if (!("IntersectionObserver" in window)) return;
          const loadedPosters = new WeakSet();
          const posterObserver = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
              const video = entry.target;
              if (video.tagName !== "VIDEO") return;
              if (entry.isIntersecting && entry.intersectionRatio >= 0.1 && !loadedPosters.has(video)) {
                loadedPosters.add(video);
                const posterUrl = video.dataset.poster;
                if (posterUrl) {
                  video.setAttribute("poster", posterUrl);
                }
              }
            });
          }, { threshold: [0, 0.1] });
          document.querySelectorAll(".tile video[data-poster]").forEach((video) => {
            posterObserver.observe(video);
          });
        }
       function installArchiveViewportAutoplay() {
        const visibleTiles = new Set();
        const playingTiles = new Set();
        function ensureReady(video) {
          if (!video) return;
          if (!video.getAttribute("src")) {
            const src = video.dataset.videoSrc || video.getAttribute("data-video-src") || "";
            if (src) video.setAttribute("src", src);
          }
          video.muted = true;
          video.loop = true;
          video.playsInline = true;
        }
        function playArchiveVideo(video) {
          if (!video) return;
          ensureReady(video);
          const src = video.dataset.videoSrc || video.getAttribute("src") || "";
          if (!src) return;
          try { video.currentTime = 0; } catch {}
          video.play().catch(() => {});
        }
        function stopArchiveVideo(video) {
          if (!video) return;
          video.pause();
          video.onended = null;
          try { video.currentTime = 0; } catch {}
        }
        function getArchiveActiveLimit() {
          return window.matchMedia("(max-width: 1024px), (pointer: coarse)").matches ? 1 : 2;
        }
        function updateAutoplay() {
          const connectedVisible = Array.from(visibleTiles).filter((tile) => tile.isConnected);
          if (!connectedVisible.length) return;
          const limit = Math.min(getArchiveActiveLimit(), connectedVisible.length);
          const toPlay = [];
          const toPause = [];
          connectedVisible.forEach((tile) => {
            const video = tile.querySelector("video");
            if (!video) return;
            const hasSource = !!(video.dataset.videoSrc || video.getAttribute("src"));
            if (!hasSource) return;
            if (playingTiles.has(tile)) {
              toPlay.push(tile);
            } else if (playingTiles.size < limit) {
              toPlay.push(tile);
            } else {
              toPause.push(tile);
            }
          });
          toPause.forEach((tile) => {
            const video = tile.querySelector("video");
            stopArchiveVideo(video);
            playingTiles.delete(tile);
          });
          toPlay.slice(0, limit).forEach((tile) => {
            const video = tile.querySelector("video");
            playArchiveVideo(video);
            playingTiles.add(tile);
          });
        }
        document.querySelectorAll(".tile").forEach((tile) => {
          const video = tile.querySelector("video");
          if (!video) return;
          tile.addEventListener("pointerenter", () => {
            ensureReady(video);
            playArchiveVideo(video);
            playingTiles.add(tile);
            updateAutoplay();
          });
          tile.addEventListener("focusin", () => {
            ensureReady(video);
            playArchiveVideo(video);
            playingTiles.add(tile);
            updateAutoplay();
          });
          tile.addEventListener("pointerleave", () => {
            stopArchiveVideo(video);
            playingTiles.delete(tile);
            updateAutoplay();
          });
          tile.addEventListener("focusout", () => {
            stopArchiveVideo(video);
            playingTiles.delete(tile);
            updateAutoplay();
          });
        });
        if ("IntersectionObserver" in window) {
          const observer = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
              if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
                visibleTiles.add(entry.target);
              } else {
                visibleTiles.delete(entry.target);
                const video = entry.target.querySelector("video");
                stopArchiveVideo(video);
                playingTiles.delete(entry.target);
              }
            });
            updateAutoplay();
          }, { threshold: [0, 0.35, 0.7, 1] });
          document.querySelectorAll(".tile").forEach((tile) => observer.observe(tile));
        } else {
          document.querySelectorAll(".tile").forEach((tile) => visibleTiles.add(tile));
        }
        document.addEventListener("visibilitychange", () => {
          if (document.hidden) {
            visibleTiles.forEach((tile) => {
              const video = tile.querySelector("video");
              stopArchiveVideo(video);
              playingTiles.delete(tile);
            });
          } else {
            updateAutoplay();
          }
        });
        window.addEventListener("pagehide", () => {
          visibleTiles.forEach((tile) => {
            const video = tile.querySelector("video");
            stopArchiveVideo(video);
            playingTiles.delete(tile);
          });
        }, { once: true });
        updateAutoplay();
      }
      installLazyPosterLoading();
      installArchiveViewportAutoplay();
    </script>
  </body>
</html>`;
}

function archiveHtml({ origin, entries, metrics }) {
  const initialItems = entries.slice(0, archivePageSize).map((entry) => archiveFeedEntry(origin, entry, metrics, 'low'));
  const firstPosterIndex = initialItems.findIndex((item) => item.poster && item.video);
  const cards = initialItems.map((item, index) => lightweightCardHtml(item, index, firstPosterIndex)).join('');
  // Embed the compact metadata of all remaining cards. Scroll pagination
  // requires zero API round trips; assets are separately demand-loaded.
  const nextOffset = initialItems.length;
  const embeddedEnd = Math.min(entries.length, archiveEmbeddedCardCount);
  const preloadedBatch = {
    entries: entries.slice(nextOffset, embeddedEnd).map(entry => archiveFeedEntry(origin, entry, metrics)),
    hasMore: entries.length > embeddedEnd,
  };
  // If the first server-rendered page contains no eligible previews, preload
  // the first real poster from the already embedded next batch. This starts
  // its transfer from the document head instead of waiting for client pagination.
  const firstPoster = initialItems.find((item) => item.poster)?.poster ||
    preloadedBatch.entries.find((item) => item.poster)?.poster || '';
  const archiveImage = firstPoster || `${origin}/spine-link-video-thumbnail.png`;
  const firstPosterPreload = firstPoster
    ? `<link rel="preload" as="image" href="${escapeHtml(firstPoster)}" fetchpriority="high" />`
    : '';
  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: 'World SPINE ARCHIVE',
    url: `${origin}/world-spine-archive`,
    description: 'A lightweight public gallery and portfolio archive for Spine animations.',
    image: archiveImage,
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: entries.length,
      itemListElement: initialItems.map((item, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: item.title,
        url: `${origin}${item.archiveUrl}`,
      })),
    },
  };
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    ${firstPosterPreload}
    <title>World SPINE ARCHIVE - Lightweight Spine animation gallery</title>
    <meta name="description" content="A fast public video gallery for Spine animations, creator portfolios, and private Spine libraries." />
    <meta name="theme-color" content="#080a0c" />
    <meta name="robots" content="index,follow,max-image-preview:large,max-video-preview:-1" />
    <link rel="canonical" href="${origin}/world-spine-archive" />
    <script type="application/ld+json">${jsonScript(structuredData)}</script>
    <style>
      *{box-sizing:border-box}html{color-scheme:dark;background:#07090c;scroll-behavior:smooth}body{margin:0;color:#f4f7fa;background:radial-gradient(ellipse at 50% -18%,rgba(50,67,82,.32),transparent 48%),#07090c;font:14px/1.45 Inter,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}a{color:inherit}.shell{width:min(100%,1480px);margin:auto;padding:clamp(14px,2.4vw,32px)}.top{position:sticky;top:0;z-index:4;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 0 16px;background:rgba(7,9,12,.9);backdrop-filter:blur(18px);border-bottom:1px solid rgba(255,255,255,.07)}.logo{font-size:20px;font-weight:950;letter-spacing:.14em;text-decoration:none}.logo b{color:#ff6a2a}.create{display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:0 17px;border:1px solid rgba(154,220,69,.7);border-radius:999px;color:#e4ffc0;background:rgba(154,220,69,.08);text-decoration:none;font-weight:850;transition:background .18s,border-color .18s,transform .18s}.create:hover{background:rgba(154,220,69,.16);border-color:#b7f45d;transform:translateY(-1px)}.intro{padding:clamp(28px,5vw,66px) 0 26px}.intro h1{max-width:900px;margin:0;font-size:clamp(38px,7vw,82px);line-height:.92;letter-spacing:-.065em}.intro p{max-width:760px;margin:18px 0 0;color:#a6b0bb;font-size:clamp(14px,1.4vw,17px);line-height:1.65}.legend{display:flex;gap:8px;flex-wrap:wrap;margin-top:20px}.legend span{padding:7px 11px;border:1px solid rgba(255,255,255,.1);border-radius:999px;color:#c4cdd6;background:rgba(255,255,255,.035);font-size:12px}.feed{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(12px,1.5vw,20px);align-items:start}.feed-card{position:relative;isolation:isolate;content-visibility:auto;contain-intrinsic-size:390px;overflow:hidden;border:1px solid rgba(255,255,255,.1);border-radius:16px;background:linear-gradient(155deg,#151b22,#0c1015 72%);box-shadow:0 12px 34px rgba(0,0,0,.22);transition:transform .2s ease,border-color .2s ease,box-shadow .2s ease}.feed-card:nth-child(-n+4){content-visibility:visible}
      .feed-card:hover{transform:translateY(-4px);border-color:rgba(140,199,255,.42);box-shadow:0 22px 52px rgba(0,0,0,.38)}.feed-card:focus-within{outline:2px solid #9adc45;outline-offset:3px}.feed-card-link{position:absolute;inset:0;z-index:3;border-radius:inherit}.feed-card-link:focus-visible{outline:3px solid #b7f45d;outline-offset:-4px}.feed-media{position:relative;display:grid;width:100%;aspect-ratio:var(--media-ratio);min-height:190px;overflow:hidden;color:#fff;background:radial-gradient(ellipse at center,rgba(42,53,64,.5),#05070a 72%)}.feed-media:after{position:absolute;inset:0;content:"";pointer-events:none;background:linear-gradient(180deg,transparent 65%,rgba(0,0,0,.16))}.feed-media img,.feed-media video{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:transparent}.feed-media .feed-source-texture{opacity:.88}.feed-media-placeholder{position:absolute;inset:0;display:grid;place-items:center;color:#8e9aa6;font-size:12px;font-weight:750;letter-spacing:.04em;text-transform:uppercase;background:radial-gradient(ellipse at center,rgba(42,53,64,.42),#05070a 72%)}.feed-media video{z-index:1;opacity:0;pointer-events:none;transition:opacity .2s}.feed-media video.is-playing{opacity:1}.feed-info{position:relative;z-index:1;display:grid;gap:10px;padding:14px 15px 16px}.feed-title-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}.feed-title{overflow:hidden;color:#f5f8fb;font-size:15px;font-weight:850;letter-spacing:-.015em;text-overflow:ellipsis;white-space:nowrap}.feed-mode{flex:none;padding:4px 8px;border:1px solid rgba(154,220,69,.22);border-radius:999px;color:#b7ec70;background:rgba(154,220,69,.07);font-size:10px;font-weight:800;letter-spacing:.04em;text-transform:uppercase}.feed-meta{display:flex;gap:9px;overflow:hidden;color:#8e9aa6;font-size:11px;white-space:nowrap}.feed-meta span{flex:none}.sentinel{min-height:90px;display:grid;place-items:center;color:#7d8790}.footer{padding:32px 0;color:#737e87;font-size:12px;text-align:center}@media(max-width:980px){.feed{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:620px){.shell{padding:8px 10px}.top{padding-top:max(8px,env(safe-area-inset-top))}.feed{grid-template-columns:1fr;gap:12px}.feed-card{contain-intrinsic-size:440px}.feed-media{min-height:230px}.intro{padding-top:30px}.feed-meta{gap:8px}.feed-info{padding:13px}.feed-title{font-size:14px}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}.feed-card,.create{transition:none}}
    </style>
  </head>
  <body>
    <main class="shell">
      <header class="top"><a class="logo" href="/">SPINE <b>LINK</b></a><a class="create" href="/?upload=work">Create preview</a></header>
      <section class="intro">
        <h1>World SPINE ARCHIVE</h1>
        <p>Public Spine animation works and creator portfolios. Portfolio works are discoverable here; Library works keep their original owner and player links.</p>
        <div class="legend"><span>${entries.length} works</span><span>Spine animation</span><span>Portfolio</span><span>Library</span><span>Low-data previews</span></div>
      </section>
      <section class="feed" id="feed" aria-label="Spine animation video gallery">${cards}</section>
      <div class="sentinel" id="sentinel">${entries.length > initialItems.length ? 'Scroll for more' : 'End of archive'}</div>
      <footer class="footer">Video previews autoplay while in view. Open a title for the full interactive Spine player.</footer>
    </main>
    <script type="application/json" id="archive-next-page">${jsonScript(preloadedBatch)}</script>
    <script>
      (() => {
        const feed=document.getElementById('feed');
        const sentinel=document.getElementById('sentinel');
        function loadOptionalEnhancements(){
          if(window.__archiveOptionalEnhancements)return;
          window.__archiveOptionalEnhancements=true;
          let scriptsStarted=false;
          const startScripts=()=>{
            if(scriptsStarted)return;
            scriptsStarted=true;
            for(const src of ['/spine-embers.js?v=2026-09-30','/page-transitions.js']){
              const script=document.createElement('script');
              script.src=src;
              script.async=true;
              document.head.append(script);
            }
          };
          const style=document.createElement('link');
          style.rel='stylesheet';
          style.href='/page-transitions.css';
          style.onload=startScripts;
          style.onerror=startScripts;
          document.head.append(style);
          setTimeout(startScripts,1200);
        }
        function deferOptionalEnhancementsUntilPoster(){
          const firstPoster=feed.querySelector('.feed-card img');
          if(!firstPoster){loadOptionalEnhancements();return;}
          let scheduled=false;
          const schedule=()=>{
            if(scheduled)return;
            scheduled=true;
            if('requestIdleCallback' in window)requestIdleCallback(loadOptionalEnhancements,{timeout:1500});
            else setTimeout(loadOptionalEnhancements,250);
          };
          firstPoster.addEventListener('load',schedule,{once:true});
          firstPoster.addEventListener('error',schedule,{once:true});
          if(firstPoster.complete)schedule();
        }
        const pageSize=${archivePageSize};
        const totalEntries=${entries.length};
        const embeddedEnd=${nextOffset + preloadedBatch.entries.length};
        let offset=${initialItems.length}, finished=offset>=totalEntries, loading=false;
        let nextRequest=null,prefetched=null,embeddedEntries=[];
        const nextPageData=document.getElementById('archive-next-page');
        if(nextPageData){
          try{
            const data=JSON.parse(nextPageData.textContent);
            if(Array.isArray(data.entries))embeddedEntries=data.entries;
          }catch{}
          nextPageData.remove();
        }
        const visible=new Set(),active=new Set();
        const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)').matches;
        let queued=false;
        const queueUpdate=()=>{
          if(queued)return;
          queued=true;
          requestAnimationFrame(()=>{queued=false;updateAutoplay();});
        };
        function stopVideo(card){
          const video=card.querySelector('video');
          if(video){
            video.pause();
            video.removeAttribute('src');
            video.load();
            video.remove();
          }
          active.delete(card);
        }
        function isGeneratedPosterUrl(url){
          return /(?:^|\\/)(?:preview-(?:medium|low)|[^/]+-anim-animation-\\d+-preview-(?:medium|low))\\.webp(?:[?#]|$)/i.test(String(url||''));
        }
        function startVideo(card){
          if(active.has(card)||!card.dataset.videoSrc||reducedMotion)return;
          const poster=card.querySelector('img');
          const posterReady=Boolean(poster&&poster.complete&&poster.naturalWidth>0&&isGeneratedPosterUrl(poster.currentSrc||poster.src));
          const posterFailed=card.dataset.previewStatus==='ready-video-no-poster';
          if(!posterReady&&!posterFailed)return;
          const retryAt=Number(card.dataset.videoRetryAt||0);
          if(retryAt>Date.now())return;
          delete card.dataset.videoRetryAt;
          const host=card.querySelector('.feed-media');
          if(!host)return;
          const video=document.createElement('video');
          video.muted=true;video.loop=true;video.playsInline=true;
          video.preload='none';
          video.setAttribute('aria-hidden','true');
          video.addEventListener('playing',()=>video.classList.add('is-playing'));
          let fallbackTried=false;
          const failOrFallback=()=>{
            if(!fallbackTried&&card.dataset.videoFallbackSrc&&card.dataset.videoFallbackSrc!==card.dataset.videoSrc){
              fallbackTried=true;
              video.src=card.dataset.videoFallbackSrc;
              video.load();
              void video.play().catch(failOrFallback);
              return;
            }
            card.dataset.previewStatus='blocked-video-load-failed';
            card.dataset.videoRetryAt=String(Date.now()+30000);
            stopVideo(card);
            setTimeout(queueUpdate,30000);
          };
          video.addEventListener('error',failOrFallback);
          active.add(card);
          host.append(video);
          video.src=card.dataset.videoSrc;
          void video.play().catch(failOrFallback);
        }
        function updateAutoplay(){
          if(document.hidden||reducedMotion){
            for(const card of Array.from(active))stopVideo(card);
            return;
          }
          const limit=matchMedia('(max-width:1024px), (pointer:coarse)').matches?1:2;
          const cards=Array.from(visible).filter(c=>c.isConnected&&c.dataset.videoSrc&&Number(c.dataset.videoRetryAt||0)<=Date.now())
            .sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top);
          const target=new Set(cards.slice(0,limit));
          for(const card of Array.from(active))if(!target.has(card))stopVideo(card);
          for(const card of target)startVideo(card);
        }
        const observer='IntersectionObserver' in window
          ?new IntersectionObserver(records=>{
             for(const record of records){
               if(record.isIntersecting&&record.intersectionRatio>=.1)visible.add(record.target);
               else{visible.delete(record.target);stopVideo(record.target);}
             }
             queueUpdate();
           },{threshold:[0,.1,.35,.7]})
          :null;
        function attach(card){
          if(observer)observer.observe(card);
          const poster=card.querySelector('img');
          if(poster&&card.dataset.videoSrc){
            const settle=()=>{
              if(!poster.complete)return;
              const url=poster.currentSrc||poster.src;
              const valid=poster.naturalWidth>0&&isGeneratedPosterUrl(url);
              if(valid)card.dataset.previewStatus=card.dataset.videoSrc?'ready-poster-lazy-video':'poster-only';
              else if(card.dataset.videoSrc){
                card.dataset.previewStatus='ready-video-no-poster';
                poster.remove();
              }else{
                card.dataset.previewStatus='blocked-poster-load-failed';
                poster.remove();
              }
              queueUpdate();
            };
            poster.addEventListener('load',settle);
            poster.addEventListener('error',settle);
            if(poster.complete)settle();
          }
        }
        feed.querySelectorAll('.feed-card').forEach(attach);
        deferOptionalEnhancementsUntilPoster();
        if(!observer){
          const scan=()=>{
            visible.clear();
            feed.querySelectorAll('.feed-card').forEach(c=>{
              const rect=c.getBoundingClientRect();
              if(rect.bottom>0&&rect.top<innerHeight)visible.add(c);
            });
            queueUpdate();
          };
          addEventListener('scroll',scan,{passive:true});
          addEventListener('resize',scan,{passive:true});
          scan();
        }
        function makeCard(item,index){
          const card=document.createElement('article');
          card.className='feed-card';
          card.dataset.entryId=item.id;
          card.dataset.previewStatus=item.poster&&item.video?'poster-pending':item.posterFallback?'source-texture-static':'blocked-no-webm-poster';
          if(item.poster&&item.video){card.dataset.videoSrc=item.video;if(item.videoFallback)card.dataset.videoFallbackSrc=item.videoFallback;}
          card.style.setProperty('--media-ratio',item.width&&item.height
            ?Math.min(1.8,Math.max(.62,item.width/item.height)):1);
          const media=document.createElement('div');media.className='feed-media';
          if(item.poster&&item.video||item.posterFallback){
            const image=document.createElement('img');
            image.src=item.poster||item.posterFallback;
            image.alt=item.poster&&item.video
              ? item.title+' Spine animation preview'
              : item.title+' uploaded source texture (static preview)';
            image.loading=index<6?'eager':'lazy';
            image.fetchPriority=index<4?'high':'low';
            image.decoding='async';
            const settlePoster=()=>{
              if(!image.complete)return;
              const url=image.currentSrc||image.src;
              if(image.naturalWidth>0&&isGeneratedPosterUrl(url)){
                card.dataset.previewStatus='ready-poster-lazy-video';
              }else if(card.dataset.videoSrc){
                card.dataset.previewStatus='ready-video-no-poster';
                image.remove();
              }else{
                card.dataset.previewStatus='blocked-poster-load-failed';
                image.remove();
              }
              queueUpdate();
            };
            if(item.poster&&item.video){
              image.addEventListener('load',settlePoster);
              image.addEventListener('error',settlePoster);
              if(image.complete)settlePoster();
            }else{
              image.className='feed-source-texture';
              image.addEventListener('error',()=>image.remove(),{once:true});
            }
            media.append(image);
          }
          const info=document.createElement('div');info.className='feed-info';
          const heading=document.createElement('div');
          const title=document.createElement('span');title.className='feed-title';title.textContent=item.title;
          const mode=document.createElement('span');mode.className='feed-mode';mode.textContent=item.mode;
          heading.append(title,mode);
          const meta=document.createElement('div');meta.className='feed-meta';
          const metrics=item.metrics||{likes:0,views:0};
          const animationLabel=item.animations>0?item.animations+' animations':'Open player for animations';
          [item.ownerName,animationLabel,metrics.likes+' likes',metrics.views+' views'].forEach(value=>{
            const span=document.createElement('span');span.textContent=value;meta.append(span);
          });
          info.append(heading,meta);card.append(media,info);
          card.style.cursor='pointer';
          card.addEventListener('click',()=>{if(item.playerUrl)location.href=item.playerUrl;});
          return card;
        }
        // Hold preloaded images until cards mount so browser does not cancel
        // offscreen preloads and request the same WebP again during scrolling.
        const warmedPosters=new Map();
        function warmPosters(data){
          for(const item of (data.entries||[]).slice(0,pageSize)){
            const url=item.poster||item.posterFallback;
            if(!url||!/\\.webp(?:[?#]|$)/i.test(url)||warmedPosters.has(url))continue;
            const img=new Image();
            img.decoding='async';
            img.fetchPriority='low';
            img.src=url;
            warmedPosters.set(url,img);
            while(warmedPosters.size>24)warmedPosters.delete(warmedPosters.keys().next().value);
          }
        }
        function fetchPage(start){
          return fetch('/api/github-archive?feed=archive&offset='+start+'&limit='+pageSize,{
            credentials:'same-origin'
          }).then(response=>{
            if(!response.ok)throw Error('Archive request failed');
            return response.json();
          });
        }
        function prefetchNext(){
          if(embeddedEntries.length && offset<embeddedEnd){
            const start=offset-${initialItems.length};
            warmPosters({entries:embeddedEntries.slice(start,start+pageSize)});
            return;
          }
          if(finished||loading||prefetched||nextRequest)return;
          const start=offset;
          nextRequest=fetchPage(start).then(data=>{
            if(offset===start){
              prefetched={start,data};
              warmPosters(data);
            }
            return data;
          }).catch(()=>null).finally(()=>{nextRequest=null;});
        }
        async function loadMore(){
          if(loading||finished)return;
          loading=true;sentinel.textContent='Loading works...';
          try{
            let data;
            if(embeddedEntries.length && offset<embeddedEnd){
              const start=offset-${initialItems.length};
              const batch=embeddedEntries.slice(start,start+pageSize);
              data={entries:batch,hasMore:offset+batch.length<totalEntries};
            }else if(prefetched&&prefetched.start===offset){
              data=prefetched.data;prefetched=null;
            }else if(nextRequest){
              data=await nextRequest;
              if(prefetched&&prefetched.start===offset){
                data=prefetched.data;prefetched=null;
              }
            }
            if(!data)data=await fetchPage(offset);
            const entries=Array.isArray(data.entries)?data.entries:[];
            const cards=entries.map(makeCard);
            const fragment=document.createDocumentFragment();
            cards.forEach(card=>fragment.append(card));
            feed.append(fragment);
            cards.forEach(attach);
            offset+=entries.length;
            finished=!data.hasMore||entries.length===0;
            sentinel.textContent=finished?'End of archive':'Scroll for more';
            queueUpdate();
          }catch{
            sentinel.textContent='Tap to retry';
          }finally{
            loading=false;
            if(!finished)setTimeout(()=>{
              prefetchNext();
              const rect=sentinel.getBoundingClientRect();
              // Keep filling while the sentinel remains inside the same
              // prefetch window; IntersectionObserver need not re-fire
              // when appended cards leave it continuously intersecting.
              if(rect.top<=window.innerHeight+2200)void loadMore();
            },70);
          }
        }
        document.addEventListener('visibilitychange',queueUpdate);
        window.addEventListener('pagehide',()=>{
          for(const card of Array.from(active))stopVideo(card);
        },{once:true});
        window.addEventListener('resize',queueUpdate,{passive:true});
        sentinel.addEventListener('click',loadMore);
        if(!finished&&observer){
          new IntersectionObserver(records=>{
            if(records.some(r=>r.isIntersecting))void loadMore();
          },{rootMargin:'2200px'}).observe(sentinel);
        }
        if(embeddedEntries.length)warmPosters({entries:embeddedEntries.slice(0,pageSize)});
        else if(prefetched)warmPosters(prefetched.data);
        else if(!finished)prefetchNext();
        queueUpdate();
      })();
    </script>
    <script src="/drop-handoff.js" defer></script>
  </body>
</html>`;
}

function humanizeEntryTitle(entry) {
  const raw = String(entry?.title || entry?.id || '').trim();
  if (!raw) return 'Spine animation';
  const cleaned = raw
    .replace(/-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{3})?Z?$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
  return cleaned || 'Spine animation';
}

function seoTitleForEntry(entry) {
  const base = humanizeEntryTitle(entry);
  const animations = Array.isArray(entry?.animations) ? entry.animations.length : 0;
  const hasMultipleAnims = animations > 1;
  const suffix = hasMultipleAnims ? 'Animations' : 'Animation';
  return `${base} Spine ${suffix} - Preview Online | Spine-Link`;
}

function archiveItemHtml({ origin, entry, metrics }) {
  const rawTitle = cleanPublicText(entry?.title || entry?.id || 'Spine preview', 120);
  const seoTitle = seoTitleForEntry(entry);
  const displayTitle = escapeHtml(rawTitle);
  const seoTitleEscaped = escapeHtml(seoTitle);
  const animationCount = Array.isArray(entry?.animations) && entry.animations.length > 0 ? entry.animations.length : null;
  const animationLabel = animationCount === null ? 'Open player to view animations' : animationCount + ' animations';
  const animationDescription = animationCount === null
    ? 'with animation options listed in the interactive player'
    : 'with ' + animationCount + ' animations available';
  const spineUrl = previewUrl(entry);
  const absoluteSpineUrl = `${origin}${spineUrl}`;
  const entryId = String(entry?.id || '');
  const safeEntryId = escapeHtml(entryId);
  const metric = metricCountsForId(metrics, entryId);
  const pageUrl = `${origin}/world-spine-archive/${encodeURIComponent(entryId)}`;
  const videoPageUrl = `${origin}${videoWatchUrl(entry)}`;
  const playerPageUrl = absoluteSpineUrl;
  const mediaImage = entryImageUrl(origin, entry) || `${origin}/spine-link-video-thumbnail.png`;
  const mediaVideo = entryVideoAsset(entry?.webmPreview || '', entry, 'webm');
  const ownerName = cleanPublicText(entry?.ownerName || 'Spine creator', 100);
  const description = cleanPublicText(
    entry?.note ||
      `${rawTitle} — watch the Spine animation video preview, open the interactive player, and view likes and views. Part of the World SPINE ARCHIVE collection on Spine-Link.`,
    280,
  );
  const uploadedAt = isoDate(entry?.uploadedAt) || '2026-05-12T00:00:00.000Z';
  const proofDocuments = proofDocumentsForEntry(origin, entry, pageUrl);
  const sourceProofUrl = sourceProofUrlForEntry(origin, entry);
  const blockchainAnchorUrl = blockchainAnchorUrlForEntry(origin, entry);
  const proofHash = sanitizeSha256(entry?.sourceProof?.proofHash || entry?.blockchainAnchor?.sourceProofHash);
  const anchorHash = sanitizeSha256(entry?.blockchainAnchor?.anchorHash);
  const workStructuredData = mediaVideo
    ? {
        '@type': 'VideoObject',
        '@id': `${pageUrl}#video`,
        name: rawTitle,
        description,
        thumbnailUrl: [mediaImage],
        contentUrl: mediaVideo,
        embedUrl: playerPageUrl,
        url: playerPageUrl,
        mainEntityOfPage: playerPageUrl,
        uploadDate: uploadedAt,
        isFamilyFriendly: true,
        ...(durationToIso8601(entry?.previewDuration) ? { duration: durationToIso8601(entry.previewDuration) } : {}),
        ...(positiveInteger(entry?.previewWidth) ? { width: positiveInteger(entry.previewWidth) } : {}),
        ...(positiveInteger(entry?.previewHeight) ? { height: positiveInteger(entry.previewHeight) } : {}),
        ...(proofDocuments.length ? { subjectOf: proofDocuments.map((document) => ({ '@id': document['@id'] })) } : {}),
        interactionStatistic: [
          {
            '@type': 'InteractionCounter',
            interactionType: { '@type': 'LikeAction' },
            userInteractionCount: metric.likes,
          },
          {
            '@type': 'InteractionCounter',
            interactionType: { '@type': 'WatchAction' },
            userInteractionCount: metric.views,
          },
        ],
        creator: {
          '@type': 'Person',
          name: ownerName,
        },
        publisher: {
          '@type': 'Organization',
          name: 'Spine Portfolio',
          alternateName: 'Spine-Link',
          url: origin,
          logo: {
            '@type': 'ImageObject',
            url: `${origin}/favicon-64.png`,
            width: 64,
            height: 64,
          },
        },
        potentialAction: {
          '@type': 'WatchAction',
          target: playerPageUrl,
        },
      }
    : {
        '@type': 'CreativeWork',
        '@id': `${pageUrl}#work`,
        name: rawTitle,
        description,
        image: mediaImage,
        url: pageUrl,
        datePublished: uploadedAt,
        ...(proofDocuments.length ? { subjectOf: proofDocuments.map((document) => ({ '@id': document['@id'] })) } : {}),
        creator: {
          '@type': 'Person',
          name: ownerName,
        },
      };
  const itemStructuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${pageUrl}#webpage`,
        name: seoTitle,
        description,
        url: pageUrl,
        isPartOf: {
          '@type': 'CollectionPage',
          '@id': `${origin}/world-spine-archive#collection`,
          name: 'World SPINE ARCHIVE',
          url: `${origin}/world-spine-archive`,
        },
        primaryImageOfPage: {
          '@type': 'ImageObject',
          url: mediaImage,
        },
        mainEntity: {
          '@id': workStructuredData['@id'],
        },
      },
      workStructuredData,
      ...proofDocuments,
      {
        '@type': 'BreadcrumbList',
        '@id': `${pageUrl}#breadcrumbs`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Spine Portfolio',
            item: origin,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'World SPINE ARCHIVE',
            item: `${origin}/world-spine-archive`,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: rawTitle,
            item: pageUrl,
          },
        ],
      },
    ],
  };
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${seoTitleEscaped}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <meta name="robots" content="index,follow,max-image-preview:large,max-video-preview:-1,max-snippet:-1" />
    <meta name="googlebot" content="index,follow,max-image-preview:large,max-video-preview:-1,max-snippet:-1" />
    <meta name="application-name" content="Spine Portfolio" />
    <meta name="theme-color" content="#000000" />
    <meta name="referrer" content="strict-origin-when-cross-origin" />
    <link rel="canonical" href="${escapeHtml(pageUrl)}" />
    <link rel="alternate" href="${escapeHtml(playerPageUrl)}" title="${displayTitle} interactive Spine player" />
    ${mediaVideo ? `<link rel="alternate" href="${escapeHtml(videoPageUrl)}" title="${displayTitle} WebM video page" />` : ''}
    <link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin />
    <link rel="preconnect" href="https://accounts.google.com" crossorigin />
    <link rel="dns-prefetch" href="https://api.github.com" />
    <link rel="stylesheet" href="/page-transitions.css" />
    <meta property="og:type" content="${mediaVideo ? 'video.other' : 'article'}" />
    <meta property="og:title" content="${seoTitleEscaped}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:url" content="${escapeHtml(pageUrl)}" />
    <meta property="og:site_name" content="Spine Portfolio" />
    <meta property="og:image" content="${escapeHtml(mediaImage)}" />${mediaVideo ? `
    <meta property="og:video" content="${escapeHtml(mediaVideo)}" />
    <meta property="og:video:secure_url" content="${escapeHtml(mediaVideo)}" />
    <meta property="og:video:type" content="video/webm" />` : ''}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${seoTitleEscaped}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    <meta name="twitter:image" content="${escapeHtml(mediaImage)}" />
    <script type="application/ld+json">${jsonScript(itemStructuredData)}</script>
    <script src="/page-transitions.js" defer></script>
    <script src="/spine-embers.js?v=2026-09-30" defer></script>
    <style>
      ${baseStyles()}
      .viewer { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 18px; align-items: stretch; }
      .media-panel { min-height: min(74vh, 760px); overflow: hidden; border: 1px solid rgba(140,199,255,.2); border-radius: 8px; background: #050607; }
      .media-panel img, .media-panel video { width: 100%; height: 100%; min-height: min(74vh, 760px); object-fit: contain; background: #050607; }
      .side { display: flex; flex-direction: column; justify-content: space-between; gap: 18px; padding: 18px; border: 1px solid rgba(255,255,255,.1); border-radius: 8px; background: rgba(255,255,255,.045); }
      .metric-row { display: flex; flex-wrap: wrap; gap: 8px; }
      .metric-pill { display: inline-flex; align-items: center; gap: 7px; min-height: 38px; padding: 0 12px; border: 1px solid rgba(255,255,255,.14); border-radius: 999px; color: rgba(237,245,255,.9); background: rgba(5,7,9,.58); font-weight: 950; }
      .metric-pill strong { color: currentColor; font-size: 13px; }
      .metric-like-button { border-color: rgba(255,185,214,.32); color: #ffe4ef; cursor: pointer; user-select: none; }
      .metric-like-button.is-liked { border-color: rgba(255,118,171,.78); color: #ff76ab; background: rgba(255,118,171,.16); }
      .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; pointer-events: none; }
      .item-title { margin: 0 0 8px; font-size: clamp(30px, 5vw, 56px); line-height: .95; }
      .spine-link { display: inline-flex; justify-content: center; align-items: center; min-height: 48px; padding: 0 16px; border: 1px solid rgba(179,255,64,.72); border-radius: 8px; color: #eaffc2; font-weight: 900; text-decoration: none; background: rgba(179,255,64,.12); }
      .proof-panel { display: grid; gap: 10px; padding-top: 12px; border-top: 1px solid rgba(255,255,255,.1); }
      .proof-panel a { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 38px; padding: 0 10px; border: 1px solid rgba(140,199,255,.2); border-radius: 8px; color: #dff1ff; background: rgba(140,199,255,.08); font-size: 12px; font-weight: 850; text-decoration: none; }
      .proof-panel a:hover { border-color: rgba(179,255,64,.58); color: #fff; }
      .proof-panel code { overflow: hidden; max-width: 148px; color: rgba(237,245,255,.68); font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
      .seo-text { max-width: 720px; margin: 18px auto 0; padding: 16px 20px; border: 1px solid rgba(255,255,255,.08); border-radius: 8px; background: rgba(255,255,255,.03); }
      .seo-text p { margin: 0; color: rgba(237,245,255,.58); font-size: 13px; line-height: 1.55; }
      @media (max-width: 860px) { .viewer { grid-template-columns: 1fr; } .media-panel, .media-panel img, .media-panel video { min-height: 58vh; } }
    </style>
  </head>
  <body>
    <main class="page">
      <header class="top">
        <a class="archive-logo" href="/" aria-label="Spine-Link home">
          <span>s</span><span>p</span><span class="archive-logo-mark" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><span>n</span><span>e</span><span class="archive-logo-link">link</span>
        </a>
        <div class="item-header-title">
          <a class="back" href="/world-spine-archive">World SPINE ARCHIVE</a>
          <span>${displayTitle}</span>
        </div>
        <div class="archive-header-right">
          <a class="back" href="/">Create preview</a>
        </div>
      </header>
      <section class="viewer">
        <h1 class="visually-hidden">${displayTitle} — Spine animation preview on Spine-Link</h1>
        <div class="media-panel">${mediaHtml(entry, { origin, posterClass: 'media-main', eagerVideo: true })}</div>
        <div class="side">
          <div>
            <p class="muted">Spine media preview</p>
            <h2 class="item-title">${displayTitle}</h2>
            <p class="muted">${escapeHtml(animationLabel)}</p>
            <div class="metric-row" data-metric-id="${safeEntryId}" data-metric-base-path="${escapeHtml(libraryCollectionFromPreviewPath(entry?.previewPath || ''))}" data-metric-label="stats" aria-label="${metric.likes} likes and ${metric.views} views">
              <span class="metric-pill metric-like-button" data-metric-id="${safeEntryId}" data-metric-base-path="${escapeHtml(libraryCollectionFromPreviewPath(entry?.previewPath || ''))}" data-metric-like data-metric-current-likes="${metric.likes}" data-metric-current-views="${metric.views}" role="button" tabindex="0" aria-pressed="false" title="Like"><span data-metric-like-icon aria-hidden="true">♡</span><strong data-metric-likes>${metric.likes}</strong></span>
              <span class="metric-pill" data-metric-id="${safeEntryId}" data-metric-base-path="${escapeHtml(libraryCollectionFromPreviewPath(entry?.previewPath || ''))}" data-metric-current-likes="${metric.likes}" data-metric-current-views="${metric.views}"><span aria-hidden="true">◉</span><strong data-metric-views>${metric.views}</strong></span>
            </div>
          </div>
          ${sourceProofUrl || blockchainAnchorUrl ? `<div class="proof-panel">
            <p class="muted">Origin proof</p>
            ${sourceProofUrl ? `<a href="${escapeHtml(sourceProofUrl)}" target="_blank" rel="noreferrer">source-proof.json${proofHash ? `<code>${escapeHtml(shortHash(proofHash))}</code>` : ''}</a>` : ''}
            ${blockchainAnchorUrl ? `<a href="${escapeHtml(blockchainAnchorUrl)}" target="_blank" rel="noreferrer">blockchain-anchor.json${anchorHash ? `<code>${escapeHtml(shortHash(anchorHash))}</code>` : ''}</a>` : ''}
          </div>` : ''}
          <a class="spine-link" href="${spineUrl}">Open interactive Spine player</a>
          ${mediaVideo ? `<a class="spine-link" href="${videoWatchUrl(entry)}">Dedicated WebM page</a>` : ''}
        </div>
      </section>
      <section class="seo-text" aria-label="About this Spine animation">
        <p>${displayTitle} is a Spine animation${ownerName !== 'Spine creator' ? ` by ${escapeHtml(ownerName)}` : ''} ${animationDescription} in the World SPINE ARCHIVE. Open the interactive Spine player to preview the animation in real time, or watch the WebM video preview. You can like this work, view its metrics, and explore more Spine animations in the public archive.</p>
      </section>
    </main>
    <script>window.SpineLinkMetricsConfig = { viewId: ${JSON.stringify(entryId)}, collectionBasePath: ${JSON.stringify(libraryCollectionFromPreviewPath(entry?.previewPath || ''))} };</script>
    <script src="/spine-metrics.js" defer></script>
    <script src="/drop-handoff.js" defer></script>
  </body>
</html>`;
}

function archiveVideoHtml({ origin, entry, metrics }) {
  const rawTitle = cleanPublicText(entry?.title || entry?.id || 'Spine animation video', 120);
  const seoVideoTitle = seoTitleForEntry(entry).replace(' - Preview Online | Spine-Link', ' - Watch Video | Spine-Link');
  const title = escapeHtml(rawTitle);
  const seoVideoTitleEscaped = escapeHtml(seoVideoTitle);
  const entryId = String(entry?.id || '');
  const safeEntryId = escapeHtml(entryId);
  const metric = metricCountsForId(metrics, entryId);
  const pageUrl = `${origin}${videoWatchUrl(entry)}`;
  const archivePageUrl = `${origin}${archiveItemUrl(entry)}`;
  const playerPageUrl = `${origin}${previewUrl(entry)}`;
  const mediaImage = entryImageUrl(origin, entry) || `${origin}/spine-link-video-thumbnail.png`;
  const mediaVideo = entryVideoAsset(entry?.webmPreview || '', entry, 'webm');
  const ownerName = cleanPublicText(entry?.ownerName || 'Spine creator', 100);
  const description = cleanPublicText(
    entry?.note ||
      `${rawTitle} — watch the full Spine animation video, open the interactive player, or explore the archive detail page. Part of World SPINE ARCHIVE on Spine-Link.`,
    300,
  );
  const uploadedAt = isoDate(entry?.uploadedAt) || '2026-05-12T00:00:00.000Z';
  const proofDocuments = proofDocumentsForEntry(origin, entry, pageUrl);
  const sourceProofUrl = sourceProofUrlForEntry(origin, entry);
  const blockchainAnchorUrl = blockchainAnchorUrlForEntry(origin, entry);
  const proofHash = sanitizeSha256(entry?.sourceProof?.proofHash || entry?.blockchainAnchor?.sourceProofHash);
  const anchorHash = sanitizeSha256(entry?.blockchainAnchor?.anchorHash);
  const videoRatio =
    positiveInteger(entry?.previewWidth) && positiveInteger(entry?.previewHeight)
      ? `${positiveInteger(entry.previewWidth)} / ${positiveInteger(entry.previewHeight)}`
      : '16 / 9';
  const videoStructuredData = mediaVideo
    ? {
        '@type': 'VideoObject',
        '@id': `${pageUrl}#video`,
        name: rawTitle,
        description,
        thumbnailUrl: [mediaImage],
        contentUrl: mediaVideo,
        embedUrl: pageUrl,
        url: pageUrl,
        mainEntityOfPage: pageUrl,
        uploadDate: uploadedAt,
        isFamilyFriendly: true,
        ...(durationToIso8601(entry?.previewDuration) ? { duration: durationToIso8601(entry.previewDuration) } : {}),
        ...(positiveInteger(entry?.previewWidth) ? { width: positiveInteger(entry.previewWidth) } : {}),
        ...(positiveInteger(entry?.previewHeight) ? { height: positiveInteger(entry.previewHeight) } : {}),
        ...(proofDocuments.length ? { subjectOf: proofDocuments.map((document) => ({ '@id': document['@id'] })) } : {}),
        interactionStatistic: [
          {
            '@type': 'InteractionCounter',
            interactionType: { '@type': 'LikeAction' },
            userInteractionCount: metric.likes,
          },
          {
            '@type': 'InteractionCounter',
            interactionType: { '@type': 'WatchAction' },
            userInteractionCount: metric.views,
          },
        ],
        creator: {
          '@type': 'Person',
          name: ownerName,
        },
        publisher: {
          '@type': 'Organization',
          name: 'Spine Portfolio',
          alternateName: 'Spine-Link',
          url: origin,
          logo: {
            '@type': 'ImageObject',
            url: `${origin}/favicon-64.png`,
            width: 64,
            height: 64,
          },
        },
        potentialAction: {
          '@type': 'WatchAction',
          target: pageUrl,
        },
      }
    : {
        '@type': 'CreativeWork',
        '@id': `${pageUrl}#work`,
        name: rawTitle,
        description,
        image: mediaImage,
        url: pageUrl,
        datePublished: uploadedAt,
        ...(proofDocuments.length ? { subjectOf: proofDocuments.map((document) => ({ '@id': document['@id'] })) } : {}),
      };
  const videoPageStructuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${pageUrl}#webpage`,
        name: `${rawTitle} - Spine animation video on Spine-Link`,
        description,
        url: pageUrl,
        mainEntity: { '@id': videoStructuredData['@id'] },
        primaryImageOfPage: {
          '@type': 'ImageObject',
          url: mediaImage,
        },
        isPartOf: {
          '@type': 'CollectionPage',
          '@id': `${origin}/world-spine-archive#collection`,
          name: 'World SPINE ARCHIVE',
          url: `${origin}/world-spine-archive`,
        },
      },
      videoStructuredData,
      ...proofDocuments,
      {
        '@type': 'BreadcrumbList',
        '@id': `${pageUrl}#breadcrumbs`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Spine Portfolio',
            item: origin,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'World SPINE ARCHIVE',
            item: `${origin}/world-spine-archive`,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: `${rawTitle} video`,
            item: pageUrl,
          },
        ],
      },
    ],
  };
  const noVideoHtml = '<p class="muted">This Spine work does not have a crawlable WebM video preview yet.</p>';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${seoVideoTitleEscaped}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <meta name="robots" content="${mediaVideo ? 'index,follow,max-image-preview:large,max-video-preview:-1,max-snippet:-1' : 'noindex,follow'}" />
    <meta name="googlebot" content="${mediaVideo ? 'index,follow,max-image-preview:large,max-video-preview:-1,max-snippet:-1' : 'noindex,follow'}" />
    <link rel="canonical" href="${escapeHtml(pageUrl)}" />
    <link rel="alternate" href="${escapeHtml(archivePageUrl)}" title="${title} archive detail page" />
    <link rel="alternate" href="${escapeHtml(playerPageUrl)}" title="${title} interactive Spine player" />
    <link rel="stylesheet" href="/page-transitions.css" />
    <meta property="og:type" content="${mediaVideo ? 'video.other' : 'article'}" />
    <meta property="og:title" content="${seoVideoTitleEscaped}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:url" content="${escapeHtml(pageUrl)}" />
    <meta property="og:site_name" content="Spine Portfolio" />
    <meta property="og:image" content="${escapeHtml(mediaImage)}" />
    ${mediaVideo ? `<meta property="og:video" content="${escapeHtml(mediaVideo)}" />
    <meta property="og:video:secure_url" content="${escapeHtml(mediaVideo)}" />
    <meta property="og:video:type" content="video/webm" />` : ''}
    <meta name="twitter:card" content="player" />
    <meta name="twitter:title" content="${seoVideoTitleEscaped}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    <meta name="twitter:image" content="${escapeHtml(mediaImage)}" />
    ${mediaVideo ? `<meta name="twitter:player" content="${escapeHtml(pageUrl)}" />` : ''}
    <script type="application/ld+json">${jsonScript(videoPageStructuredData)}</script>
    <script src="/page-transitions.js" defer></script>
    <script src="/spine-embers.js?v=2026-09-30" defer></script>
    <style>
      ${baseStyles()}
      .watch { display: grid; gap: 16px; max-width: 1180px; margin: 0 auto; }
      .watch-player { display: grid; gap: 10px; }
      .video-frame { display: flex; align-items: center; justify-content: center; width: 100%; min-height: min(62vh, 760px); overflow: hidden; border: 1px solid rgba(255,185,214,.42); border-radius: 8px; background: #000; box-shadow: 0 22px 72px rgba(0,0,0,.44); }
      .video-frame video { display: block; width: auto; height: auto; max-width: 100%; max-height: min(72vh, 820px); aspect-ratio: ${escapeHtml(videoRatio)}; object-fit: contain; background: #000; }
      h1 { margin: 0; color: #fff; font-size: clamp(32px, 7vw, 82px); line-height: .9; }
      .watch-copy { display: grid; gap: 10px; }
      .watch-copy p { max-width: 860px; margin: 0; color: rgba(237,245,255,.74); font-size: 16px; line-height: 1.45; }
      .watch-actions, .metric-row, .proof-panel { display: flex; flex-wrap: wrap; gap: 8px; }
      .watch-actions a, .metric-pill, .proof-panel a { display: inline-flex; align-items: center; justify-content: center; min-height: 42px; padding: 0 13px; border: 1px solid rgba(140,199,255,.28); border-radius: 8px; color: #dff1ff; background: rgba(140,199,255,.08); font-size: 13px; font-weight: 900; text-decoration: none; }
      .watch-actions a.is-primary { border-color: rgba(179,255,64,.64); color: #eaffc2; background: rgba(179,255,64,.11); }
      .metric-pill { border-radius: 999px; color: rgba(237,245,255,.9); background: rgba(5,7,9,.58); }
      .metric-like-button { border-color: rgba(255,185,214,.32); color: #ffe4ef; cursor: pointer; user-select: none; }
      .metric-like-button.is-liked { border-color: rgba(255,118,171,.78); color: #ff76ab; background: rgba(255,118,171,.16); }
      .proof-panel { padding-top: 4px; }
      .proof-panel a { min-height: 36px; font-size: 12px; }
      .proof-panel code { margin-left: 8px; color: rgba(237,245,255,.66); font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 10px; }
      @media (max-width: 700px) {
        .video-frame { min-height: 54vh; }
        .video-frame video { max-height: 62vh; }
      }
    </style>
  </head>
  <body>
    <main class="page watch">
      <header class="top">
        <a class="archive-logo" href="/" aria-label="Spine-Link home">
          <span>s</span><span>p</span><span class="archive-logo-mark" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span><span>n</span><span>e</span><span class="archive-logo-link">link</span>
        </a>
        <div class="item-header-title">
          <a class="back" href="/world-spine-archive">World SPINE ARCHIVE</a>
          <span>Dedicated video watch page</span>
        </div>
        <div class="archive-header-right">
          <a class="back" href="/">Create preview</a>
        </div>
      </header>
      <section class="watch-player" aria-label="${title} video watch page">
        <div class="video-frame">
          ${mediaVideo ? `<video src="${escapeHtml(mediaVideo)}" poster="${escapeHtml(mediaImage)}" muted playsinline preload="metadata" autoplay controls></video>` : noVideoHtml}
        </div>
        <div class="watch-copy">
          <h1>${title}</h1>
          <p>${escapeHtml(description)}</p>
          <div class="metric-row" data-metric-id="${safeEntryId}" data-metric-base-path="${escapeHtml(libraryCollectionFromPreviewPath(entry?.previewPath || ''))}" data-metric-label="stats" aria-label="${metric.likes} likes and ${metric.views} views">
            <span class="metric-pill metric-like-button" data-metric-id="${safeEntryId}" data-metric-base-path="${escapeHtml(libraryCollectionFromPreviewPath(entry?.previewPath || ''))}" data-metric-like data-metric-current-likes="${metric.likes}" data-metric-current-views="${metric.views}" role="button" tabindex="0" aria-pressed="false" title="Like"><span data-metric-like-icon aria-hidden="true">♡</span><strong data-metric-likes>${metric.likes}</strong></span>
            <span class="metric-pill" data-metric-id="${safeEntryId}" data-metric-base-path="${escapeHtml(libraryCollectionFromPreviewPath(entry?.previewPath || ''))}" data-metric-current-likes="${metric.likes}" data-metric-current-views="${metric.views}"><span aria-hidden="true">◉</span><strong data-metric-views>${metric.views}</strong><span> views</span></span>
          </div>
          ${sourceProofUrl || blockchainAnchorUrl ? `<div class="proof-panel">
            ${sourceProofUrl ? `<a href="${escapeHtml(sourceProofUrl)}" target="_blank" rel="noreferrer">source-proof.json${proofHash ? `<code>${escapeHtml(shortHash(proofHash))}</code>` : ''}</a>` : ''}
            ${blockchainAnchorUrl ? `<a href="${escapeHtml(blockchainAnchorUrl)}" target="_blank" rel="noreferrer">blockchain-anchor.json${anchorHash ? `<code>${escapeHtml(shortHash(anchorHash))}</code>` : ''}</a>` : ''}
          </div>` : ''}
          <nav class="watch-actions" aria-label="${title} related pages">
            <a class="is-primary" href="${previewUrl(entry)}">Open interactive Spine player</a>
            <a href="${archiveItemUrl(entry)}">Archive detail</a>
          </nav>
        </div>
      </section>
    </main>
    <script>window.SpineLinkMetricsConfig = { viewId: ${JSON.stringify(entryId)} };</script>
    <script src="/spine-metrics.js" defer></script>
    <script src="/drop-handoff.js" defer></script>
  </body>
</html>`;
}

export default async function handler(request, response) {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.setHeader('Allow', 'GET, HEAD');
    return response.status(405).send('Method not allowed');
  }

  const token = process.env.GITHUB_TOKEN;
  if (!token) return response.status(500).send('GITHUB_TOKEN is not configured');

  const settings = {
    owner: process.env.GITHUB_OWNER || defaultOwner,
    repo: process.env.GITHUB_REPO || defaultRepo,
    branch: process.env.GITHUB_BRANCH || defaultBranch,
    basePath: cleanRepoPath(process.env.GITHUB_BASE_PATH || defaultBasePath),
    token,
  };
  const origin = `${request.headers['x-forwarded-proto'] || 'https'}://${request.headers['x-forwarded-host'] || request.headers.host}`;

  try {
    // Постоянные сборки library_NN перечисляются автоматически, чтобы новые
    // папки после ротации были видны без правки кода.
    const basePaths = await libraryCollectionPaths(settings);
    // Gallery pages read independent public indexes in parallel. Keep a brief
    // read cache: a scrolling user should not wait for multiple GitHub roundtrips
    // per page. The CDN also refreshes this snapshot after publication.
    const [indexTexts, exclusionsText, metricsText, censorshipText] = await Promise.all([
      Promise.all(basePaths.map(basePath =>
        // The old library index is no longer on main after rotation. Read its
        // immutable recovery snapshot in place of the now-missing current index.
        githubText(
          basePath === settings.basePath ? { ...settings, branch: recoveredArchiveRef } : settings,
          `${basePath}/index.json`,
          { ttlMs: basePath === settings.basePath ? 60000 : 20000, preferRaw: true },
        ).catch(() => '')
      )),
      githubText(settings, `${settings.basePath}/archive-exclusions.json`, { preferRaw: true }),
      githubText(settings, `${settings.basePath}/metrics.json`, { preferRaw: true }),
      githubText(settings, 'library/censorship.json', { preferRaw: true }),
    ]);
    const collectedEntries = [];
    for (const text of indexTexts) {
      if (!text) continue;
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) collectedEntries.push(...parsed);
      } catch (err) {}
    }
    const recoveredIds = new Set([
      '1036_1-2026-07-24T21-06-04-535Z',
      '8000021-2026-07-02T04-52-57-380Z',
      '8000021-2026-07-02T04-43-24-403Z',
    ]);
    const recoveredIndexText = indexTexts[basePaths.indexOf(settings.basePath)] || '';
    if (recoveredIndexText) {
      try {
        const recovered = JSON.parse(recoveredIndexText);
        if (Array.isArray(recovered)) {
          for (const entry of recovered) {
            const id = String(entry?.id || '');
            if (!recoveredIds.has(id)) continue;
            const oldPath = `library/${id}/`;
            const newPath = `library_01/${id}/`;
            const restored = { ...entry, previewPath: newPath.slice(0, -1) };
            for (const [key, value] of Object.entries(restored)) {
              if (typeof value === 'string') restored[key] = value.replaceAll(oldPath, newPath);
            }
            collectedEntries.push(restored);
          }
        }
      } catch (error) {}
    }
    const exclusions = await withCensorshipLists(settings, exclusionsText ? JSON.parse(exclusionsText) : { rules: [], allow: [] }, censorshipText);
    const metrics = parseMetricsJson(metricsText);
    const entries = dedupeArchiveEntries(collectedEntries.filter((entry) => (
      entry?.hiddenFromPublicLibrary !== true &&
      !entryExcludedFromArchive(entry, exclusions)
    )));
    entries.sort(compareArchiveEntries);

    if (request.query?.feed === 'home') {
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      setNoStoreHeaders(response);
      if (request.method === 'HEAD') {
        return response.status(200).send('');
      }
      return response.status(200).json({
        ok: true,
        generatedAt: new Date().toISOString(),
        entries: homepageFeedEntries(origin, entries, metrics),
      });
    }

    const feed = String(request.query?.feed || '').trim();
    const archiveId = String(request.query?.id || '').trim();
    // Full layout enrichment probes image assets for every archive work.
    // A poster-first feed needs only indexed metadata, not hundreds of
    // GitHub asset HEAD/GET requests. Enrich only the requested detail page.
    const layoutEntries = archiveId
      ? await enrichArchiveLayout(settings, origin, entries.filter(item => String(item?.id || '') === archiveId))
      : entries;
    if (feed === 'home') {
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      setNoStoreHeaders(response);
      if (request.method === 'HEAD') {
        return response.status(200).send('');
      }
      return response.status(200).json({
        ok: true,
        generatedAt: new Date().toISOString(),
        entries: homepageFeedEntries(origin, entries, metrics),
      });
    }

    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('X-Robots-Tag', 'index,follow,max-image-preview:large,max-video-preview:-1,max-snippet:-1');
    if (archiveId) {
      const entry = layoutEntries.find((item) => String(item?.id || '') === archiveId);
      setNoStoreHeaders(response);
      if (request.method === 'HEAD') {
        return response.status(entry ? 200 : 404).send('');
      }
      const isVideoWatchPage = request.query?.view === 'video' || request.query?.video === '1';
      if (isVideoWatchPage && (!entry || !entryVideoAsset(entry?.webmPreview || '', entry, 'webm'))) {
        response.setHeader('X-Robots-Tag', 'noindex, follow');
      }
      return response.status(entry ? 200 : 404).send(
        entry
          ? isVideoWatchPage
            ? archiveVideoHtml({ origin, entry, metrics })
            : archiveItemHtml({ origin, entry, metrics })
          : 'Archive item not found',
      );
    }

    if (feed === 'archive') {
      const offset = Math.max(0, Math.floor(Number(request.query?.offset) || 0));
      const limit = Math.min(48, Math.max(1, Math.floor(Number(request.query?.limit) || archivePageSize)));
      const sliced = layoutEntries.slice(offset, offset + limit);
      response.setHeader('Content-Type', 'application/json; charset=utf-8');
      setCacheHeaders(response, 'public, max-age=5, stale-while-revalidate=30', 'public, s-maxage=20, stale-while-revalidate=40');
      if (request.method === 'HEAD') {
        return response.status(200).send('');
      }
      return response.status(200).json({
        ok: true,
        offset,
        limit,
        hasMore: offset + limit < layoutEntries.length,
        total: layoutEntries.length,
        entries: sliced.map((entry) => archiveFeedEntry(origin, entry, metrics)),
      });
    }

    setCacheHeaders(response, 'public, max-age=10, stale-while-revalidate=30', 'public, s-maxage=20, stale-while-revalidate=40');
    if (request.method === 'HEAD') {
      return response.status(200).send('');
    }
    const html = archiveHtml({ origin, entries: layoutEntries, metrics });
    // Start the same real poster download from response headers, before the
    // browser has to finish parsing the HTML body and reach the <head> link.
    const preloadMatch = html.match(/<link rel="preload" as="image" href="([^"]+)"/);
    if (preloadMatch) {
      const preloadUrl = preloadMatch[1].replace(/&amp;/g, '&');
      response.setHeader('Link', `<${preloadUrl}>; rel=preload; as=image; fetchpriority=high`);
    }
    return response.status(200).send(html);
  } catch (error) {
    return response.status(500).send(error instanceof Error ? error.message : 'Archive failed');
  }
}
// force redeploy
