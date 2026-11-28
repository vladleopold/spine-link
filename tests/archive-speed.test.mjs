import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import handler from '../api/github-archive.js';

function response() {
  return {
    headers:{},code:200,body:null,
    setHeader(k,v){this.headers[k.toLowerCase()]=v;return this;},
    status(v){this.code=v;return this;},
    send(v){this.body=v;return this;},
    json(v){this.body=v;return this;},
    end(){return this;},
  };
}
const entries=Array.from({length:80},(_,i)=>({
  id:'card-'+String(i).padStart(3,'0'),
  uploadedAt:new Date(Date.UTC(2026,0,1,0,i)).toISOString(),
  title:'Card '+i,
  previewPath:'library_02/card-'+i,
  skeleton:'skeleton-'+i+'.skel',
  webmPreview:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview.webm',
  webmPreviewMedium:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview-medium.webm',
  webmPreviewLow:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview-low.webm',
  webpPosterLow:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview-low.webp',
  webpPosterMedium:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview-medium.webp',
  thumbnailPoster:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview.webp',
  webmStatus:'ready',previewStatus:'ready',
  animations:['walk'],
  defaultAnimation:'walk',
  allAnimationPreviews:{walk:{
    webmPreview:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview.webm',
    webmPreviewMedium:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview-medium.webm',
    webmPreviewLow:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview-low.webm',
    webpPoster:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview.webp',
    webpPosterMedium:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview-medium.webp',
    webpPosterLow:'https://spine-link.vercel.app/assets/library_02/card-'+i+'/preview-low.webp',
    previewDuration:2.5,
  }},
  previewWidth:960,previewHeight:720,
}));
const originalFetch=globalThis.fetch;
const originalToken=process.env.GITHUB_TOKEN;
const originalBranch=process.env.GITHUB_BRANCH;
function stubFetch(log, sourceEntries=entries){
  return async input=>{
    const url=String(input);log.push(url);
    const json=value=>({ok:true,status:200,json:async()=>value});
    const text=value=>({ok:true,status:200,text:async()=>value});
    if(url.includes('/contents/?ref=')) return json([
      {type:'dir',name:'library'},
      {type:'dir',name:'library_02'},
    ]);
    if(url.includes('/contents/library_02/index.json?'))return json({
      encoding:'base64',content:Buffer.from(JSON.stringify(sourceEntries)).toString('base64'),
    });
    // Missing collection indexes are a normal GitHub 404. The production
    // cache then tries raw.githubusercontent.com; model that request explicitly
    // instead of turning an expected missing file into a test-only exception.
    if(url.includes('/contents/library/index.json?'))return {ok:false,status:404};
    if(url.includes('/contents/library_01/index.json?'))return {ok:false,status:404};
    if(url.includes('/contents/library/'))return {ok:false,status:404};
    if(url.startsWith('https://raw.githubusercontent.com/vladleopold/spine/')) {
      if(url.includes('/library_02/index.json'))return text(JSON.stringify(sourceEntries));
      if(url.endsWith('/archive-exclusions.json'))return text(JSON.stringify({rules:[],allow:[]}));
      if(url.endsWith('/metrics.json'))return text('{}');
      if(url.endsWith('/censorship.json'))return text(JSON.stringify({blocked:[],allowed:[]}));
      return {ok:false,status:404,text:async()=>''};
    }
    throw Error('Unexpected GitHub request '+url);
  };
}
test('archive feed paginates without probing every media card, caches public responses',async()=>{
  const log=[];
  globalThis.fetch=stubFetch(log);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{feed:'archive',offset:'12',limit:'12'}},res);
    assert.equal(res.code,200);
    assert.equal(res.body.entries.length,12);
    assert.equal(res.body.hasMore,true);
    assert.match(res.headers['cache-control'],/max-age/);
    assert.ok(!/no-store/.test(res.headers['cache-control']));
    // One root collection listing + three collection indexes + one legacy recovery index + three metadata files.
    assert.ok(log.length <= 10,'unexpected GitHub request fanout: '+log.length);
    assert.ok(log.every(u=>!u.includes('/card-')),'card asset metadata lookup on feed');
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN=originalToken;
  }
});

