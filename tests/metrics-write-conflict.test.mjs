import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runSerializedWrite } from '../lib/serialized-write-queue.js';

const source = fs.readFileSync(new URL('../api/github-upload.js', import.meta.url), 'utf8');
const start = source.indexOf('async function mutateMetrics(');
const end = source.indexOf('\nfunction compareLibraryEntries', start);
assert.ok(start >= 0 && end > start, 'mutateMetrics source must remain available for conflict regression');
const declaration = source.slice(start, end);
function buildMutateMetrics({readMetrics,putGitHubContent,delays,cacheEvents=[]}) {
  const githubMetricsCache = {
    set: (...args) => cacheEvents.push(['set', ...args]),
    invalidate: (...args) => cacheEvents.push(['invalidate', ...args]),
  };
  return new Function(
    'readMetrics','putGitHubContent','textToBase64','setTimeout','Math','githubMetricsCache','runSerializedWrite',
    declaration + '\nreturn mutateMetrics;'
  )(
    readMetrics,putGitHubContent,value=>value,
    (resolve,ms)=>{delays.push(ms);resolve();},
    {min:Math.min,floor:Math.floor,random:()=>0},
    githubMetricsCache,
    runSerializedWrite
  );
}

test('metrics 409 re-reads the latest SHA and retries with bounded backoff',async()=>{
  let reads=0,writes=0;
  const delays=[],writtenShas=[],cacheEvents=[];
  const mutateMetrics=buildMutateMetrics({
    readMetrics:async()=>({current:{sha:'sha-'+(++reads)},metrics:{views:0}}),
    putGitHubContent:async(_settings,_path,_content,_message,sha)=>{
      writes++;writtenShas.push(sha);
      if(writes<3) throw Object.assign(new Error('GitHub contents SHA conflict'),{status:409});
    },
    delays,
    cacheEvents
  });
  const result=await mutateMetrics({},'metrics.json','track view',metrics=>{metrics.views++;return true;});
  assert.equal(result.changed,true);
  assert.equal(reads,3);
  assert.equal(writes,3);
  assert.deepEqual(writtenShas,['sha-1','sha-2','sha-3']);
  assert.deepEqual(delays,[200,400]);
  assert.equal(cacheEvents.filter(([event])=>event==='invalidate').length,2);
  assert.equal(cacheEvents.filter(([event])=>event==='set').length,1);
});

test('metrics non-conflict errors are not retried',async()=>{
  let reads=0,writes=0;
  const delays=[];
  const mutateMetrics=buildMutateMetrics({
    readMetrics:async()=>({current:{sha:'sha-'+(++reads)},metrics:{views:0}}),
    putGitHubContent:async()=>{writes++;throw Object.assign(new Error('Forbidden'),{status:403});},
    delays
  });
  await assert.rejects(()=>mutateMetrics({},'metrics.json','track view',metrics=>{metrics.views++;return true;}),/Forbidden/);
  assert.equal(reads,1);
  assert.equal(writes,1);
  assert.deepEqual(delays,[]);
});

test('metrics write preflight disables the public CDN fallback and defers on API rate limits', async()=>{
  const readStart=source.indexOf('async function readMetrics(');
  const readEnd=source.indexOf('\\nasync function mutateMetrics',readStart);
  assert.ok(readStart>=0&&readEnd>readStart,'readMetrics source must remain available for regression');
  const declaration=source.slice(readStart,readEnd);
  let options;
  const cache={read:async(_settings,_path,loader)=>loader()};
  const readMetrics=new Function(
    'githubMetricsCache','getGitHubContent','base64ToText','normalizeMetrics','parseMetricsJson','cachedGithubText',
    declaration+'\\nreturn readMetrics;'
  )(
    cache,
    async(_settings,_path,receivedOptions)=>{options=receivedOptions;throw Object.assign(new Error('Storage read failed: 429'),{status:429,githubMessage:'API rate limit exceeded'});},
    value=>Buffer.from(value,'base64').toString('utf8'),
    value=>({entries:{},...value}),
    value=>{try{return JSON.parse(value);}catch{return {} }},
    async(_settings,_path,receivedOptions)=>{
      assert.equal(receivedOptions.ttlMs,15_000);
      assert.equal(receivedOptions.preferRaw,true);
      return JSON.stringify({entries:{entry:{views:7}}});
    }
  );
  const result=await readMetrics({owner:'vladleopold',repo:'spine-link',branch:'main'},'library_02/metrics.json');
  assert.deepEqual(options,{allowPublicFallback:false});
  assert.equal(result.stale,true);
  assert.equal(result.current,null);
  assert.equal(result.metrics.entries.entry.views,7);
});

test('stale metrics snapshots are served without attempting a GitHub write',async()=>{
  let writes=0;
  const delays=[];
  const mutateMetrics=buildMutateMetrics({
    readMetrics:async()=>({current:null,metrics:{entries:{entry:{views:4}}},stale:true}),
    putGitHubContent:async()=>{writes++;throw new Error('stale snapshot must never be written');},
    delays
  });
  const result=await mutateMetrics({},'metrics.json','track view',metrics=>{metrics.entries.entry.views++;return true;});
  assert.equal(result.changed,false);
  assert.equal(result.deferred,true);
  assert.equal(result.metrics.entries.entry.views,4);
  assert.equal(writes,0);
  assert.deepEqual(delays,[]);
});
