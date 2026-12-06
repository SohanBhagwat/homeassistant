import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

// Verify the published bytes, not just successful workflow steps. No credentials needed.
const pkg=JSON.parse(await readFile('package.json','utf8'));
const version=process.argv[2]||pkg.version;
assert.match(version,/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$/);
assert.equal(version,pkg.version,'Use the checkout for the release being verified');
const beta=version.includes('-'),output=resolve(`artifacts/release-${version}`);
await mkdir(output,{recursive:true});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const expectedSha256=hash(await readFile('dist/flatwhite-home.js'));
const verified={};
async function bytes(url){const res=await fetch(url,{headers:{'User-Agent':'flatwhite-release-verification'},signal:AbortSignal.timeout(20000)});if(!res.ok)throw Error(`HTTP ${res.status}: ${url}`);return Buffer.from(await res.arrayBuffer());}
const json=async url=>JSON.parse((await bytes(url)).toString());
const tagsUrl='https://registry.npmjs.org/-/package/flatwhite-ha/dist-tags';
const expectedStable=process.argv[3]||(await json(tagsUrl)).latest;
if(beta)assert(!expectedStable.includes('-'),'Stable latest must not point at a pre-release');
async function bundle(name,url){const data=await bytes(url);assert.equal(hash(data),expectedSha256,`${name} differs from tested bundle`);await writeFile(resolve(output,name),data);return {url,sha256:expectedSha256,bytes:data.length};}
const checks={
  hacs:async()=>{
    const release=await json(`https://api.github.com/repos/flatwhiteflow/flatwhite-ha/releases/tags/v${version}`);
    assert.equal(release.prerelease,beta);const asset=release.assets.find(a=>a.name==='flatwhite-home.js');if(!asset)throw Error('Release asset pending');
    return bundle('hacs.js',asset.browser_download_url);
  },
  npm:async()=>{
    const metadata=await json(`https://registry.npmjs.org/flatwhite-ha/${version}`),tar=await bytes(metadata.dist.tarball);
    const [algorithm,integrity]=metadata.dist.integrity.split('-');assert.equal(createHash(algorithm).update(tar).digest('base64'),integrity,'npm tarball integrity mismatch');
    const file=resolve(output,'npm.tgz');await writeFile(file,tar);
    const extract=name=>execFileSync('tar',['-xOf',file,`package/${name}`],{maxBuffer:2*1024*1024});
    assert.equal(JSON.parse(extract('package.json').toString()).version,version);
    assert.equal(hash(extract('dist/flatwhite-home.js')),expectedSha256,'npm bundle differs from tested bundle');
    const tags=await json(tagsUrl);if(tags[beta?'next':'latest']!==version)throw Error('npm dist-tag propagation pending');if(beta)assert.equal(tags.latest,expectedStable,'Stable latest changed');
    return {version,integrity:metadata.dist.integrity,bundleSha256:expectedSha256,tags};
  },
  jsdelivr:()=>bundle('jsdelivr.js',`https://cdn.jsdelivr.net/npm/flatwhite-ha@${version}/dist/flatwhite-home.js`),
};
for(let attempt=0;attempt<36;attempt++){
  const results=await Promise.allSettled(Object.entries(checks).filter(([name])=>!verified[name]).map(async([name,check])=>{
    try{verified[name]=await check();console.log(`${name}: verified`);}catch(error){if(error.code==='ERR_ASSERTION'||error instanceof SyntaxError)throw error;console.log(`${name}: pending (${error.message})`);}
  }));
  for(const result of results)if(result.status==='rejected')throw result.reason;
  await writeFile(resolve(output,'verification.json'),JSON.stringify({version,expectedSha256,verified,checkedAt:new Date().toISOString()},null,2));
  if(Object.keys(verified).length===3){console.log('All release channels verified.');process.exit(0);}
  await new Promise(resolve=>setTimeout(resolve,20000));
}
throw Error(`Publication still pending; see ${output}/verification.json`);