test('source textures and guessed posters never unlock archive WebM or render a fallback',async()=>{
  const source=[{
    ...entries[0],
    previewPath:'library_02/card-000',
    files:['texture.png','texture.webp'],
    webpPosterLow:'',
    webpPosterMedium:'data:image/webp;base64,VEVYVFVSRQ==',
    webpPoster:'https://spine-link.vercel.app/assets/library_02/card-000/texture.webp',
    thumbnailPoster:'https://spine-link.vercel.app/assets/library_02/card-000/texture.png',
    thumbnail:'data:image/webp;base64,VEVYVFVSRQ==',
    webmPreview:'https://spine-link.vercel.app/assets/library_02/card-000/preview.webm',
    webmPreviewMedium:'',
    webmStatus:'ready',previewStatus:'ready',
    allAnimationPreviews:{},
  }];
  const log=[];
  globalThis.fetch=stubFetch(log,source);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-webp-poster-isolation';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{}},res);
    assert.equal(res.code,200);
    const html=String(res.body);
    const card=html.match(/<article class="feed-card"[\s\S]*?<\/article>/)?.[0]||'';
    assert.ok(card,'initial card must be rendered');
    assert.match(card,/data-preview-status="blocked-no-webm-poster"/);
    assert.doesNotMatch(card,/<img|<video|feed-placeholder|Preview unavailable|SPINE|texture\.(?:png|webp)|preview\.webp|data:image\/webp|data-video-src=|data-fallback-src=/,
      'without a matching video/poster pair the card must render no visual substitute');
    assert.ok(html.includes("if(!poster||!poster.complete||poster.naturalWidth<=0)"),
      'WebM must wait for a decoded first-frame poster');
    assert.ok(html.includes('preview-medium|preview-low'),
      'only medium/low generated WebP posters may unlock playback');
    assert.ok(log.length <= 10);
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});

test('legacy root WebM/WebP pairs unlock the exact recorded preview animation or indexed default',async()=>{
  const legacy={
    ...entries[0],
    id:'legacy-root-default',
    previewPath:'library_02/legacy-root-default',
    webmStatus:'ready',previewStatus:'',
    defaultAnimation:'idle',previewAnimation:'',
    allAnimationPreviews:undefined,
    webmPreview:'https://spine-link.vercel.app/assets/library_02/legacy-root-default/preview.webm',
    webmPreviewMedium:'https://spine-link.vercel.app/assets/library_02/legacy-root-default/preview-medium.webm',
    webmPreviewLow:'https://spine-link.vercel.app/assets/library_02/legacy-root-default/preview-low.webm',
    webpPoster:'https://spine-link.vercel.app/assets/library_02/legacy-root-default/preview.webp',
    webpPosterMedium:'https://spine-link.vercel.app/assets/library_02/legacy-root-default/preview-medium.webp',
    webpPosterLow:'https://spine-link.vercel.app/assets/library_02/legacy-root-default/preview-low.webp',
  };
  const recordedPreviewTrack={
    ...legacy,
    id:'legacy-recorded-preview-track',
    previewPath:'library_02/legacy-recorded-preview-track',
    previewAnimation:'walk',
    defaultAnimation:'idle',
    webmPreviewMedium:'https://spine-link.vercel.app/assets/library_02/legacy-recorded-preview-track/preview-medium.webm',
    webpPosterMedium:'https://spine-link.vercel.app/assets/library_02/legacy-recorded-preview-track/preview-medium.webp',
  };
  const log=[];
  globalThis.fetch=stubFetch(log,[legacy,recordedPreviewTrack]);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-legacy-root-default-preview';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{feed:'archive',offset:'0',limit:'12'}},res);
    assert.equal(res.code,200);
    const a=res.body.entries.find(x=>x.id==='legacy-root-default');
    const b=res.body.entries.find(x=>x.id==='legacy-recorded-preview-track');
    assert.match(a.poster,/legacy-root-default\/preview-medium\.webp/);
    assert.match(a.video,/legacy-root-default\/preview-medium\.webm/);
    assert.equal(a.quality,'medium');
    assert.match(b.poster,/legacy-recorded-preview-track\/preview-medium\.webp/,
      'the renderer-recorded previewAnimation may use its root poster even when defaultAnimation differs');
    assert.match(b.video,/legacy-recorded-preview-track\/preview-medium\.webm/,
      'the renderer-recorded previewAnimation may use its root WebM even when defaultAnimation differs');
    assert.equal(b.quality,'medium');
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});

