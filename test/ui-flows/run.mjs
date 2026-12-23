import assert from 'node:assert/strict';
import { builtinModules } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { _electron as electron } from 'playwright-core';
import ts from 'typescript';
import { build } from 'vite';
import longChat from './long-chat.cjs';

// This is a source precondition, not a native-dialog test. If main starts handling
// the decode error differently, the fixture must not silently keep the #262 guard current.
function assertBackupErrorHandoff(source,historySource,chatExportSource,libraryImportSource,libraryFileImportSource) {
  const parsed = ts.createSourceFile('index.ts',source,ts.ScriptTarget.Latest,true);
  const printer = ts.createPrinter({removeComments:true});
  const printed = (node,file=parsed) => node && printer.printNode(ts.EmitHint.Unspecified,node,file).replace(/\s+/g,' ').trim();
  const body = name => parsed.statements.find(
    node=>ts.isFunctionDeclaration(node) && node.name?.text===name)?.body?.statements ?? [];
  const calls = (statements,name) => statements.flatMap(node=>
    ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && printed(node.expression.expression)===name
      ? [node.expression.arguments] : []);
  const callback = args => {
    const fn = args?.[1];
    return fn && ts.isArrowFunction(fn) && ts.isBlock(fn.body) ? fn.body.statements : [];
  };
  const changed = 'The #262 guard must be reviewed: the native backup error handoff no longer matches the synthetic picker.';
  const registrations = calls(body('handleIpc'),'channel').filter(([name])=>name && ts.isStringLiteral(name) && name.text==='importBackup');
  assert.equal(registrations.length,1,changed);
  const [backup] = registrations;
  assert.equal(backup.length,2,changed);
  const declaration = callback(backup).filter(ts.isVariableStatement).flatMap(node=>node.declarationList.declarations)
    .find(node=>printed(node.name)==='imported');
  assert.equal(printed(declaration?.initializer),"decodeChatBackup(await readFile(source, 'utf8'))",changed);

  const channels = calls(body('channel'),'ipcMain.handle');
  assert.equal(channels.length,1,changed);
  const forward = callback(channels[0]).at(-1);
  assert.ok(forward && ts.isTryStatement(forward) && !forward.finallyBlock,changed);
  assert.equal(printed(forward.tryBlock),'{ return { ok: true, value: await handle(...args) }; }',changed);
  assert.deepEqual(forward.catchClause?.block.statements.map(node=>printed(node)),[
    'const keyedFailure = historyImportFailure(channelName, error) ?? chatExportFailure(channelName, error) ?? libraryImportFailure(channelName, error) ?? libraryFileImportFailure(channelName, error);',
    'if (keyedFailure) return keyedFailure;',
    "if (error instanceof Error && !('code' in error)) return { ok: false, error: error.message };",
    "return { ok: false, error: reachErrorMessage(error) ?? fileErrorMessage(error) ?? 'Orbit could not complete this operation. Try again.' };"
  ],changed);
  assertKeyedScope('history-import-problem',historySource,'historyImportFailure',[
    "if ((channel !== 'chooseHistory' && channel !== 'confirmHistory') || !(error instanceof HistoryImportProblem)) return;",
    'const { errorKey } = error;',
    'if (Object.hasOwn(historyImportEnglish, errorKey)) return { ok: false, error: historyImportEnglish[errorKey], errorKey };'
  ]);
  assertKeyedScope('chat-export-problem',chatExportSource,'chatExportFailure',[
    "if (channel !== 'proposeChatExport' || !(error instanceof ChatExportProblem)) return;",
    'const { errorKey } = error;',
    'if (Object.hasOwn(chatExportEnglish, errorKey)) return { ok: false, error: chatExportEnglish[errorKey], errorKey };'
  ]);
  assertKeyedScope('library-import-problem',libraryImportSource,'libraryImportFailure',[
    "if (channel !== 'importCode' || !(error instanceof LibraryImportProblem)) return;",
    'const { errorKey } = error;',
    'if (Object.hasOwn(libraryImportEnglish, errorKey)) return { ok: false, error: libraryImportEnglish[errorKey], errorKey };'
  ]);
  assertKeyedScope('library-file-import-problem',libraryFileImportSource,'libraryFileImportFailure',[
    "if ((channel !== 'importBackup' && channel !== 'importSession') || !(error instanceof LibraryFileImportProblem)) return;",
    'const { errorKey } = error;',
    'if (!Object.hasOwn(libraryFileImportEnglish, errorKey)) return;',
    'const { scope, message } = libraryFileImportEnglish[errorKey];',
    "if (scope === 'both' || scope === channel) return { ok: false, error: message, errorKey };"
  ]);
  const libraryRegistrations = calls(body('handleIpc'),'channel').filter(([name])=>name && ts.isStringLiteral(name) && name.text==='importCode');
  assert.equal(libraryRegistrations.length,1,changed);
  assert.equal(libraryRegistrations[0].length,2,changed);
  const libraryBody = callback(libraryRegistrations[0]);
  assert.equal(libraryBody.length,4,changed);
  const [input,dispatch,save,reply] = libraryBody;
  assert.equal(printed(input),'const code = expectText(value, 124000);',changed);
  assert.ok(dispatch && ts.isIfStatement(dispatch) && dispatch.elseStatement && ts.isIfStatement(dispatch.elseStatement),changed);
  assert.equal(printed(dispatch.elseStatement.expression),"type === 'persona'",changed);
  assert.equal(printed(dispatch.elseStatement.thenStatement),
    '{ const persona = decodePersona(code); state.personas = appendImportedPersona(state.personas, persona); }',changed);
  assert.equal(printed(save),'await persist();',changed);
  assert.equal(printed(reply),'return state;',changed);
  function assertKeyedScope(file,sourceText,name,expected) {
    const imported = parsed.statements.find(node=>ts.isImportDeclaration(node)
      && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text==='./'+file);
    const bindings = imported?.importClause?.namedBindings;
    assert.ok(bindings && ts.isNamedImports(bindings)
      && bindings.elements.some(entry=>!entry.propertyName && entry.name.text===name),changed);
    const parsedFile = ts.createSourceFile(file+'.ts',sourceText,ts.ScriptTarget.Latest,true);
    const scoped = parsedFile.statements.find(node=>ts.isFunctionDeclaration(node) && node.name?.text===name);
    assert.deepEqual(scoped?.body?.statements.map(node=>printed(node,parsedFile)),expected,changed);
  }
}
assertBackupErrorHandoff(await readFile(resolve('src/main/index.ts'),'utf8'),
  await readFile(resolve('src/main/history-import-problem.ts'),'utf8'),
  await readFile(resolve('src/main/chat-export-problem.ts'),'utf8'),
  await readFile(resolve('src/main/library-import-problem.ts'),'utf8'),
  await readFile(resolve('src/main/library-file-import-problem.ts'),'utf8'));

