import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source=fs.readFileSync(new URL('../api/github-preview.js',import.meta.url),'utf8');
const start=source.indexOf('async function libraryCollectionPaths(');
const end=source.indexOf('\nasync function githubText',start);
assert.ok(start>=0&&end>start,'libraryCollectionPaths source must remain available for regression');
const declaration=source.slice(start,end);

function buildLibraryCollectionPaths({basePath='library',items=[],ok=true,cache=new Map()}={}) {
  const calls=[];
  const cleanRepoPath=value=>String(value||'').trim().replace(/^\/+|\/+$/g,'').replace(/\/+/g,'/');
  const githubApiFetch=async(url)=>{
    calls.push(url);
    return {ok,json:async()=>items};
  };
  const fn=new Function('cleanRepoPath','defaultBasePath','collectionPathCache','githubApiFetch',
    declaration+'\nreturn libraryCollectionPaths;')(
      cleanRepoPath,'library',cache,githubApiFetch
    );
  return {run:()=>fn({owner:'vladleopold',repo:'spine',branch:'main',basePath}),calls,cache};
}

test('preview discovery probes the next collection when the root listing is truncated',async()=>{
  const {run}=buildLibraryCollectionPaths({
    basePath:'library',
    items:[{type:'dir',name:'library_01'},{type:'dir',name:'library_02'},...Array.from({length:98},(_,i)=>({type:'dir',name:'unrelated_'+i}))]
  });
  const paths=await run();
  assert.ok(paths.includes('library_03'),'newest collection must remain discoverable when root listing omits it');
});

test('preview discovery advances its fallback collection when the configured base advances',async()=>{
  const {run}=buildLibraryCollectionPaths({basePath:'library_03',ok:false});
  const paths=await run();
  assert.ok(paths.includes('library_04'),'fallback must advance beyond the configured collection');
});

test('warm preview collection cache probes the next shard before returning',async()=>{
  const cache=new Map();
  cache.set(['vladleopold','spine','main','library'].join('\n'),{
    paths:['library','library_02','library_01'],
    expiresAt:Date.now()+60_000
  });
  const {run,calls}=buildLibraryCollectionPaths({basePath:'library',cache});
  const paths=await run();
  assert.ok(paths.includes('library_03'),'warm cache must not hide a newly created collection');
  assert.equal(calls.length,0,'a warm cache should be extended without an extra root API request');
});

test('preview resolver refreshes the actual newest shard after a forward-probe miss',async()=>{
  const resolveStart=source.indexOf('async function resolveEntryRecord(');
  const resolveEnd=source.indexOf('\nasync function findDirectPreviewPath',resolveStart);
  assert.ok(resolveStart>=0&&resolveEnd>resolveStart,'resolveEntryRecord source must remain available for regression');
  const declaration=source.slice(resolveStart,resolveEnd);
  const entry={id:'e2e-entry',previewPath:'library_03/e2e-entry'};
  const refreshes=[];
  const githubText=async(_settings,path,options={})=>{
    if(path==='library_04/index.json') return '';
    if(path==='library_03/index.json'){
      if(options.cacheBust){refreshes.push(path);return JSON.stringify([entry]);}
      return '[]';
    }
    return '[]';
  };
  const cleanRepoPath=value=>String(value||'').trim().replace(/^\/+|\/+$/g,'').replace(/\/+/g,'/');
  const joinRepoPath=(...parts)=>parts.map(cleanRepoPath).filter(Boolean).join('/');
  const resolve=new Function(
    'cleanRepoPath','libraryCollectionPaths','previewIndexPath','githubText',
    'joinRepoPath','githubList','isSkeleton','isAtlas','isImage',
    declaration+'\nreturn resolveEntryRecord;'
  )(
    cleanRepoPath,
    async()=>['library_04','library_03','library_02'],
    base=>base+'/index.json',
    githubText,
    joinRepoPath,
    async()=>[],
    ()=>false,()=>false,()=>false
  );
  const result=await resolve({owner:'vladleopold',repo:'spine',branch:'main',basePath:'library'},'e2e-entry');
  assert.equal(result?.entry?.id,'e2e-entry','resolver must find a newly published entry in the actual newest collection');
  assert.deepEqual(refreshes,['library_03/index.json']);
});