test('medium WebM and WebP remain a paired fallback when low renditions are absent',async()=>{
  const source=[{
    ...entries[0],
    previewPath:'library_02/card-000',
    webpPosterMedium:'https://spine-link.vercel.app/assets/library_02/card-000/preview-medium.webp',
    webpPoster:'https://spine-link.vercel.app/assets/library_02/card-000/preview.webp',
    thumbnailPoster:'https://spine-link.vercel.app/assets/library_02/card-000/texture.webp',
    thumbnail:'https://spine-link.vercel.app/assets/library_02/card-000/texture.webp',
    webmPreview:'https://spine-link.vercel.app/assets/library_02/card-000/preview.webm',
    webmPreviewMedium:'https://spine-link.vercel.app/assets/library_02/card-000/preview-medium.webm',
    webmPreviewLow:'',
    webpPosterLow:'',
    webmStatus:'ready',previewStatus:'ready',
    allAnimationPreviews:{walk:{
      webmPreviewMedium:'https://spine-link.vercel.app/assets/library_02/card-000/preview-medium.webm',
      webmPreviewLow:'',
      webpPosterMedium:'https://spine-link.vercel.app/assets/library_02/card-000/preview-medium.webp',
      webpPosterLow:'',
    }},
  }];
  const log=[];
  globalThis.fetch=stubFetch(log,source);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-webp-poster-ready';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{}},res);
    assert.equal(res.code,200);
    const html=String(res.body);
    const card=html.match(/<article class="feed-card"[\s\S]*?<\/article>/)?.[0]||'';
    assert.match(card,/data-preview-status="poster-pending"/);
    assert.match(card,/src="https:\/\/spine-link\.vercel\.app\/assets\/library_02\/card-000\/preview-medium\.webp/,
      'poster is the medium WebP extracted from the medium video');
    assert.match(card,/data-video-src="https:\/\/spine-link\.vercel\.app\/assets\/library_02\/card-000\/preview-medium\.webm/,
      'video and poster must be the same quality tier');
    assert.doesNotMatch(card,/data-fallback-src=|data-video-fallback=|preview-low\.webm|preview\.webm/,
      'no image/video fallback and no quality mismatch');
    assert.ok(html.includes("card.dataset.previewStatus!=='ready-poster-lazy-video'"));
    assert.ok(log.length <= 10);
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});

test('a generated WebP URL from another work is rejected without a card fallback',async()=>{
  const source=[{
    ...entries[0],
    previewPath:'library_02/card-000',
    webpPosterMedium:'https://spine-link.vercel.app/assets/library_02/other-work/preview-medium.webp',
    webpPosterLow:'',
    webpPoster:'https://spine-link.vercel.app/assets/library_02/other-work/preview.webp',
    thumbnailPoster:'',
    // A source texture keeps the work in the archive index, but is never a preview.
    thumbnail:'https://spine-link.vercel.app/assets/library_02/card-000/texture.png',
    webmPreview:'',
    webmPreviewMedium:'https://spine-link.vercel.app/assets/library_02/card-000/preview-medium.webm',
    webmPreviewLow:'',
    webmStatus:'ready',previewStatus:'ready',
    allAnimationPreviews:{walk:{
      webmPreviewMedium:'https://spine-link.vercel.app/assets/library_02/card-000/preview-medium.webm',
      webpPosterMedium:'https://spine-link.vercel.app/assets/library_02/other-work/preview-medium.webp',
    }},
  }];
  const log=[];
  globalThis.fetch=stubFetch(log,source);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-webp-poster-cross-work';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{feed:'archive',offset:'0',limit:'12'}},res);
    assert.equal(res.code,200);
    assert.equal(res.body.total,1,'the source-texture-backed work must remain in the archive index');
    assert.equal(res.body.entries.length,1);
    assert.equal(res.body.entries[0].poster,'','a poster from a different work must be rejected');
    assert.equal(res.body.entries[0].video,'','the matching WebM cannot play without its own generated poster');
    assert.equal(res.body.entries[0].quality,'');
    assert.doesNotMatch(JSON.stringify(res.body.entries[0]),/other-work|preview-medium\\.(?:webp|webm)/,
      'cross-work poster and unpaired video URLs must never be serialized into the feed');
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});

