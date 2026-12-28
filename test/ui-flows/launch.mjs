import assert from 'node:assert/strict';
import { builtinModules } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { _electron as electron } from 'playwright-core';
import { build } from 'vite';

// The share-code encoder and backup decoder come from a test bundle.
// The UI and preload are the production build.
await build({configFile:false, logLevel:'error', build:{outDir:'.cache/ui-flows',lib:{entry:resolve('test/ui-flows/codec.ts'),formats:['cjs'],fileName:()=> 'codec.cjs'},rollupOptions:{external:id=>id==='electron'||id.startsWith('node:')||builtinModules.includes(id)},target:'node24',minify:false}});
const executablePath = process.env.ORBIT_E2E_ELECTRON || (process.platform === 'win32' ?
  join(execFileSync(process.execPath,['scripts/run-electron.mjs','--prepare'],{encoding:'utf8'}).trim(),'electron.exe') : undefined);
assert.ok(executablePath, 'Set ORBIT_E2E_ELECTRON to the matching Electron executable outside Windows.');
const fixture = resolve('test/ui-flows/host.cjs');
export const stats = client => client.evaluate(({app})=>app.flowProbe.stats());
export const button = (page,name) => page.getByRole('button',{name,exact:true});
export const visible = l => l.waitFor({state:'visible'});
/** The host opens its own first page. Opening another before that ends would cancel it and close the app. */
export const launchedHost = client => client.evaluate(async ({app}) => {
  while (!app.flowProbe.loaded) await new Promise(done=>setTimeout(done,20));
  await app.flowProbe.loaded;
});
export async function run(mode,actions){
  const profile=await mkdtemp(join(tmpdir(),'orbit-ui-flow-'));
  const env={...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  let client;
  try {
    client=await electron.launch({executablePath,env,args:[fixture,'--user-data-dir='+profile,'--flow='+mode,...(process.platform==='linux'&&!process.env.DISPLAY?['--ozone-platform=headless']:[])]});
    const page=await client.firstWindow(); await page.setViewportSize({width:1280,height:840}); page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    try { await actions(client,page); } catch (error) { // A page that is gone or busy must not hide what went wrong first.
      console.error(error, await page.locator('body').innerText({timeout:3000}).catch(()=>'The page did not answer.'), errors); throw error; }
    assert.deepEqual(errors,[],'Uncaught renderer exceptions');
    assert.deepEqual((await stats(client)).network,[],'Renderer attempted a network request');
  } finally {
    try{await client?.close();}finally{await rm(profile,{recursive:true,force:true});}
  }
}