// The share-code encoder and backup decoder come from a test bundle.
// The UI and preload are the production build.
await build({configFile:false, logLevel:'error', build:{outDir:'.cache/ui-flows',lib:{entry:resolve('test/ui-flows/codec.ts'),formats:['cjs'],fileName:()=> 'codec.cjs'},rollupOptions:{external:id=>id.startsWith('node:')||builtinModules.includes(id)},target:'node24',minify:false}});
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
async function setupThenPhone(client,page){
  await page.locator('[data-route="local"]').click();
  await page.locator('[data-provider]').selectOption('lmstudio');
  assert.equal(await button(page,'Pair your phone').count(),0,'Pairing is offered only after the model answers');
  await button(page,'Test connection').click();
  await button(page,'Pair your phone').click();
  await visible(page.getByRole('heading',{name:'Phone',exact:true}));
  await visible(page.getByText('No phones are paired.',{exact:true}));
  const {calls,phoneCode}=await stats(client);
  assert.ok(calls.includes('saveConnection'),'The model connection is saved first');
  assert.equal(phoneCode,'','No pairing code is made until the person asks for one');
  await button(page,'Close phone').click();
  assert.match(await page.locator('#message-box').inputValue(),/small project/);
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
async function summaryLocale(client,page){
  await page.getByRole('button',{name:/^Museum notes /}).click();
  const summary=page.locator('.summary-notice summary');
  assert.equal(await summary.innerText(),'Earlier work summarized, 1 message');
  await button(page,'Settings').click();
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('zh-CN');
  await button(page,'关闭设置').click();
  assert.equal(await summary.innerText(),'此前的工作已整理为摘要，共 1 条消息');
  await summary.click();
  await visible(page.getByText('The museum visit starts in the courtyard.',{exact:true}));
  assert.equal((await stats(client)).calls.includes('send'),false);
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
async function quickAskFailure(client,page,requestError,typeNext=true){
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
  // With nothing new typed, leave only spaces behind: they are not a draft worth keeping.
  await composer.fill(typeNext ? next : '   ');
  assert.equal(await composer.inputValue(),typeNext ? next : '   ');
  assert.deepEqual((await stats(client)).quickQuestions,[first]);
  await client.evaluate(({app})=>app.flowProbe.failQuickRequest());

  await visible(alert);
  await visible(button(page,'Send message'));
  const retry = button(page,'Try again');
  assert.equal(await page.locator('.user-bubble').innerText(),first);
  assert.deepEqual((await stats(client)).quickQuestions,[first],'The unsent draft must never be dispatched');
  if (requestError) {
    assert.equal(await alert.innerText(),'Orbit could not save the reply.');
    if (!typeNext) {
      // With nothing new typed, the failed question goes back into the composer to edit or resend.
      assert.equal(await composer.inputValue(),first,'A failed request must restore its question to an empty composer');
      assert.deepEqual((await stats(client)).quickQuestions,[first]);
      return;
    }
    // Guard for https://github.com/orcaonmars/orbit-desktop/issues/260: a late request failure keeps the new draft.
    assert.equal(await composer.inputValue(),next,'A late request failure must preserve the new draft');
    assert.equal((await stats(client)).quickDraft,next,'Only the newer draft should be saved');
    await client.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('orbit:quickReset'));
    await page.locator('.user-bubble').waitFor({state:'hidden'});
    assert.equal(await composer.inputValue(),next,'The hidden panel resets the reply and keeps unsent text');
    await page.reload();
    await visible(page.getByText('Museum fixture',{exact:true}));
    assert.equal(await composer.inputValue(),next,'Reopening Quick Ask must restore the newer draft');
    await composer.press('Control+n');
    assert.equal(await composer.inputValue(),'');
    assert.equal((await stats(client)).quickDraft,'','New question discards the saved draft');
    assert.deepEqual((await stats(client)).quickQuestions,[first],'The preserved draft must not be sent automatically');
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
const sent = async client => (await stats(client)).calls.filter(call=>call==='send').length;
async function doubleSend(client,page){
  const box=page.locator('#message-box');
  await visible(box);
  await box.fill('Which room has the sundial?');
  // Two quick presses before the new chat exists.
  await box.press('Enter');
  await box.press('Enter');
  // Then keep pressing without a pause, also between the saved chat and its first drawing.
  await page.evaluate(()=>{
    const channel=new MessageChannel(), until=performance.now()+1500;
    channel.port1.onmessage=()=>{
      document.querySelector('#message-box')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
      if(performance.now()<until) channel.port2.postMessage(0);
    };
    channel.port2.postMessage(0);
  });
  await client.evaluate(({app})=>app.flowProbe.releaseCreate());
  await visible(page.getByText('The sundial is in room 7.',{exact:true}));
  const {calls}=await stats(client);
  assert.equal(calls.filter(call=>call==='create').length,1,'A double press must open one chat');
  assert.equal(await sent(client),1,'A double press must send one request');
}
async function createFails(client,page){
  const box=page.locator('#message-box');
  await visible(box);
  await client.evaluate(({app})=>app.flowProbe.releaseCreate());
  await box.fill('Which room has the sundial?');
  await box.press('Enter');
  await visible(page.getByText('Orbit could not save the chat.'));
  assert.equal(await box.inputValue(),'Which room has the sundial?');
  // A failed first try never blocks the next one.
  await box.press('Enter');
  await visible(page.getByText('The sundial is in room 7.',{exact:true}));
  assert.equal(await sent(client),1);
}
async function queueReturned(client,page){
  const question='Which room has the sundial?', box=page.locator('#message-box');
  const reopen=async ()=>{ await page.reload(); await button(page,'Museum tour').first().click(); await visible(box); await page.waitForTimeout(1500); };
  // Refused before anything was sent: the text waits in the message box, also after reopening.
  await page.waitForFunction(text=>document.querySelector('#message-box')?.value===text,question);
  await visible(page.getByText('Choose a workspace folder first.'));
  await reopen();
  assert.equal(await box.inputValue(),question,'Reopening must keep the text');
  assert.equal(await sent(client),1,'Reopening must not send a follow-up that came back');
  await box.press('Enter');
  await visible(page.getByText('The sundial is in room 7.',{exact:true}));
  await reopen();
  assert.equal(await box.inputValue(),'');
  assert.equal(await sent(client),2,'Sent by hand once, so never again on its own');
}
async function queueSaveFailure(client,page){
  // The queued follow-up is sent on its own. Its question comes back to the composer when Orbit gives up on it.
  await page.waitForFunction(()=>document.querySelector('#message-box')?.value==='Which room has the sundial?');
  await visible(page.getByText('Orbit could not save the reply.'));
  assert.equal(await sent(client),1,'A follow-up that was already sent must never be sent again on its own');
}
const snapshot = client => client.evaluate(({app}) => app.flowProbe.threadSnapshot());
async function backupImport(client, page) {
  const draft = 'Unsent museum note: bring the notebook.';
  const composer = page.locator('#message-box');
  const expectedExisting = await snapshot(client);
  await button(page,'Original notebook').click();
  await visible(page.getByText('The map is by the entrance.',{exact:true}));
  await visible(composer);
  await composer.fill(draft);

  async function openBackups() {
    await button(page,'Library').click();
    await button(page,'Chat backups').click();
    await visible(button(page,'Choose a backup'));
  }
  async function choose(choice) {
    const chooseLabel=button(page,'Choose a backup');
    await chooseLabel.click();
    await visible(page.getByText('Choose a backup file to import…',{exact:true}));
    assert.equal(await chooseLabel.isEnabled(),false);
    await client.evaluate(({app}, picked) => app.flowProbe.finishPick(picked), choice);
    await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(
      element=>element.textContent==='Choose a backup' && !element.disabled));
  }
  async function verifyDraft() {
    await button(page,'Close library').click();
    await visible(composer);
    assert.equal(await composer.inputValue(),draft);
    await visible(page.getByText('The map is by the entrance.',{exact:true}));
  }

  await openBackups();
  await choose('cancel');
  assert.equal(await page.locator('#library-error').count(),0);
  assert.equal(await page.getByText('Choose a backup file to import…',{exact:true}).count(),0);
  assert.deepEqual(await snapshot(client),expectedExisting);
  await verifyDraft();

  await openBackups();
  await choose('damaged');
  const alert=page.locator('#library-error');
  await visible(alert);
  const error=await alert.innerText();
  assert.deepEqual(await snapshot(client),expectedExisting,'A good record before the damaged record must not be imported');
  assert.equal(await page.getByText('Statue notes',{exact:true}).count(),0);
  assert.equal(await page.getByText('Telescope notes',{exact:true}).count(),0);
  await verifyDraft();

  await openBackups();
  await choose('corrected');
  await visible(page.getByText(/Imported 2 chats.*Skipped 0/));
  const imported=await snapshot(client);
  assert.equal(imported.length,4);
  assert.deepEqual(imported.filter(item=>['original','tickets'].includes(item.id)),expectedExisting);
  assert.deepEqual(imported.find(item=>item.id==='import-statue').messages.map(item=>item.text),['Read the plaque.','Bronze, nineteenth century.']);
  assert.deepEqual(imported.find(item=>item.id==='import-telescope').messages.map(item=>item.text),['Where is the telescope?','In the astronomy gallery.']);
  await visible(page.getByText('Statue notes',{exact:true}));
  await visible(page.getByText('Telescope notes',{exact:true}));
  await verifyDraft();

  await openBackups();
  await choose('corrected');
  await visible(page.getByText(/Imported 0 chats.*Skipped 2/));
  assert.deepEqual(await snapshot(client),imported);
  await verifyDraft();

  const {calls}=await stats(client);
  assert.equal(calls.filter(call=>call==='importBackup').length,4);
  assert.ok(!calls.includes('send') && !calls.includes('quickSend'));
  // Guard for https://github.com/orcaonmars/orbit-desktop/issues/262: the recovery points back to the file picker.
  assert.equal(error,
    'This chat backup file is damaged or incomplete. Export a new backup, then choose that file.',
    'A damaged backup file must explain how to choose a new file, not ask for a pasted code');
}

// Fresh processes, storage and provider state on every pass. A failed pass is never retried.
for(let pass=1;pass<=3;pass++){
  await run('app',setupAndChat);
  await run('app',setupThenPhone);
  await run('summary-locale',summaryLocale);
  await run('snip',snip);
  await run('quick-reply-error',(client,page)=>quickAskFailure(client,page,false));
  await run('quick-request-error',(client,page)=>quickAskFailure(client,page,true));
  await run('quick-request-error-empty',(client,page)=>quickAskFailure(client,page,true,false));
  await run('double-send',doubleSend);
  await run('create-fails',createFails);
  await run('queue-save-failure',queueSaveFailure);
  await run('queue-returned',queueReturned);
  await run('backup-import',backupImport);
  await run('long-chat',longChat.verifyLongChat);
  console.log('Desktop UI flows passed: '+pass+'/3');
}