test('low quality is allowed only as its exact installed WebM/WebP pair',async()=>{
  const source=[{
    ...entries[0],
    previewPath:'library_02/card-000',
    webmPreview:'',webmPreviewMedium:'',
    webpPoster:'',webpPosterMedium:'',
    webmPreviewLow:'https://spine-link.vercel.app/assets/library_02/card-000/preview-low.webm',
    webpPosterLow:'https://spine-link.vercel.app/assets/library_02/card-000/preview-low.webp',
    webmStatus:'ready',previewStatus:'ready',
    allAnimationPreviews:{walk:{
      webmPreviewLow:'https://spine-link.vercel.app/assets/library_02/card-000/preview-low.webm',
      webpPosterLow:'https://spine-link.vercel.app/assets/library_02/card-000/preview-low.webp',
    }},
  }];
  const log=[];
  globalThis.fetch=stubFetch(log,source);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-low-poster-paired';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{}},res);
    assert.equal(res.code,200);
    const html=String(res.body);
    const card=html.match(/<article class="feed-card"[\s\S]*?<\/article>/)?.[0]||'';
    assert.match(card,/data-preview-status="poster-pending"/);
    assert.match(card,/src="https:\/\/spine-link\.vercel\.app\/assets\/library_02\/card-000\/preview-low\.webp/);
    assert.match(card,/data-video-src="https:\/\/spine-link\.vercel\.app\/assets\/library_02\/card-000\/preview-low\.webm/);
    assert.doesNotMatch(card,/preview-medium\.(?:webp|webm)|preview\.webp|data-fallback-src=|data-video-fallback=|feed-placeholder|Preview unavailable|SPINE/,
      'low quality is allowed only as the exact paired original media; no substitute');
    const assetRoute=fs.readFileSync(new URL('../api/github-asset.js',import.meta.url),'utf8');
    assert.match(assetRoute,/const assetPath = path;/,'asset proxy must preserve the exact requested low poster path');
    assert.doesNotMatch(assetRoute,/path\.replace\([^;]*preview\.webp/,'low poster must never be rewritten to another quality');
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});

test('gallery server-HTML puts WebP before any WebM network request',async()=>{
  const log=[];
  globalThis.fetch=stubFetch(log);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{}},res);
    assert.equal(res.code,200);
    const html=String(res.body);
    assert.ok(html.includes('<img src="https://spine-link.vercel.app/assets/library_02/'));
    const firstCardStart=html.indexOf('<article class="feed-card"');
    const firstCardEnd=html.indexOf('</article>',firstCardStart);
    const firstCard=html.slice(firstCardStart,firstCardEnd);
    console.log('FIRST_ARCHIVE_CARD '+firstCard);
    assert.match(firstCard,/\/preview-low\.webp(?:\?|")/,
      'the initial visible card must prefer its smaller low WebP poster');
    assert.match(firstCard,/\/preview-low\.webm(?:\?|")/,
      'the initial card must pair the low poster with its exact low WebM');
    const firstPoster=firstCard.match(/src="([^"]+preview-low\.webp[^"]*)"/)?.[1]||'';
    assert.ok(firstPoster&&html.includes('rel="preload" as="image" href="'+firstPoster+'"'),
      'preload the same small poster used by the first visible card');
    assert.ok(!html.includes('<video src="'), 'eager WebM would block WebP posters');
    assert.ok(html.includes('data-video-src='),'video URL must be deferred on each card');
    assert.ok(html.includes('prefetchNext()'),'next page should be fetched before reaching sentinel');
    const embedded=html.match(/<script type="application\/json" id="archive-next-page">([^<]+)<\/script>/);
    assert.ok(embedded,'First lazy batch must be embedded in server HTML');
    const batch=JSON.parse(embedded[1]);
    assert.equal(batch.entries.length,28,'only the next 28 cards should be embedded to bound initial HTML');
    assert.equal(batch.hasMore,true,'later archive pages must remain available through the paginated API');
    assert.ok(html.includes('const batch=embeddedEntries.slice(start,start+pageSize)'),
      'the first 40 cards must paginate in-memory without waiting for a feed API request');
    assert.ok(html.includes('const embeddedEnd=')&&html.includes('offset<embeddedEnd'),
      'after the bounded embedded batch, later cards must continue through the API');
    assert.ok(batch.entries.every(e=>e.poster&&e.video),'Next batch has WebP poster metadata');
    assert.match(batch.entries[0].poster,/preview-medium\.webp/,'Prefer the medium WebP first-frame poster');
    assert.match(batch.entries[0].video,/preview-medium\.webm/,'Pair the poster with its medium WebM');
    assert.equal(batch.entries[0].posterFallback,undefined,'No image fallback is permitted');
    assert.equal(batch.entries[0].videoFallback,undefined,'No video fallback is permitted');
    assert.ok(batch.entries.every(e=>e.quality==='medium'),'Use medium quality when installed');
    assert.doesNotMatch(html,/data-video-fallback|data-fallback-src|feed-placeholder|Preview unavailable/,'No feed fallback may be emitted');
    assert.ok(html.includes('const warmedPosters=new Map()'),'Keep warmed images alive through pagination');
    assert.ok(html.includes('slice(0,pageSize)'),'Warm all next-page WebP cards before scroll');
    assert.ok(html.includes("video.preload='none'"),'dynamic video should never preload offscreen');
    const section=html.slice(html.indexOf('<script>\n      (() => {')+8,html.indexOf('</script>',html.indexOf('<script>\n      (() => {')));
    assert.doesNotThrow(()=>new Function(section),'gallery client code must parse');
    assert.ok(log.length <= 10,'unexpected excessive index calls');
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN=originalToken;
  }
});


test('first eligible embedded-batch poster is preloaded when initial cards are blocked',async()=>{
  const source=entries.map((entry,index)=>index===67?entry:{
    ...entry,
    webmStatus:'blocked',
    previewStatus:'blocked',
    allAnimationPreviews:{},
  });
  const log=[];
  globalThis.fetch=stubFetch(log,source);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-archive-preload-embedded-batch';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{}},res);
    assert.equal(res.code,200);
    const html=String(res.body);
    const firstCard=html.match(/<article class="feed-card"[\s\S]*?<\/article>/)?.[0]||'';
    assert.ok(firstCard,'first server-rendered card must exist');
    assert.doesNotMatch(firstCard,/<img/,'blocked initial card must not receive a fabricated poster');
    const preload=html.match(/<link rel="preload" as="image" href="([^"]+)"/)?.[1]||'';
    assert.match(preload,/card-67\/preview-medium\.webp/,
      'preload the first genuine same-work poster from the embedded next batch');
    assert.ok(html.includes('id="archive-next-page"'),'embedded batch must remain available for pagination');
    assert.ok(log.length<=10);
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;
    else process.env.GITHUB_BRANCH=originalBranch;
  }
});

