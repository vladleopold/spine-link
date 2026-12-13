import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const preview = fs.readFileSync(new URL('../api/github-preview.js', import.meta.url), 'utf8');
const archive = fs.readFileSync(new URL('../api/github-archive.js', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../src/SpineApp.tsx', import.meta.url), 'utf8');

function section(source, start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(from, -1, `missing section start: ${start}`);
  assert.notEqual(to, -1, `missing section end: ${end}`);
  return source.slice(from, to);
}

test('owner library cards prefer generated medium WebM and WebP preview tiers', () => {
  const card = section(app, 'const bestWebmPreview = ownEntryWebm', 'const posterCandidates = Array.from');
  assert.match(card, /entry\.webmPreviewMedium \|\| entry\.webmPreview \|\| entry\.webmPreviewLow/);
  assert.match(card, /entry\.webpPosterMedium,\s*entry\.webpPoster,\s*entry\.webpPosterLow,\s*entry\.thumbnailPoster/);
  assert.match(app, /src=\{videosEnabled \? \(webmPreviewUrl \|\| undefined\) : undefined\}/);
});

test('URL-selected animation is preserved even when absent from index animation names', () => {
  const initial = section(preview, 'function initialAnimation(set)', 'const PREVIEW_PAD');
  assert.match(initial, /return queryAnimation \|\| set\?\.animation \|\| ""/);
  assert.doesNotMatch(initial, /setHasAnimation/);
  const initialSet = section(preview, 'function initialSet()', 'function initialAnimation(set)');
  assert.match(initialSet, /if \(querySet\) return sets\.find\(\(set\) => set\.label === querySet\) \|\| null/);
});

test('default animation comes only from the index, never idle or the first runtime track', () => {
  assert.match(preview, /const defaultAnimation = typeof entry\?\.defaultAnimation === 'string' \? entry\.defaultAnimation : '';/);
  assert.doesNotMatch(preview, /animations\.find\(\(name\) => name\.toLowerCase\(\) === 'idle'\)/);
  assert.doesNotMatch(preview, /animations\.find\(\(name\) => name\.toLowerCase\(\)\.includes\('idle'\)\)/);
  assert.doesNotMatch(preview, /skeleton\.data\.animations\[0\]/);
});

test('video target prefers the indexed previewAnimation while preserving the player defaultAnimation', () => {
  const resolver = section(preview, 'function resolvePreviewTarget(entry', '// Compact download picker');
  assert.match(resolver, /const previewAnimation = typeof entry\?\.previewAnimation === 'string' \? entry\.previewAnimation : '';/);
  assert.match(resolver, /const defaultAnimation = typeof entry\?\.defaultAnimation === 'string' \? entry\.defaultAnimation : '';/);
  assert.match(resolver, /const chosen = previewAnimation\.trim\(\) \? previewAnimation : defaultAnimation/);
  assert.match(resolver, /const hasRootPreview = Boolean\(fallbackFull \|\| fallbackLow\)/);
  assert.match(resolver, /const preferRootPreview = Boolean\([\s\S]*previewAnimation[\s\S]*defaultAnimation[\s\S]*hasRootPreview[\s\S]*\)/);
  assert.match(resolver, /const selectedAnimation = chosen\.trim\(\) && \(\(previews && previews\[chosen\]\) \|\| preferRootPreview\)/);
  assert.match(resolver, /\? chosen\s+: defaultAnimation/);
  assert.match(resolver, /const selectedFullValue = preferRootPreview \? '' :/);
  assert.match(resolver, /poster: preferRootPreview \? \(fallbackPoster \|\| selectedPoster\)/);

  assert.match(resolver, /name: selectedAnimation/);
  assert.match(resolver, /const fallbackFull = String\(entry\?\.webmPreview/);
  assert.match(resolver, /selected\?\.previewFrameCount \?\? entry\?\.previewFrameCount/);
  assert.match(resolver, /selected\?\.videoFrameCount \?\? entry\?\.videoFrameCount/);
  assert.match(resolver, /const hasAcceptedFrameCount = Number\.isFinite\(frameCountValue\) &&/);
  assert.match(resolver, /const hasAcceptedDuration = duration >= 0\.5/);
  assert.match(resolver, /const shortClip = !hasAcceptedDuration \|\| !hasAcceptedFrameCount/);
  assert.match(resolver, /url: shortClip \? '' : \(selectedUrl \|\| fallbackFull\)/);
  assert.match(resolver, /lowUrl: shortClip \? '' : \(selectedLowUrl \|\| fallbackLow \|\| selectedUrl \|\| fallbackFull\)/);
  assert.ok(resolver.indexOf('selectedUrl || fallbackFull') > resolver.indexOf('const selectedUrl'));
  assert.match(resolver, /lowUrl: shortClip/);
  assert.doesNotMatch(resolver, /for \(const a of animations\)/);
  assert.doesNotMatch(resolver, /candidates\.find|animations\.find/);
  assert.match(resolver, /isFallback: !hasAnimationPreview/);
  const playerUrl = section(preview, 'function playerUrlForEntry(', 'function archiveUrlForEntry(');
  assert.match(playerUrl, /const animation = typeof entry\?\.defaultAnimation === 'string' \? entry\.defaultAnimation : ''/);
  assert.doesNotMatch(playerUrl, /previewAnimation/);
  const metadata = section(preview, 'function videoMetadataForEntry(', 'function ');
  assert.match(metadata, /const contentUrl = target\.url \? entryVideoAsset\(target\.url, entry, 'webm'\) : ''/);
  assert.match(metadata, /previewAnimation: target\.name/);
});

test('player selects exact requested animations without requiring a version-specific findAnimation wrapper', () => {
  const playback = section(preview, 'function playAnimationEntry(name)', 'function togglePlayback()');
  assert.doesNotMatch(playback, /skeleton\.data\.findAnimation\(/);
  assert.match(playback, /player\.setAnimation\(name, loopEnabled\.value\)/);
  assert.match(playback, /dataset\.previewAnimation = name/);
  assert.match(playback, /player\.animationState\?\.getCurrent\?\.\(0\)/);
  assert.match(playback, /if \(entry\) \{/);
  assert.doesNotMatch(playback, /if \(!entry\)/);
  assert.doesNotMatch(playback, /names\[0\]|animations\[0\]|filteredNames\[0\]/);
  const player = section(preview, 'function markPreviewBlocked(code, detail = "")', 'function renderAnimationList()');
  assert.match(player, /animation: requestedAnimation/);
  assert.match(player, /names\.includes\(selectedAnimation\)/);
  assert.match(player, /SELECTED_SPINE_ANIMATION_UNAVAILABLE/);
  assert.doesNotMatch(preview, /syncScenario|scenarioState|playNextScenarioStep|isScenarioStep/);
});

test('player startup never replaces the requested track with the first runtime track', () => {
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  assert.ok(startup.includes('const requestedAnimation = activeAnimation.name'));
  assert.ok(startup.includes('...(requestedAnimation ? { animation: requestedAnimation } : {})'));
  const missingTrackGuard = startup.indexOf('if (selectedAnimation && names.length && !names.includes(selectedAnimation))');
  const blocked = startup.indexOf('markPreviewBlocked("SELECTED_SPINE_ANIMATION_UNAVAILABLE")', missingTrackGuard);
  const blockedReturn = startup.indexOf('return;', blocked);
  const playback = startup.indexOf('playActiveAnimationFromStart()', blockedReturn);
  assert.ok(missingTrackGuard >= 0 && blocked > missingTrackGuard && blockedReturn > blocked && playback > blockedReturn,
    'missing requested tracks must be blocked before playback starts');
  assert.doesNotMatch(startup, /(?:names|animations|filteredNames)\s*\[\s*0\s*\]/);
});

test('URL-selected animations are resolved across all skeleton sets before blocking', () => {
  assert.match(preview, /const attemptedAnimationSets = new Set\(\)/);
  assert.match(preview, /attemptedAnimationSets\.add\(animationSetKey\(activeSet\.value\)\)/);
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  assert.match(startup, /const nextSet = sets\.find\(\(set\) => !attemptedAnimationSets\.has\(animationSetKey\(set\)\)\)/);
  assert.match(startup, /activeSet\.value = nextSet/);
  assert.match(startup, /createPlayer\(\)/);
  assert.match(startup, /attemptedAnimationSets\.clear\(\)/);
});

test('player does not pass an empty or incomplete selectable-animation list to Spine Player', () => {
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  assert.match(startup, /const playerSet = \{ \.\.\.activeSet\.value \}/);
  assert.match(startup, /if \(requestedAnimation\) \{/);
  assert.match(startup, /new Set\(\[\.\.\.indexedAnimations, requestedAnimation\]\)/);
  assert.match(startup, /delete playerSet\.animation/);
  assert.match(startup, /delete playerSet\.animations/);
  assert.match(startup, /\.\.\.playerSet,/);
  assert.match(startup, /names\.includes\(selectedAnimation\)/,
    'the loaded skeleton remains the source of truth for whether the track exists');
});

test('viewport healing measures only the selected animation', () => {
  const refit = section(preview, 'function refitToContent(', 'function measuredAnimationBounds(');
  const measured = section(preview, 'function measuredAnimationBounds(', 'let healAttempts');
  assert.match(refit, /const active = typeof activeAnimation\.name === 'string' \? activeAnimation\.name : ''/);
  assert.match(refit, /if \(!active \|\| !names\.includes\(active\)\) return false/);
  assert.doesNotMatch(refit, /names\[0\]/);
  assert.match(measured, /findAnimation\(animationName\)/);
  assert.match(measured, /if \(!animationName\) return null/);
  assert.doesNotMatch(measured, /animations\[0\]/);
});

test('loading video is hidden and can play only when it names the selected animation', () => {
  assert.match(preview, /preload="none" hidden data-animation=/);
  assert.match(preview, /video\.dataset\.animation !== activeAnimation\.name/);
  assert.doesNotMatch(preview, /preview-loading-video[^\n]*autoplay/);
});

test('archive cards use the exact recorded preview animation or indexed default and its media pair', () => {
  const feed = section(archive, 'function archiveFeedEntry(', 'function lightweightCardHtml(');
  assert.match(feed, /selectedAnimation = archivePreviewAnimationName\(entry\)/);
  assert.match(feed, /selectedPreview = selectedAnimation \? selectedAnimationVideo\(entry, selectedAnimation\) : null/);
  assert.match(feed, /video: selected\?\.video \|\| ''/);
  assert.match(feed, /isGeneratedWebmUrl\(candidate\.video, entry\)/);
  assert.match(feed, /isGeneratedWebpPosterUrl\(candidate\.poster, entry\)/);
  const selected = section(archive, 'function selectedAnimationVideo(', 'function safeAsset(');
  assert.match(selected, /allAnimationPreviews/);
  assert.match(selected, /previewAnimation/);
  assert.match(selected, /defaultAnimation/);
  assert.match(selected, /const name = previewAnimation\.trim\(\) \? previewAnimation : \(defaultAnimation\.trim\(\) \? defaultAnimation : inferredAnimation\)/);
  assert.match(selected, /const isDefaultTrack = Boolean\(name\.trim\(\) && defaultAnimation\.trim\(\) && name === defaultAnimation\)/);
  assert.match(selected, /const isPreviewTrack = Boolean\(name\.trim\(\) && previewAnimation\.trim\(\) && name === previewAnimation\)/);
  // The renderer-recorded preview track may differ from the player default.
  assert.match(selected, /const useRootSource = isDefaultTrack \|\| isPreviewTrack \|\| isUniqueInferredTrack/);
  assert.match(selected, /const defaultSource = useRootSource \? \{/);
  assert.match(selected, /poster: defaultSource\?\.poster \|\| animationSource\.poster/);
  assert.match(selected, /full: defaultSource\?\.full \|\| animationSource\.full/);
  assert.match(selected, /const isPreviewTrack = Boolean\(name\.trim\(\) && previewAnimation\.trim\(\) && name === previewAnimation\)/);
  assert.match(selected, /const useRootSource = isDefaultTrack \|\| isPreviewTrack \|\| isUniqueInferredTrack/);
  assert.match(selected, /const defaultSource = useRootSource \? \{/);
  assert.match(selected, /entry\?\.webmPreviewMedium/);
  assert.match(selected, /entry\?\.webpPosterLow/);
  assert.doesNotMatch(selected, /const isDefaultTrack = Boolean\(name\.trim\(\) && defaultAnimation\.trim\(\) && name !== defaultAnimation\)/);
  const home = section(archive, 'function homepageFeedEntries(', 'function mergeArchiveEntries(');
  assert.match(home, /entryVideoLowSrc\(origin, entry\)/);
  assert.match(home, /previewAnimation: selectedPreview\.name/);
  assert.doesNotMatch(home, /entryVideoAsset\(entry\?\.webmPreview/);
});

test('video watch and owner-library previews use only the selected default clip', () => {
  const videoPage = section(preview, 'function createVideoFallbackHtml(', 'function ');
  assert.match(videoPage, /const target = resolvePreviewTarget\(entry, origin\)/);
  assert.match(videoPage, /const video = target\.url \? entryVideoAsset\(target\.url, entry, 'webm'\) : ''/);
  assert.match(preview, /webmPreviewFull: target\.url \? entryVideoAsset\(target\.url, item, 'webm'\) : ''/);
  const owner = section(preview, 'const lowWebm = target.lowUrl', 'return {');
  assert.match(owner, /target\.lowUrl/);
  assert.doesNotMatch(owner, /item\?\.webmPreviewLow/);
  assert.match(preview, /previewAnimation: target\.name \|\| ''/);
});

test('indexed animation names remain byte-for-byte exact in URLs, media lookup and viewport refit', () => {
  const playerUrl = section(preview, 'function playerUrlForEntry(', 'function archiveUrlForEntry(');
  assert.match(playerUrl, /const animation = typeof entry\?\.defaultAnimation === 'string' \? entry\.defaultAnimation : ''/);
  assert.match(playerUrl, /animation\.trim\(\) \?/);
  assert.match(playerUrl, /encodeURIComponent\(animation\)/);

  const archiveUrl = section(archive, 'function previewUrl(', 'function archiveItemUrl(');
  assert.match(archiveUrl, /const previewAnimation = typeof entry\?\.previewAnimation === 'string' \? entry\.previewAnimation : ''/);
  assert.match(archiveUrl, /const defaultAnimation = typeof entry\?\.defaultAnimation === 'string' \? entry\.defaultAnimation : ''/);
  assert.match(archiveUrl, /const animation = previewAnimation\.trim\(\) \? previewAnimation : defaultAnimation/);
  assert.match(archiveUrl, /animation\.trim\(\) \?/);
  assert.match(archiveUrl, /encodeURIComponent\(animation\)/);

  const selected = section(archive, 'function selectedAnimationVideo(', 'function safeAsset(');
  assert.match(selected, /const name = previewAnimation\.trim\(\) \? previewAnimation : \(defaultAnimation\.trim\(\) \? defaultAnimation : inferredAnimation\)/);
  assert.match(selected, /previews\[name\]/);
  assert.doesNotMatch(selected, /String\(entry\?\.defaultAnimation \|\| ''\)\.trim\(\)/);
});

test('binary skeletons use the indexed animation list when server-side JSON parsing is unavailable', () => {
  const dynamic = section(preview, 'const runtimeAnimationNames = animationNamesFromJson(skeletonJson);', "const defaultAnimation = typeof entry?.defaultAnimation === 'string' ? entry.defaultAnimation : '';");
  assert.match(dynamic, /Array\.isArray\(entry\?\.animations\)/);
  assert.match(dynamic, /skeleton\.name\.toLowerCase\(\)\.endsWith\('\.skel'\)/);
  assert.match(dynamic, /runtimeAnimationNames\.length\s*\?\s*runtimeAnimationNames/);
  assert.match(dynamic, /indexedAnimationNames/);
  assert.match(preview, /const defaultAnimation = typeof entry\?\.defaultAnimation === 'string' \? entry\.defaultAnimation : ''/);
});

test('missing index default loads the verified skeleton and exposes its runtime animation list', () => {
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  assert.doesNotMatch(startup, /if \(!activeAnimation\.name\)/);
  assert.match(startup, /if \(selectedAnimation && names\.length && !names\.includes\(selectedAnimation\)\)/);
  assert.match(startup, /requestedAnimation \? \{ animation: requestedAnimation \} : \{\}/);
  assert.match(startup, /if \(requestedAnimation\) \{[\s\S]*playActiveAnimationFromStart\(\)/);
  const playback = section(preview, 'function playActiveAnimationFromStart()', 'function togglePlayback()');
  assert.match(playback, /if \(!activeAnimation\.name\) return false/);
  assert.match(playback, /if \(!playerReady\) return true/);
  assert.match(playback, /if \(!player\) return false/);
});

test('stale indexed default is recoverable but an explicit missing URL selection stays blocked', () => {
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  const mismatch = startup.indexOf('if (selectedAnimation && names.length && !names.includes(selectedAnimation))');
  const recovery = startup.indexOf('if (!queryValue("animation"))', mismatch);
  const blocked = startup.indexOf('markPreviewBlocked("SELECTED_SPINE_ANIMATION_UNAVAILABLE")', mismatch);
  assert.ok(mismatch >= 0 && recovery > mismatch && blocked > recovery);
  assert.match(startup.slice(recovery, blocked), /activeAnimation\.name = ""/);
  assert.match(startup.slice(recovery, blocked), /renderAnimationList\(\)/);
});

test('Spine Player 3.8 void setAnimation return is accepted without a public TrackEntry', () => {
  const playback = section(preview, 'function playAnimationEntry(name)', 'function playActiveAnimationFromStart()');
  assert.match(playback, /setResult = player\.setAnimation\(name, loopEnabled\.value\)/);
  assert.match(playback, /const entry = setResult \|\| player\.animationState\?\.getCurrent\?\.\(0\)/);
  assert.match(playback, /if \(entry\) \{/);
  assert.doesNotMatch(playback, /if \(!entry\)/);
  assert.match(playback, /entry\.listener =/);
});

test('missing default does not pass empty animation strings or silently select the first track', () => {
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  assert.match(startup, /if \(requestedAnimation\) \{[\s\S]*playerSet\.animation = requestedAnimation/);
  assert.match(startup, /else \{[\s\S]*delete playerSet\.animation;[\s\S]*delete playerSet\.animations/);
  assert.match(startup, /\.\.\.\(requestedAnimation \? \{ animation: requestedAnimation \} : \{\}\)/);
});

test('known-bad Spine 3.8.75 exports are identified before runtime initialization', () => {
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  assert.match(startup, /const skeletonVersion = String\(activeSet\.value\.skeletonVersion \|\| ""\)/);
  assert.match(startup, /if \(skeletonVersion === "3\.8\.75"\)/);
  assert.match(startup, /markPreviewBlocked\("UNSUPPORTED_SPINE_3_8_75"\)/);
  assert.match(preview, /Re-export the original Spine project with Spine 3\.8\.99/);
});

test('empty animation names are guarded before Spine 4.3 findAnimation viewport measurement', () => {
  const measured = section(preview, 'function measuredAnimationBounds(', 'let healAttempts');
  assert.match(measured, /const animationName = typeof activeAnimation\.name === "string" \? activeAnimation\.name\.trim\(\) : ""/);
  assert.match(measured, /if \(!animationName\) return null/);
  assert.match(measured, /findAnimation\(animationName\)/);
  assert.doesNotMatch(measured, /findAnimation\(activeAnimation\.name\)/);
});

test('binary and Unity-wrapped skeletons use the matching JSON or binary runtime URL', () => {
  const loader = section(preview, 'let skeletonJson = null;', 'const runtimeAnimationNames = animationNamesFromJson(skeletonJson);');
  assert.match(loader, /let skeletonIsBinary = \/\\.\(\?:skel\|bytes\)\$\/i\.test\(skeleton\.name\)/);
  assert.match(loader, /const skeletonHead = await githubFileHead\(settings, skeleton\.path, 256\)/);
  assert.match(loader, /const unityVersion = spineUnityTextAssetVersionFromBase64\(skeletonHead\)/);
  assert.ok(loader.includes('const binaryInfo = unityVersion'));
  assert.ok(loader.includes(': spineBinaryInfoFromBase64(skeletonHead);'));
  assert.ok(loader.includes('skeletonBinaryEncodingRepair = !unityVersion && binaryInfo.repaired;'));
  assert.ok(preview.includes('normalizeSpineBinaryEncoding(sourceBytes, { allowTruncatedTail: true })'));
  assert.ok(preview.includes("...(skeletonBinaryEncodingRepair ? ['spine-binary-utf8-latin1-repair-v1'] : []),"));
  assert.match(loader, /skeletonIsUnityTextAsset = Boolean\(unityVersion\)/);
  assert.match(preview, /skeletonIsBinary && !needsSpine37BinaryConversion && !needsUnityTextAssetExtraction \? \{ skelUrl: skeletonUrl \} : \{ jsonUrl: skeletonUrl \}/);
});

test('automatic animation sentinel resolves to a real runtime track after load', () => {
  const success = section(preview, 'success: (loadedPlayer) =>', 'error: (_player, reason)');
  assert.match(success, /queryValue\("animation"\) === "__SPINE_AUTO__"/);
  assert.match(success, /activeAnimation\.name = choosePreviewAnimation\(names, "__SPINE_AUTO__", activeSet\.value\?\.animation \|\| ""\)/);
});

test('animation selections made during loading are queued until the Spine Player success callback', () => {
  const playback = section(preview, 'function playAnimationEntry(name)', 'function togglePlayback()');
  assert.match(playback, /if \(!playerReady\) return true/);
  const start = section(preview, 'function playActiveAnimationFromStart()', 'function togglePlayback()');
  assert.match(start, /if \(!playerReady\) return true/);
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  assert.match(startup, /playerReady = false/);
  const success = section(preview, 'success: (loadedPlayer) =>', 'error: (_player, reason)');
  assert.match(success, /playerReady = true/);
  assert.match(success, /const selectedAnimation = activeAnimation\.name \|\| requestedAnimation/);
  assert.match(success, /if \(selectedAnimation\)/);
  const error = section(preview, 'error: (_player, reason) =>', '});\n        } catch');
  assert.match(error, /playerReady = false/);
});

test('legacy Spine Player wrappers fall back to indexed animation names when skeleton.data is not public', () => {
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  assert.ok(startup.includes('const runtimeAnimationData = loadedPlayer?.skeleton?.data?.animations;'));
  assert.ok(startup.includes('const runtimeNames = Array.isArray(runtimeAnimationData)'));
  assert.match(startup, /const indexedNames = Array\.isArray\(activeSet\.value\?\.animations\)/);
  assert.match(startup, /const names = runtimeNames\.length \? runtimeNames : indexedNames/);
  assert.match(startup, /if \(selectedAnimation && names\.length && !names\.includes\(selectedAnimation\)\)/);
});

test('missing default animation uses an explicit safe viewport for Spine 4.1 setup pose', () => {
  assert.match(preview, /viewport: requestedAnimation\s*\? measuredViewport\(activeSet\.value\)\s*:\s*\{ \.\.\.measuredViewport\(activeSet\.value\), x: -4096, y: -4096, width: 8192, height: 8192 \}/);
});

test('preview builds Spine set file lists from the indexed file manifest when GitHub directory listing is throttled', () => {
  const discovery = section(preview, 'async function findSpineSetDirectories(', '// Download buttons');
  assert.match(discovery, /Array\.isArray\(indexedEntry\?\.files\)/);
  assert.match(discovery, /descendantTextures/);
  assert.match(discovery, /path: joinRepoPath\(uploadPath, filePath\)/);
  const dynamic = section(preview, 'async function createDynamicPreview(', '// Finds the folder of a work by id');
  assert.match(dynamic, /findSpineSetDirectories\(settings, uploadPath, 3, entry\)/);
  assert.match(dynamic, /Array\.isArray\(directory\.items\) \? directory\.items : await githubList/);
});

test('Spine version preflight embeds and calls the shared fail-closed source gate', () => {
  assert.ok(preview.includes('const isSupportedSpinePlayerSource = ${isSupportedSpinePlayerSource.toString()};'));
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  assert.ok(startup.includes('if (!isSupportedSpinePlayerSource('));
  assert.ok(startup.includes('activeSet.value.runtimeVersionOverride'));
  assert.ok(startup.includes('activeSet.value.jsonUrl'));
});

test('Spine 3.7 binary is explicitly blocked before loading an incompatible runtime', () => {
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  assert.ok(startup.includes('UNSUPPORTED_SPINE_3_7_BINARY'));
  assert.ok(startup.includes('Boolean(activeSet.value.skelUrl)'));
  assert.match(preview, /Spine 3\.7 binary/);
  assert.match(preview, /Re-export the same project as JSON using Spine Editor 3\.7/);
});

const browserWorkflow = fs.readFileSync(new URL('../.github/workflows/spine-link-browser-smoke.yml', import.meta.url), 'utf8');
const archiveLiveWorkflow = fs.readFileSync(new URL('../.github/workflows/archive-live-speed.yml', import.meta.url), 'utf8');

test('preview lookup always searches established shards when root listings are truncated', () => {
  const lookup = section(preview, 'async function libraryCollectionPaths(', 'async function githubText(');
  assert.ok(lookup.includes("'library_02'") && lookup.includes("'library_01'"));
});

test('production Chromium gate verifies the upstream Vercel deployment job', () => {
  assert.match(browserWorkflow, /actions\/runs\/\$SOURCE_RUN_ID\/jobs\?per_page=100/);
  assert.match(browserWorkflow, /\.name == "Deploy to Vercel" and \.conclusion == "success"/);
  assert.match(browserWorkflow, /commits\/\$DEPLOY_SHA\/status/);
  assert.match(browserWorkflow, /\.context == "Vercel" and \.state == "success"/);
  assert.match(browserWorkflow, /WORKFLOW_FILE: spine-link-browser-smoke\.yml/);
  assert.match(browserWorkflow, /SMOKE_JOB_NAME: chromium/);
  assert.match(browserWorkflow, /prior_success/);
  assert.match(browserWorkflow, /VERIFIED_PRODUCTION_DEPLOY=/);
  assert.match(archiveLiveWorkflow, /\.name == "Deploy to Vercel" and \.conclusion == "success"/);
  assert.match(archiveLiveWorkflow, /commits\/\$DEPLOY_SHA\/status/);
  assert.match(archiveLiveWorkflow, /WORKFLOW_FILE: archive-live-speed\.yml/);
  assert.match(archiveLiveWorkflow, /SMOKE_JOB_NAME: chromium/);
  assert.match(archiveLiveWorkflow, /prior_success/);
});

test('production Chromium smoke performs real playback checks for Spine 3.7 through 4.3', () => {
  for (const id of [
    'castle_upgrade-2026-11-19T07-33-26-823Z',
    '276-Spine-2014--2026-10-24T21-46-51-258Z',
    'wolf-2026-11-20T05-12-56-813Z',
    'dryad-2026-09-30T21-54-03-321Z',
    'sabrinaBedSide-2026-11-20T07-06-45-002Z',
  ]) assert.ok(browserWorkflow.includes(id), `missing live runtime fixture: ${id}`);
  assert.match(browserWorkflow, /beforeSelection\.status, 'ready'/);
  assert.match(browserWorkflow, /info\.status, 'ready'/);
  assert.match(browserWorkflow, /info\.animation, 'blow_loop_landscape'/);
  assert.match(browserWorkflow, /const url = site \+ '\/p\/wolf-2026-11-20T05-12-56-813Z\?animation=blow_loop_landscape'/);
  assert.doesNotMatch(browserWorkflow, /spine-link-e2e-2026-11-14T09-30-30-139Z|l3_socks-2026-10-14T14-46-08-978Z/);
  assert.match(browserWorkflow, /dataset\.previewAnimation === name/);
  assert.match(browserWorkflow, /async function gotoWithRetry/);
  assert.match(browserWorkflow, /attempt < 6/);
  assert.match(browserWorkflow, /Math\.min\(8000, 1000 \* \(2 \*\* attempt\)\)/);
  assert.match(browserWorkflow, /response\?\.status\(\) === 200/);
  assert.match(browserWorkflow, /SPINE ASSET DIAGNOSTIC/);
  assert.match(browserWorkflow, /Failed to load resource:\.\*status of 404/);
  assert.match(browserWorkflow, /PASS CONVERTED SPINE 3\.8\.75 -> 4\.3\.26/);
  assert.ok(browserWorkflow.includes('run: node tests/spine37-binary-preview.e2e.mjs'));
  assert.match(browserWorkflow, /converted\.animations\.length, 11/);
  assert.match(browserWorkflow, /converted\.animation, 'idle'/);
  assert.match(browserWorkflow, /missingSlotBones/);
  assert.match(browserWorkflow, /createHash\('sha256'\)/);
  assert.doesNotMatch(browserWorkflow, /SPINE_3_8_75_IN_MEMORY_COMPATIBILITY_PROOF|UNSUPPORTED_SPINE_3_8_75/);
});

test('Spine 4.2 and 4.3 versioned JSON URLs use exact immutable asset mappings', () => {
  const startup = section(preview, 'async function createPlayer()', 'function renderAnimationList()');
  assert.match(startup, /const isSpine42Or43 =/);
  assert.match(startup, /skeletonSource\.split\(\/\[\?\#\]\/\, 1\)\[0\]/);
  assert.match(startup, /playerOptions\.jsonUrl = skeletonPath/);
  assert.match(startup, /playerOptions\.atlas = atlasPath/);
  assert.match(startup, /rawDataURIs\[skeletonPath\] = skeletonSource/);
  assert.match(startup, /playerOptions\.skeleton = skeletonPath/);
  assert.match(startup, /rawDataURIs\[skeletonPath\] = skeletonSource/);
  assert.match(startup, /rawDataURIs\[atlasPath\] = atlasSource/);
  assert.match(startup, /rawDataURIs\[textureName\] = textureSource/);
  assert.match(startup, /playerOptions\.rawDataURIs = rawDataURIs/);
  assert.match(startup, /Spine 4\.2's Downloader treats data:application\/json as a URL/);
});


test('Spine 4.0-4.3 runtime loader uses exact pinned package versions', () => {
  assert.match(preview, /pinnedVersions = \{"4\.0":"4\.0\.31","4\.1":"4\.1\.56","4\.2":"4\.2\.120","4\.3":"4\.3\.13"\}/);
  assert.match(preview, /cdn\.jsdelivr\.net\/npm\/@esotericsoftware\/spine-player@/);
  assert.doesNotMatch(preview, /unpkg\.com\/@esotericsoftware\/spine-player@\s*\+\s*runtime\s*\+\s*"\.\*\/dist/);
});

test('archive cards do not claim zero animations when index metadata is unavailable', () => {
  const feed = section(archive, 'function archiveFeedEntry(', 'function lightweightCardHtml(');
  assert.match(feed, /animations: Array\.isArray\(entry\?\.animations\) && entry\.animations\.length > 0 \? entry\.animations\.length : null/);
  const card = section(archive, 'function lightweightCardHtml(', 'function imageSizeFromBuffer(');
  assert.match(card, /item\.animations > 0/);
  assert.match(card, /Open player for animations/);
  const detail = section(archive, 'function archiveItemHtml(', 'function archiveVideoHtml(');
  assert.match(detail, /Open player to view animations/);
  assert.match(detail, /animation options listed in the interactive player/);
});

const upload = fs.readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
test('upload export dispatches unindexed animations for runtime-safe selection', () => {
  const dispatch = section(upload, 'async function dispatchSpineExportWebm(', 'export function publicLibraryEntry(');
  assert.ok(dispatch.includes("const defaultAnimation = typeof entry?.defaultAnimation === 'string' ? entry.defaultAnimation : '';"));
  assert.ok(dispatch.includes("animation: defaultAnimation.trim() ? defaultAnimation : '__SPINE_AUTO__',"));
  assert.ok(dispatch.includes('validates visible'));
  assert.ok(!dispatch.includes('missing-explicit-default-animation'));
  assert.ok(!dispatch.includes('entry?.animations[0]'));
});

test('per-animation WebM frame counts follow the archive motion-acceptance contract', () => {
  const resolver = section(preview, 'function resolvePreviewTarget(entry', '// Compact download picker');
  assert.match(resolver, /selected\?\.previewFrameCount \?\? entry\?\.previewFrameCount/);
  assert.match(resolver, /selected\?\.videoFrameCount \?\? entry\?\.videoFrameCount/);
  assert.match(resolver, /const hasAcceptedFrameCount = Number\.isFinite\(frameCountValue\) &&/);
  assert.match(resolver, /const hasAcceptedDuration = duration >= 0\.5/);
  const workflow = fs.readFileSync(new URL('../.github/workflows/spine-export-full.yml', import.meta.url), 'utf8');
  assert.match(workflow, /ffprobe[\s\S]*nb_read_frames/);
  assert.match(workflow, /previewFrameCount/);
  assert.match(workflow, /allAnimPreviews\[animName\]\.previewFrameCount/);
  assert.match(app, /allAnimationPreviews\?: Record<string, \{[\s\S]*previewFrameCount\?: number/);
});


test('binary Spine previews select the first populated runtime skin when the index has no skin', () => {
  const success = section(preview, 'success: (loadedPlayer) =>', 'error: (_player, reason)');
  assert.match(success, /const runtimeSkins = loadedPlayer\?\.skeleton\?\.data\?\.skins/);
  assert.match(success, /activeSet\.value\?\.skin/);
  assert.match(success, /skin\?\.attachments/);
  assert.match(success, /loadedPlayer\.skeleton\.setSkin\(visibleSkin\)/);
  assert.match(success, /loadedPlayer\.skeleton\.setSlotsToSetupPose\?\.\(\)/);
});


test('production Chromium smoke exercises the exact Spine 4.1.11 binary skin-fallback project', () => {
  assert.match(browserWorkflow, /label:'Spine 4\.1\.11 binary populated-skin fallback', id:'Spine-animation-2026-11-18T16-53-44-355Z'/);
  assert.match(browserWorkflow, /sample\.expectPopulatedSkin/);
  assert.match(browserWorkflow, /previewSkinFallback/);
  assert.match(browserWorkflow, /sample\.animation === '__SPINE_AUTO__'/);
});


const binarySkinSmoke = fs.readFileSync(new URL('./spine411-populated-skin-preview.e2e.mjs', import.meta.url), 'utf8');
test('production Chromium independently runs the blocked Spine 4.1.11 binary skin-fallback check', () => {
  assert.match(browserWorkflow, /name: Verify blocked Spine 4\\.1\\.11 binary skin fallback[\\s\\S]*?if: always\\(\\)[\\s\\S]*?node tests\\/spine411-populated-skin-preview\\.e2e\\.mjs/);
  assert.match(binarySkinSmoke, /dataset\\.previewSkinFallback/);
  assert.match(binarySkinSmoke, /assert\\.notEqual\\(hashA, hashB/);
});
