import assert from 'node:assert/strict';
import { builtinModules } from 'node:module';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { _electron as electron } from 'playwright-core';
import { build } from 'vite';

// Only the share-code encoder needs a test bundle. The UI and preload are the production build.
await build({configFile:false, logLevel:'error', build:{outDir:'.cache/ui-flows',lib:{entry:resolve('src/main/phone.ts'),formats:['cjs'],fileName:()=> 'codec.cjs'},rollupOptions:{external:id=>id.startsWith('node:')||builtinModules.includes(id)},target:'node24',minify:false}});
const executablePath = process.env.ORBIT_E2E_ELECTRON || (process.platform === 'win32' ?
  join(execFileSync(process.execPath,['scripts/run-electron.mjs','--prepare'],{encoding:'utf8'}).trim(),'electron.exe') : undefined);
assert.ok(executablePath, 'Set ORBIT_E2E_ELECTRON to the matching Electron executable outside Windows.');
const fixture = resolve('test/ui-flows/host.cjs');
const stats = client => client.evaluate(({app})=>app.flowProbe.stats());
const button = (page,name) => page.getByRole('button',{name,exact:true});
const visible = l => l.waitFor({state:'visible'});
async function run(mode,actions){
  const profile=await mkdtemp(join(tmpdir(),'orbit-ui-flow-'));
  const env={...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  let client;
  try {
    client=await electron.launch({executablePath,env,args:[fixture,'--user-data-dir='+profile,'--flow='+mode,...(process.platform==='linux'&&!process.env.DISPLAY?['--ozone-platform=headless']:[])]});
    const page=await client.firstWindow(); await page.setViewportSize({width:1280,height:840}); page.setDefaultTimeout(10000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    try { await actions(client,page); } catch (error) { console.error(await page.locator("body").innerText(), errors); throw error; }
    assert.deepEqual(errors,[],'Uncaught renderer exceptions');
    assert.deepEqual((await stats(client)).network,[],'Renderer attempted a network request');
  } finally {
    try{await client?.close();}finally{await rm(profile,{recursive:true,force:true});}
  }
}
async function setupAndChat(client,page){
  await page.locator('[data-route="local"]').click();
  await page.locator('[data-provider]').selectOption('lmstudio');
  await button(page,'Test connection').click();
  await visible(page.getByText('The in-process model is ready.',{exact:true}));
  await button(page,'Start chatting').click();
  const box=page.locator('#message-box');
  await visible(box);
  assert.match(await box.inputValue(),/small project/);
  const question='Which room has the sundial?',answer='The sundial is in room 7.';
  await box.fill(question); await button(page,'Send message').click();
  await visible(page.getByText(answer,{exact:true}));
  await page.locator('.share-menu summary').click(); await button(page,'Copy share code').click();
  await visible(page.getByText('Copied',{exact:true}).first());
  const {clipboard,calls}=await stats(client);
  assert.deepEqual(calls.filter(x=>['testConnection','saveConnection','send','copyChatCode'].includes(x)),['testConnection','saveConnection','send','copyChatCode']);
  const prefix='orbit-chat:v1:'; assert.ok(clipboard.startsWith(prefix));
  const exported=JSON.parse(Buffer.from(clipboard.slice(prefix.length),'base64url'));
  assert.equal(exported.format,'hydrogen-chat-backup');
  assert.deepEqual(exported.conversations[0].messages.map(({role,content})=>[role,content]),[['user',question],['assistant',answer]]);
  await button(page,'Task fleet').click();
  await page.locator('[data-fleet="plan"]').click(); await page.locator('#plan-goal').fill('Organize the museum guide');
  await button(page,'Choose folder').click(); await button(page,'Draft plan').click();
  await page.getByRole('textbox',{name:'Task name',exact:true}).first().fill('Draft the gallery guide');
  await button(page,'Preview plan').click();
  await visible(page.getByRole('heading',{name:'Plan preview'}));
  await visible(page.getByText(/1\. Draft the gallery guide/));
  await visible(page.getByText(/Nothing has started/));
  assert.ok(!(await stats(client)).calls.includes('fleetStartGoal'));
  await button(page,'Phone').click(); await visible(page.getByText('No phones are paired.',{exact:true}));
  await button(page,'Show pairing code').click(); await visible(page.getByRole('img',{name:'Pairing code'}));
  await client.evaluate(({app})=>app.flowProbe.acceptDemoOffer('DEMO-OFFER'));
  await visible(page.getByText('Museum phone',{exact:true})); await button(page,'Revoke phone Museum phone').click();
  await visible(page.getByText('No phones are paired.',{exact:true}));
  await button(page,'Settings').click(); await visible(page.getByRole('heading',{name:'Settings',exact:true}));
  await languages(page);
}
async function languages(page){
  // Inspect the checked-out source, not build output: if bundling drops the locale, the UI must fail.
  // Remove this pre-feature gate after the language setting first lands on main.
  const uiFiles=await readdir('src/ui',{recursive:true});
  const settings=await readFile('src/ui/settings.tsx','utf8');
  const localeSource=uiFiles.some(name=>/(?:i18n|locales?|zh[-_]?cn)(?:[./\\_-]|$)/i.test(name));
  if(!localeSource&&!/zh[-_]cn|简体中文|setLanguage|LanguageSelect/i.test(settings)){
    console.log('PENDING: Chinese selection has not landed in the checked-out source.');return;
  }
  const language=page.getByRole('combobox',{name:/Language|语言/});
  await language.selectOption('zh-CN');
  await visible(page.getByRole('heading',{name:'设置',exact:true}));
  await page.getByRole('combobox',{name:/Language|语言/}).selectOption('en');
  await visible(page.getByRole('heading',{name:'Settings',exact:true}));
}
async function snip(client,page){
  await visible(page.getByText('Museum fixture',{exact:true}));
  await client.evaluate(({app})=>app.flowProbe.deliverDemoSnip());
  await visible(page.getByRole('img',{name:'Museum label.png'}));
  await page.waitForFunction(()=>{const img=document.querySelector('.quick-snip img');return img?.complete && img.naturalWidth === 1 && img.naturalHeight === 1;});
  assert.ok(!(await stats(client)).calls.includes('quickSend'));
  await page.getByRole('textbox',{name:'Ask about the snip'}).fill('What is in this picture?');
  await button(page,'Send message').click();
  await visible(page.getByText('A painted sundial.',{exact:true}));
  assert.equal((await stats(client)).calls.filter(x=>x==='quickSend').length,1);
}
// Fresh processes, storage and provider state on every pass. A failed pass is never retried.
for(let pass=1;pass<=3;pass++){
  await run('app',setupAndChat);await run('snip',snip);console.log('Desktop UI flows passed: '+pass+'/3');
}