test('production deploys are queued instead of cancelled by later workflow_run completions',()=>{
  const workflow=fs.readFileSync(new URL('../.github/workflows/vercel-deploy-and-alias.yml',import.meta.url),'utf8');
  assert.match(workflow,/concurrency:\s*\n\s+group:\s*spine-link-production\s*\n\s+cancel-in-progress:\s*false/,
    'a later skipped/failed workflow_run must not cancel an already validated deployment');
  assert.match(workflow,/github\.event\.workflow_run\.conclusion == 'success' && github\.event\.workflow_run\.head_branch == 'main'/,
    'only successful main-branch CI may deploy');
  assert.match(workflow,/Ensure source has not changed since the successful CI run/,
    'queued deploys must still reject stale tested source');
  assert.match(workflow,/commits\/\$deploy_sha\/status/,
    'deduplication must inspect the exact source commit, not a workflow conclusion');
  assert.match(workflow,/context == "Vercel" and \.state == "success"/,
    'only an explicit successful Vercel production status may deduplicate a commit');
  assert.ok(workflow.indexOf('context == "Vercel"') < workflow.indexOf('latest_failure='),
    'an already-deployed commit must be recognized before applying the 24-hour quota cooldown');
  assert.match(workflow,/name: Record verified production deployment on commit/,
    'a production status may be written only after deploy and production smoke steps pass');
  assert.match(workflow,/statuses:\s*write/,
    'the deploy workflow needs permission to record its verified production status');
  assert.doesNotMatch(workflow,/last_success=.*status=success/,
    'a skipped workflow run must never be mistaken for a production deployment');
});

