import assert from 'node:assert/strict';
import { builtinModules } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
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
  await languages(client,page);
}
async function languages(client,page){
  const language=page.getByRole('combobox',{name:'Language',exact:true});
  assert.equal(await language.inputValue(),'system');
  await language.selectOption('zh-CN');
  await visible(page.getByRole('heading',{name:'设置',exact:true}));
  const chinese=page.getByRole('combobox',{name:'语言',exact:true});
  assert.equal(await chinese.inputValue(),'zh-CN');
  assert.equal(await page.locator('html').getAttribute('lang'),'zh-CN');
  await chinese.selectOption('en');
  await visible(page.getByRole('heading',{name:'Settings',exact:true}));
  assert.equal(await language.inputValue(),'en');
  assert.equal(await page.locator('html').getAttribute('lang'),'en');
  assert.deepEqual((await stats(client)).languages.slice(-2),['zh-CN','en']);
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
async function quickAskFailure(client,page,requestError){
  const first = 'Where is the sundial?';
  const next = 'Tell me about the telescope.';
  const composer = page.getByRole('textbox',{name:'Ask Orbit',exact:true});
  const alert = page.getByRole('alert');
  await visible(page.getByText('Museum fixture',{exact:true}));
  await composer.fill(first);
  await button(page,'Send message').click();
  await visible(button(page,'Stop'));
  // The fixture emits this only once the offline request has reached its release gate.
  await visible(page.getByText('Still waiting for the model.',{exact:true}));
  await composer.fill(next);
  assert.equal(await composer.inputValue(),next);
  assert.deepEqual((await stats(client)).quickQuestions,[first]);
  await client.evaluate(({app})=>app.flowProbe.failQuickRequest());

  await visible(alert);
  await visible(button(page,'Send message'));
  const retry = button(page,'Try again');
  assert.equal(await page.locator('.user-bubble').innerText(),first);
  assert.deepEqual((await stats(client)).quickQuestions,[first],'The unsent draft must never be dispatched');
  if (requestError) {
    assert.equal(await alert.innerText(),'Orbit could not save the reply.');
    const draft = await composer.inputValue();
    // Known failure: https://github.com/orcaonmars/orbit-desktop/issues/260.
    // Only this exact wrong value counts. A fixed renderer makes this gate fail.
    assert.throws(() => assert.equal(draft,next,'A late request failure must preserve the new draft'),
      {code:'ERR_ASSERTION',actual:first,expected:next},
      '#260 must fail for the original question overwriting the new draft; remove the marker if fixed');
    return;
  }
  assert.equal(await alert.innerText(),'The museum model stopped responding.');
  assert.equal(await composer.inputValue(),next);
  await visible(retry);
  assert.equal(await retry.isEnabled(),false,'Retry must not act while the new draft is present');
  await composer.fill('');
  await retry.click();
  await visible(page.getByText('The sundial is in room 7.',{exact:true}));
  assert.deepEqual((await stats(client)).quickQuestions,[first,first],'Explicit Retry must resend only the original question');
}
// Fresh processes, storage and provider state on every pass. A failed pass is never retried.
for(let pass=1;pass<=3;pass++){
  await run('app',setupAndChat);
  await run('snip',snip);
  await run('quick-reply-error',(client,page)=>quickAskFailure(client,page,false));
  await run('quick-request-error',(client,page)=>quickAskFailure(client,page,true));
  console.log('Desktop UI flows passed: '+pass+'/3 (including expected draft overwrite #260)');
}