test('preview sidebar keeps all supporting panels below the animation picker on desktop',()=>{
  const preview=fs.readFileSync(new URL('../api/github-preview.js',import.meta.url),'utf8');
  assert.equal((preview.match(/@media\s*\(max-width:\s*1024px\)/g)||[]).length,0,
    'responsive layout must switch at 1000px, not hide desktop behavior at 1024px');
  assert.match(preview,/@media \(max-width: 1000px\)/);
  assert.match(preview,/#sidebar > #animation-card\s*\{\s*order:\s*1;\s*\}/);
  assert.match(preview,/#sidebar > \.preview-video-card\s*\{\s*order:\s*2;\s*\}/);
  assert.match(preview,/#sidebar > \.animation-download-block\s*\{\s*order:\s*3;\s*\}/);
  assert.match(preview,/#sidebar > #owner-library\s*\{\s*order:\s*4;\s*\}/);
  assert.match(preview,/#sidebar > \.video-watch-panel--below-list\s*\{\s*order:\s*5;\s*\}/);
  assert.match(preview,/#sidebar > \.proof-card\s*\{\s*order:\s*6;\s*\}/);
  
  assert.match(preview,/#sidebar > #set-card,\s*#sidebar > \.note-card\s*\{\s*order:\s*7;\s*\}/);
  assert.match(preview,/@media \(min-width: 1001px\)[\s\S]*#sidebar > #animation-card\s*\{\s*flex:\s*0 0 auto;\s*\}/,
    'the long animation picker must not flex-shrink below the player height');
});


test('archive displays the exact recorded previewAnimation when source defaultAnimation is unset',async()=>{
  const source=[{
    ...entries[0],
    defaultAnimation:'',
    previewAnimation:'walk',
    allAnimationPreviews:entries[0].allAnimationPreviews,
  }];
  const log=[];
  globalThis.fetch=stubFetch(log,source);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-explicit-preview-animation';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{feed:'archive',offset:'0',limit:'12'}},res);
    assert.equal(res.code,200);
    assert.equal(res.body.entries.length,1);
    const item=res.body.entries[0];
    assert.match(item.poster,/preview-medium\.webp(?:\?.*)?$/);
    assert.match(item.video,/preview-medium\.webm(?:\?.*)?$/);
    assert.equal(item.quality,'medium');
    assert.equal(item.sourceWebmStatus,'ready');
    assert.equal(item.sourcePreviewStatus,'ready');
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});

test('archive never substitutes another animation when defaultAnimation is absent or unavailable',async()=>{
  const source=[
    {...entries[0],defaultAnimation:'',animations:['walk','run'],allAnimationPreviews:{...entries[0].allAnimationPreviews,run:{...entries[0].allAnimationPreviews.walk}}},
    {...entries[1],id:'missing-default',previewPath:'library_02/missing-default',defaultAnimation:'missing',allAnimationPreviews:entries[1].allAnimationPreviews},
  ];
  const log=[];
  globalThis.fetch=stubFetch(log,source);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-no-animation-substitution';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{feed:'archive',offset:'0',limit:'12'}},res);
    assert.equal(res.code,200);
    assert.equal(res.body.entries.length,2);
    for(const item of res.body.entries){
      assert.equal(item.poster,'','no other animation may supply a poster');
      assert.equal(item.video,'','no other animation may supply WebM');
      assert.equal(item.quality,'','unselected animation must remain blocked');
    }
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});

test('active library shard preview status supersedes stale recovery-index duplicate',async()=>{
  const id='duplicate-preview-state-2026-11-20T15-00-00-000Z';
  const stale={...entries[0],id,defaultAnimation:'',webmStatus:'',previewStatus:'',allAnimationPreviews:{}};
  const current={...stale,webmStatus:'blocked-missing-animation-selection',previewStatus:'blocked',
    previewBlockedAt:'2026-11-20T16:00:00.000Z'};
  const log=[];
  globalThis.fetch=stubFetch(log,[stale,current]);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-current-preview-state-wins';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{feed:'archive',offset:'0',limit:'1'}},res);
    assert.equal(res.code,200);
    assert.equal(res.body.entries[0].sourceWebmStatus,'blocked-missing-animation-selection');
    assert.equal(res.body.entries[0].sourcePreviewStatus,'blocked');
    assert.equal(res.body.entries[0].video,'','blocked duplicate must not expose stale media');
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});


test('archive feed restores an exact stored animation pair when previewStatus is stale blocked',async()=>{
  const entry={
    ...entries[0],
    id:'stale-blocked-preview',
    previewPath:'library_02/stale-blocked-preview',
    webmStatus:'ready',
    previewStatus:'blocked',
    previewAnimation:'idle',
    defaultAnimation:'idle',
    webmPreview:'',
    webmPreviewMedium:'',
    webmPreviewLow:'',
    webpPoster:'',
    webpPosterMedium:'',
    webpPosterLow:'',
    allAnimationPreviews:{idle:{
      webmPreview:'https://spine-link.vercel.app/assets/library_02/stale-blocked-preview/preview.webm',
      webmPreviewMedium:'https://spine-link.vercel.app/assets/library_02/stale-blocked-preview/preview-medium.webm',
      webmPreviewLow:'https://spine-link.vercel.app/assets/library_02/stale-blocked-preview/preview-low.webm',
      webpPoster:'https://spine-link.vercel.app/assets/library_02/stale-blocked-preview/preview.webp',
      webpPosterMedium:'https://spine-link.vercel.app/assets/library_02/stale-blocked-preview/preview-medium.webp',
      webpPosterLow:'https://spine-link.vercel.app/assets/library_02/stale-blocked-preview/preview-low.webp',
    }},
  };
  const log=[];
  globalThis.fetch=stubFetch(log,[entry]);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-stale-blocked-preview';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{feed:'archive',offset:'0',limit:'12'}},res);
    assert.equal(res.code,200);
    const work=res.body.entries.find(item=>item.id===entry.id);
    assert.ok(work);
    assert.equal(work.sourcePreviewStatus,'blocked','retain the diagnostic source status');
    assert.ok(work.video.includes('/stale-blocked-preview/preview-medium.webm'),
      'an exact stored generated WebM must survive a stale blocked status');
    assert.ok(work.poster.includes('/stale-blocked-preview/preview-medium.webp'),
      'the matching generated poster must be restored as a pair');
    assert.equal(work.quality,'medium');
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});

test('archive feed infers the only source animation when legacy preview selection metadata is absent',async()=>{
  const entry={
    ...entries[0],
    id:'single-track-legacy-preview',
    previewPath:'library_02/single-track-legacy-preview',
    webmStatus:'ready',
    previewStatus:'',
    previewAnimation:'',
    defaultAnimation:'',
    animations:['idle'],
    allAnimationPreviews:{},
    webmPreview:'https://spine-link.vercel.app/assets/library_02/single-track-legacy-preview/preview.webm',
    webmPreviewMedium:'https://spine-link.vercel.app/assets/library_02/single-track-legacy-preview/preview-medium.webm',
    webmPreviewLow:'https://spine-link.vercel.app/assets/library_02/single-track-legacy-preview/preview-low.webm',
    webpPoster:'https://spine-link.vercel.app/assets/library_02/single-track-legacy-preview/preview.webp',
    webpPosterMedium:'https://spine-link.vercel.app/assets/library_02/single-track-legacy-preview/preview-medium.webp',
    webpPosterLow:'https://spine-link.vercel.app/assets/library_02/single-track-legacy-preview/preview-low.webp',
  };
  const log=[];
  globalThis.fetch=stubFetch(log,[entry]);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-single-track-legacy-preview';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{feed:'archive',offset:'0',limit:'12'}},res);
    assert.equal(res.code,200);
    const work=res.body.entries.find(item=>item.id===entry.id);
    assert.ok(work);
    assert.ok(work.video.includes('/single-track-legacy-preview/preview-medium.webm'));
    assert.ok(work.poster.includes('/single-track-legacy-preview/preview-medium.webp'));
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});


test('archive feed accepts exact nested per-animation WebM/WebP renditions and rejects cross-animation pairs',async()=>{
  const id='nested-animation-preview';
  const asset=(index,quality,extension)=>`https://spine-link.vercel.app/assets/library_02/${id}/animations/animation-${index}/${id}-anim-animation-${index}-preview-${quality}.${extension}`;
  const valid={
    ...entries[0],
    id,
    previewPath:`library_02/${id}`,
    defaultAnimation:'idle',
    previewAnimation:'idle',
    animations:['idle'],
    webmStatus:'ready',
    previewStatus:'ready',
    webmPreview:'',
    webmPreviewMedium:'',
    webmPreviewLow:'',
    webpPoster:'',
    webpPosterMedium:'',
    webpPosterLow:'',
    allAnimationPreviews:{idle:{
      webmPreview:asset(0,'high','webm'),
      webmPreviewMedium:asset(0,'medium','webm'),
      webmPreviewLow:asset(0,'low','webm'),
      webpPoster:asset(0,'high','webp'),
      webpPosterMedium:asset(0,'medium','webp'),
      webpPosterLow:asset(0,'low','webp'),
    }},
  };
  const mismatch={
    ...valid,
    id:'nested-animation-mismatch',
    previewPath:'library_02/nested-animation-mismatch',
    allAnimationPreviews:{idle:{
      webmPreview:asset(0,'high','webm').replace(id,'nested-animation-mismatch'),
      webmPreviewMedium:asset(0,'medium','webm').replace(id,'nested-animation-mismatch'),
      webmPreviewLow:asset(0,'low','webm').replace(id,'nested-animation-mismatch'),
      webpPoster:asset(1,'high','webp').replace(id,'nested-animation-mismatch'),
      webpPosterMedium:asset(1,'medium','webp').replace(id,'nested-animation-mismatch'),
      webpPosterLow:asset(1,'low','webp').replace(id,'nested-animation-mismatch'),
    }},
  };
  const log=[];
  globalThis.fetch=stubFetch(log,[valid,mismatch]);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-nested-animation-preview';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{feed:'archive',offset:'0',limit:'12'}},res);
    assert.equal(res.code,200);
    const good=res.body.entries.find(item=>item.id===valid.id);
    const bad=res.body.entries.find(item=>item.id===mismatch.id);
    assert.ok(good);
    assert.ok(good.video.includes('/animations/animation-0/nested-animation-preview-anim-animation-0-preview-medium.webm'));
    assert.ok(good.poster.includes('/animations/animation-0/nested-animation-preview-anim-animation-0-preview-medium.webp'));
    assert.equal(good.quality,'medium');
    assert.ok(bad);
    assert.equal(bad.video,'','a poster from another animation index must not unlock playback');
    assert.equal(bad.poster,'','cross-animation media pairs must remain blocked');
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});


test('archive feed accepts exact animation-name preview paths and rejects cross-animation or traversal paths',async()=>{
  const id='named-animation-preview';
  const asset=(name,quality,extension)=>`https://spine-link.vercel.app/assets/library_02/${id}/animations/${name}/preview-${quality}.${extension}`;
  const valid={
    ...entries[0],
    id,
    previewPath:`library_02/${id}`,
    defaultAnimation:'idle',
    previewAnimation:'idle',
    animations:['idle','walk'],
    webmStatus:'ready',
    previewStatus:'ready',
    webmPreview:'',
    webmPreviewMedium:'',
    webmPreviewLow:'',
    webpPoster:'',
    webpPosterMedium:'',
    webpPosterLow:'',
    allAnimationPreviews:{idle:{
      webmPreview:asset('idle','high','webm'),
      webmPreviewMedium:asset('idle','medium','webm'),
      webmPreviewLow:asset('idle','low','webm'),
      webpPoster:asset('idle','high','webp'),
      webpPosterMedium:asset('idle','medium','webp'),
      webpPosterLow:asset('idle','low','webp'),
    }},
  };
  const mismatch={
    ...valid,
    id:'named-animation-mismatch',
    previewPath:'library_02/named-animation-mismatch',
    allAnimationPreviews:{idle:{
      webmPreview:asset('walk','high','webm').replace(id,'named-animation-mismatch'),
      webmPreviewMedium:asset('walk','medium','webm').replace(id,'named-animation-mismatch'),
      webmPreviewLow:asset('walk','low','webm').replace(id,'named-animation-mismatch'),
      webpPoster:asset('idle','high','webp').replace(id,'named-animation-mismatch'),
      webpPosterMedium:asset('idle','medium','webp').replace(id,'named-animation-mismatch'),
      webpPosterLow:asset('idle','low','webp').replace(id,'named-animation-mismatch'),
    }},
  };
  const traversal={...valid,id:'named-animation-traversal',previewPath:'library_02/named-animation-traversal',previewAnimation:'../walk',
    allAnimationPreviews:{'../walk':{
      webmPreview:asset('../walk','high','webm').replace(id,'named-animation-traversal'),
      webmPreviewMedium:asset('../walk','medium','webm').replace(id,'named-animation-traversal'),
      webmPreviewLow:asset('../walk','low','webm').replace(id,'named-animation-traversal'),
      webpPoster:asset('../walk','high','webp').replace(id,'named-animation-traversal'),
      webpPosterMedium:asset('../walk','medium','webp').replace(id,'named-animation-traversal'),
      webpPosterLow:asset('../walk','low','webp').replace(id,'named-animation-traversal'),
    }}};
  const log=[];
  globalThis.fetch=stubFetch(log,[valid,mismatch,traversal]);
  process.env.GITHUB_TOKEN='test-only-placeholder';
  process.env.GITHUB_BRANCH='test-named-animation-preview';
  try{
    const res=response();
    await handler({method:'GET',headers:{host:'spine-link.vercel.app'},query:{feed:'archive',offset:'0',limit:'12'}},res);
    assert.equal(res.code,200);
    const good=res.body.entries.find(item=>item.id===valid.id);
    const bad=res.body.entries.find(item=>item.id===mismatch.id);
    const unsafe=res.body.entries.find(item=>item.id===traversal.id);
    assert.ok(good);
    assert.ok(good.video.includes('/animations/idle/preview-medium.webm'));
    assert.ok(good.poster.includes('/animations/idle/preview-medium.webp'));
    assert.equal(good.quality,'medium');
    assert.ok(bad);
    assert.equal(bad.video,'','a video from a different animation name must not unlock playback');
    assert.equal(bad.poster,'','cross-animation media pairs must remain blocked');
    assert.ok(unsafe);
    assert.equal(unsafe.video,'','animation path traversal must never be accepted');
    assert.equal(unsafe.poster,'','animation path traversal must never be accepted');
  }finally{
    globalThis.fetch=originalFetch;
    if(originalToken===undefined)delete process.env.GITHUB_TOKEN;else process.env.GITHUB_TOKEN=originalToken;
    if(originalBranch===undefined)delete process.env.GITHUB_BRANCH;else process.env.GITHUB_BRANCH=originalBranch;
  }
});
