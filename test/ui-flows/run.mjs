import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import ts from 'typescript';
import { button, run, stats, visible } from './launch.mjs';
import longChat from './long-chat.cjs';
import { diagrams } from './diagrams.mjs';
import { visuals } from './visuals.mjs';
import { firstRun } from './first-run.mjs';
import { phoneReach } from './phone-reach.mjs';
import { firstIdeas } from './first-ideas.mjs';
import { motion } from './motion.mjs';
import { shortcuts } from './shortcuts.mjs';
import { tooltips } from './tooltips.mjs';
import { modes } from './modes.mjs';
import { approvals } from './approvals.mjs';
import { plans } from './plans.mjs';
import { changes } from './changes.mjs';

// This is a source precondition, not a native-dialog test. If main starts handling
// the decode error differently, the fixture must not silently keep the #262 guard current.
function assertBackupErrorHandoff(source,historySource,chatExportSource,libraryImportSource,libraryFileImportSource,setupSource) {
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
    'const keyedFailure = historyImportFailure(channelName, error) ?? chatExportFailure(channelName, error) ?? libraryImportFailure(channelName, error) ?? libraryFileImportFailure(channelName, error) ?? setupFailure(channelName, error);',
    'if (keyedFailure) return keyedFailure;',
    "if (error instanceof Error && !('code' in error)) return { ok: false, error: error.message };",
    "return { ok: false, error: reachErrorMessage(error) ?? fileErrorMessage(error) ?? 'Pagoda could not complete this operation. Try again.' };"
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
  // Its channels are listed there, and none of them imports a file.
  assertKeyedScope('setup-problem',setupSource,'setupFailure',[
    'if (!channels.has(channel)) return;',
    "const message = error instanceof Error && !('code' in error) ? error.message : reachErrorMessage(error) ?? fileErrorMessage(error) ?? setupEnglish['setup.failed'];",
    'return { ok: false, error: message, ...setupKey(message) };'
  ]);
  assert.doesNotMatch(setupSource,/'(?:import|choose|confirm)\w*'/,changed);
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
  await readFile(resolve('src/main/library-file-import-problem.ts'),'utf8'),
  await readFile(resolve('src/main/setup-problem.ts'),'utf8'));

async function setupAndChat(client,page){
  await page.locator('[data-route="pc"]').click();
  await page.locator('[data-provider]').selectOption('lmstudio');
  await button(page,'Test model').click();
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
  // The menu says it in its own row, then closes.
  await visible(page.locator('.share-menu .flyout').getByRole('button',{name:'Copied'})); assert.equal(await page.locator('.toast').count(),0);
  await page.locator('.share-menu .flyout').waitFor({state:'hidden'});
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
  await visible(page.getByText('Museum phone',{exact:true}));
  const device=page.locator('.phone-list li').filter({hasText:'Museum phone'});
  await client.evaluate(({app})=>app.flowProbe.phoneState(false));
  await visible(device.getByText(/same network/));
  assert.match(await device.innerText(),/Seen 5 min ago.*DEMO/);
  await client.evaluate(({app})=>app.flowProbe.phoneState(false,false));
  await visible(device.getByText(/Let paired phones connect/));
  assert.doesNotMatch(await device.innerText(),/same network/);
  await client.evaluate(({app})=>app.flowProbe.phoneState(true));
  await visible(device.getByText(/Connected now/));
  assert.doesNotMatch(await device.innerText(),/same network|Let paired phones connect/);
  await button(page,'Revoke phone Museum phone').click();
  await visible(page.getByText('No phones are paired.',{exact:true}));
  await button(page,'Settings').click(); await visible(page.getByRole('heading',{name:'Settings',exact:true}));
  await languages(client,page);
}
async function setupThenPhone(client,page){
  await page.locator('[data-route="pc"]').click();
  await page.locator('[data-provider]').selectOption('lmstudio');
  assert.equal(await button(page,'Pair your phone').count(),0,'Pairing is offered only after the model answers');
  await button(page,'Test model').click();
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
  await page.locator('.chat-history-title[title="Museum notes"]').click();
  const summary=page.locator('.summary-notice summary'),title=page.locator('.summary-title');
  assert.equal(await title.innerText(),'Earlier messages summarized');
  await button(page,'Settings').click();
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('zh-CN');
  await button(page,'关闭设置').click();
  assert.equal(await title.innerText(),'较早的消息已整理为摘要');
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
  const composer = page.getByRole('textbox',{name:'Ask Pagoda',exact:true});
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
    assert.equal(await alert.innerText(),'Pagoda could not save the reply.');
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
  await visible(page.getByText('Pagoda could not save the chat.'));
  assert.equal(await box.inputValue(),'Which room has the sundial?');
  // A failed first try never blocks the next one.
  await box.press('Enter');
  await visible(page.getByText('The sundial is in room 7.',{exact:true}));
  assert.equal(await sent(client),1);
}
async function temporaryOpening(client,page){
  const box=page.locator('#message-box'), toggle=button(page,'Temporary chat');
  const publicText='Ordinary draft', privateText='Only in a temporary chat';
  const input=page.locator('input[type=file][multiple]'), publicFile='Ordinary.txt';
  const paste=text=>box.evaluate((el,value)=>{
    const data=new DataTransfer(); data.setData('text/plain',value);
    return !el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
  },text);
  const select=name=>input.setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from('Fixture only.')});
  await select(publicFile);
  await visible(page.locator('.upload-chip:not(:disabled)').filter({hasText:publicFile}));
  await box.fill(publicText);
  await visible(button(page,'Voice typing'));
  await page.keyboard.press('Control+Shift+Space');
  await visible(page.locator('.voice-toolbar'));
  await toggle.click();
  await box.fill(privateText);
  // A previously running recognizer is cancelled. Neither its late result nor a new
  // dictation shortcut may write into the public draft while Private is opening.
  await client.evaluate(({app})=>app.flowProbe.finishVoice('Synthetic late dictation.'));
  await page.keyboard.press('Control+Shift+Space');
  // The clipboard stays untouched. A normal long paste remains native text; a paste too
  // large for the textarea is rejected intact rather than truncated or saved as a file.
  assert.equal(await paste('Synthetic private text. '.repeat(60)),false);
  assert.equal(await paste('x'.repeat(64001)),true);
  await visible(page.getByText('Wait for the temporary chat to open, then try again.',{exact:true}));
  await box.evaluate(el=>{
    const dropped=new DataTransfer(); dropped.items.add(new File(['Fixture only.'],'Dropped.txt',{type:'text/plain'}));
    el.dispatchEvent(new DragEvent('drop',{dataTransfer:dropped,bubbles:true,cancelable:true}));
    const pasted=new DataTransfer();
    const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT68AAAAASUVORK5CYII='),c=>c.charCodeAt(0));
    pasted.items.add(new File([png],'Pasted.png',{type:'image/png'}));
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:pasted,bubbles:true,cancelable:true}));
  });
  await select('Picked.txt');
  await box.press('Enter'); await toggle.click();
  assert.equal((await stats(client)).calls.filter(call=>call==='create').length,1,'One pending private opening');
  assert.equal(await sent(client),0,'Nothing private is sent to the preceding chat');
  await client.evaluate(({app})=>app.flowProbe.releaseCreate());
  await visible(page.getByText('Could not open the temporary chat.',{exact:true}));
  // Type once more after the failure: the failed private draft must not become a public write.
  await box.press('End'); await box.press('!');
  const after=await box.inputValue();
  assert.ok(!(await stats(client)).writes.some(([,value])=>value.includes(privateText)), 'Temporary text reached the public draft writer after a failed opening');
  assert.equal(after,publicText+'!');
  const voiceState=await stats(client);
  assert.equal(voiceState.calls.filter(name=>name==='dictationStart').length,1,'No new microphone session while opening');
  assert.equal(voiceState.voiceStop?.cancel,true);
  assert.ok(!voiceState.writes.some(([,text])=>text.includes('Synthetic late dictation.')));
  await visible(page.locator('.upload-chip:not(:disabled)').filter({hasText:publicFile}));
  assert.deepEqual((await stats(client)).uploadTargets,[['addFile',null]],'Only the legitimate public attachment was saved');
  await toggle.click();
  await visible(page.locator('.temporary-banner'));
  assert.equal(await box.inputValue(),privateText,'Retry recovers the unsaved private text');
  // Once creation succeeds, attachments go to the real temporary thread.
  await select('Private.txt');
  await visible(page.locator('.upload-chip:not(:disabled)').filter({hasText:'Private.txt'}));
  assert.deepEqual((await stats(client)).uploadTargets,[['addFile',null],['addFile','private']]);
  await page.keyboard.press('Control+Shift+Space');
  await visible(page.locator('.voice-toolbar'));
  await client.evaluate(({app})=>app.flowProbe.finishVoice('Synthetic private dictation.'));
  await page.waitForFunction(()=>document.querySelector('#message-box')?.value.includes('Synthetic private dictation.'));
  await box.fill(privateText+' again');
  await toggle.click();
  assert.equal(await box.inputValue(),publicText+'!');
  const {writes,calls}=await stats(client);
  assert.ok(writes.some(([slot,value])=>slot==='new-chat' && value===publicText+'!'));
  assert.ok(!writes.some(([,value])=>value.includes(privateText)));
  assert.ok(!calls.includes('send'));

  // A native settings request is a navigation too. The late private result is cleaned up
  // without taking focus back or copying the abandoned draft anywhere.
  await client.evaluate(({app})=>app.flowProbe.delayCreate());
  await toggle.click(); await box.fill('Abandoned private draft.');
  await client.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('orbit:driveSettings'));
  const settings=page.getByRole('heading',{name:'Settings',exact:true}); await visible(settings);
  await client.evaluate(({app})=>app.flowProbe.releaseCreate());
  for (let tries=0;tries<100 && !(await stats(client)).closedPrivate.includes('late-private');tries++) await page.waitForTimeout(20);
  const final=await stats(client);
  assert.equal(final.closedPrivate.filter(id=>id==='late-private').length,1);
  assert.ok(await settings.isVisible());
  assert.ok(!final.writes.some(([,text])=>text.includes('Abandoned private draft.')));
}
async function queueReturned(client,page){
  const question='Which room has the sundial?', box=page.locator('#message-box');
  const reopen=async ()=>{ await page.reload(); await button(page,'Museum tour').first().click(); await visible(box); await page.waitForTimeout(1500); };
  // Refused before anything was sent: it stays in the queue and waits for the owner, also after reopening.
  const row=page.locator('.queue-strip li');
  await visible(row.getByText('Not sent'));
  await visible(page.getByText('Choose a workspace folder first.'));
  await reopen();
  await visible(row.getByText('Not sent'));
  assert.equal(await sent(client),1,'Reopening must not send a follow-up that came back');
  await row.getByRole('button',{name:'Edit'}).click();
  await page.waitForFunction(text=>document.querySelector('#message-box')?.value===text,question);
  assert.equal(await row.count(),0);
  await reopen();
  assert.equal(await box.inputValue(),question,'Reopening must keep the text');
  await box.press('Enter');
  await visible(page.getByText('The sundial is in room 7.',{exact:true}));
  await reopen();
  assert.equal(await box.inputValue(),'');
  assert.equal(await sent(client),2,'Sent by hand once, so never again on its own');
}
async function queueSaveFailure(client,page){
  // The queued follow-up is sent on its own. It goes back to the queue when Pagoda gives up on it.
  await visible(page.locator('.queue-strip li').getByText('Not sent'));
  await visible(page.getByText('Pagoda could not save the reply.'));
  await page.waitForTimeout(1500);
  assert.equal(await sent(client),1,'A follow-up that was already sent must never be sent again on its own');
}
async function queuePair(client,page){
  // Keep the first hold in flight until the window has painted the error.
  await visible(page.getByText('Pagoda could not save the reply.'));
  await client.evaluate(({app})=>app.flowProbe.releaseCreate());
  const rows=page.locator('.queue-strip li');
  await visible(rows.first().getByText('Not sent'));
  assert.deepEqual(await rows.locator('.queue-text').allInnerTexts(),['Which room has the sundial?','When does the museum close?']);
  assert.equal(await rows.getByRole('button',{name:'Send now'}).count(),1);
  assert.equal(await sent(client),1,'The next follow-up must wait for a decision about the first');
  const positions=await rows.locator('.queue-remove').evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().left));
  assert.equal(positions[0],positions[1],'The row actions stay in the same column');
}
async function queueStrip(client,page){
  const box=page.locator('#message-box'), rows=page.locator('.queue-text');
  const texts=async ()=>(await stats(client)).texts;
  const waiting=async list=>{ await page.waitForFunction(n=>document.querySelectorAll('.queue-text').length===n,list.length); assert.deepEqual(await rows.allInnerTexts(),list); };
  // The empty chat has a message box too, so wait for the saved chat before typing.
  await button(page,'Museum tour').first().click(); await visible(page.getByText('The map is by the entrance.',{exact:true})); await visible(box);
  await box.fill('Tell me about the hall.'); await box.press('Enter'); await visible(button(page,'Stop'));
  for (const text of ['One','Two','Three','Four']) { await box.fill(text); await box.press('Enter'); await page.waitForFunction(()=>document.querySelector('#message-box').value===''); }
  await waiting(['One','Two','Three']);
  assert.ok((await page.locator('.queue-strip').boundingBox()).height<=112);
  await button(page,'1 more').click(); await waiting(['One','Two','Three','Four']);
  assert.ok((await page.locator('.queue-strip').boundingBox()).height<=112);
  // The Up arrow takes the last one back, and the row's own buttons work on that row.
  await box.press('ArrowUp'); await page.waitForFunction(()=>document.querySelector('#message-box').value==='Four');
  await waiting(['One','Two','Three']);
  await page.locator('.queue-strip li').nth(1).getByRole('button',{name:'Remove'}).click(); await waiting(['One','Three']);
  assert.deepEqual(await texts(),['Tell me about the hall.']);
  // Send now stops the reply, goes first, and the rest follows on its own.
  await box.press('Control+Enter');
  await visible(page.getByText('Answer to: Three',{exact:true}));
  assert.deepEqual(await texts(),['Tell me about the hall.','Four','One','Three']);
  assert.equal(await page.locator('.queue-strip').count(),0);
  // Stop leaves what waits alone until the owner sends it.
  await box.fill('Tell me about the hall.'); await box.press('Enter'); await visible(button(page,'Stop'));
  await box.fill('Later'); await box.press('Enter'); await waiting(['Later']);
  await button(page,'Stop').click(); await button(page,'Send message').waitFor(); await page.waitForTimeout(500);
  await waiting(['Later']);
  await page.locator('.queue-strip').getByRole('button',{name:'Send now'}).click();
  await visible(page.getByText('Answer to: Later',{exact:true}));

  // A synthetic paste leaves the system clipboard alone. Only the browser's default action can truncate the text.
  const intercepted=text=>box.evaluate((field,value)=>{
    const clipboardData=new DataTransfer();
    clipboardData.setData('text/plain',value);
    return !field.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}));
  },text);
  await box.fill('Tell me about the hall.'); await box.press('Enter'); await visible(button(page,'Stop'));
  await box.fill('Keep this draft.');
  assert.equal(await intercepted(' today'),false);
  assert.equal(await intercepted('line\n'.repeat(14000)),true);
  await visible(page.getByRole('alert').filter({hasText:'paste again'}));
  assert.equal(await box.inputValue(),'Keep this draft.');
  await button(page,'Stop').click(); await visible(button(page,'Send message'));
  await box.focus();
  assert.equal(await intercepted('界'.repeat(700000)),true);
  await visible(page.getByRole('alert').filter({hasText:'2 MB'}));
  assert.equal((await stats(client)).paste,undefined);
  const full='Room 12 '.repeat(8000);
  await box.fill(full);
  await box.evaluate(field=>field.setSelectionRange(63995,64000));
  assert.equal(await intercepted('Today'),false);
  assert.equal(await intercepted('Monday'),true);
  await visible(page.locator('.upload-chip:not(:disabled)'));
  assert.equal((await stats(client)).paste,'Monday');
  assert.equal(await box.inputValue(),full);
  assert.equal(await page.getByRole('alert').count(),0);
}
const snapshot = client => client.evaluate(({app}) => app.flowProbe.threadSnapshot());
async function queueWrite(client,page){
  const box=page.locator('#message-box');
  const tour=button(page,'Museum tour').first();
  await tour.click();
  await visible(page.getByText('The map is by the entrance.',{exact:true}));
  await box.fill('Tell me about the hall.'); await box.press('Enter'); await visible(button(page,'Stop'));
  await box.fill('When does the tour start?'); await box.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#message-box').value==='');
  await box.fill('And the price?');
  await button(page,'Gallery notes').first().click();
  await page.waitForFunction(()=>document.querySelector('#message-box').value==='');
  await box.fill('Open on Sunday.');
  await client.evaluate(({app})=>app.flowProbe.releaseCreate());
  // Wait for the restored draft to reach the host, whichever chat it went to.
  for(let i=0;i<100 && !(await stats(client)).draft?.text.startsWith('When does');i++) await page.waitForTimeout(20);
  assert.deepEqual((await stats(client)).draft,{slot:'thread:tour',text:'When does the tour start?\nAnd the price?'});
  assert.equal(await box.inputValue(),'Open on Sunday.');
  assert.equal(await page.getByText('Pagoda could not save the message.').count(),0);
  await tour.click();
  await page.waitForFunction(()=>document.querySelector('#message-box').value==='When does the tour start?\nAnd the price?');
  // A second refusal with the original chat open should still explain the problem there.
  await box.press('Enter');
  await visible(page.getByText('Pagoda could not save the message.'));
  assert.equal(await box.inputValue(),'When does the tour start?\nAnd the price?');
  await button(page,'Stop').click();
}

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

/** The price is on screen before anything is sent, and each yes sends one request. */
async function picture(client,page){
  const sent=async()=>(await stats(client)).pictures;
  const shot=name=>process.env.ORBIT_CAPTURE_DIR && page.screenshot({path:process.env.ORBIT_CAPTURE_DIR+'/'+name+'.png'});
  const composer=page.locator('#message-box');
  await visible(composer);
  await composer.fill('/picture A red kite over a green hill');
  await composer.press('Enter');
  const dialog=page.getByRole('dialog',{name:'Make a picture',exact:true});
  await visible(dialog);
  const price=dialog.getByRole('status');
  await visible(price.getByText('charged by OpenAI to your API key',{exact:false}));
  const first=await price.innerText();
  await dialog.getByLabel('Shape').selectOption('wide');
  await dialog.getByLabel('Detail').selectOption('medium');
  assert.notEqual(await price.innerText(),first,'Another size must show another price');
  await shot('picture-dialog');
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(await sent(),[],'Looking at the price must not send anything');

  await button(page,'Add to message').click();
  await button(page,'Make a picture').click();
  await visible(dialog);
  assert.ok(await button(dialog,'Make picture').isDisabled(),'Nothing can be sent without a description');
  await dialog.getByLabel('What should it show?').fill('A red kite');
  await dialog.getByLabel('Shape').selectOption('wide');
  await dialog.getByLabel('Detail').selectOption('medium');
  await button(dialog,'Make picture').dblclick();
  await visible(page.getByText('The provider refused to make this picture.',{exact:false}));
  assert.equal((await sent()).length,1,'A double click must send one request');
  await shot('picture-refused');

  await button(page,'Try again').click();
  await visible(dialog);
  assert.equal((await sent()).length,1,'Try again must show the price first');
  assert.equal(await dialog.getByLabel('What should it show?').inputValue(),'A red kite');
  assert.equal(await dialog.getByLabel('Shape').inputValue(),'wide');
  await button(dialog,'Make picture').click();
  await visible(page.getByAltText('Picture made from your description'));
  await visible(page.getByText('Illustration made by AI', { exact: true }));
  const [one,two]=await sent();
  assert.deepEqual(two,{...one,replaces:'picture-1'});
  assert.equal(one.nanoUsd,33975000);
  await shot('picture-made');
  await page.getByAltText('Picture made from your description').click();
  await visible(page.getByRole('dialog',{name:'Picture.png',exact:true}));
}

/** The code that reads aloud loads on the first click, and a second click stops it. */
async function readAloud(client,page){
  await page.evaluate(()=>{
    window.spoken=[];
    const synthesis={speaking:false,getVoices:()=>[{name:'Museum guide',lang:'en-US',localService:true}],speak:item=>window.spoken.push(item.text),cancel:()=>window.spoken.push('cancel')};
    Object.defineProperty(window,'speechSynthesis',{configurable:true,value:synthesis});
    window.SpeechSynthesisUtterance=class { constructor(text){this.text=text;} };
  });
  await page.getByRole('button',{name:'Observatory reading log',exact:true}).click();
  const reply=page.locator('[data-message-id="observation-1000"]');
  await visible(reply);
  await reply.hover();
  await button(reply,'Read aloud').click();
  await visible(button(reply,'Stop reading'));
  await page.waitForFunction(()=>window.spoken.some(text=>text!=='cancel'));
  await button(reply,'Stop reading').click();
  await visible(button(reply,'Read aloud'));
  assert.deepEqual(await page.evaluate(()=>window.spoken),['cancel','Observation 1000: The notes are in the north gallery.\nThe map is next to the telescope.','cancel']);
  // Stopped before the code has loaded or right after: nothing is read later.
  await page.evaluate(()=>{ window.spoken=[]; });
  await button(reply,'Read aloud').dblclick();
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(()=>window.spoken.at(-1)),'cancel');
}

/** Each place has its own right-click menu: a field, a link, a picture, a chat and a message. */
async function rightClicks(client,page){
  const on=async (target,choose)=>{
    await client.evaluate(({app},label)=>app.flowProbe.choose(label),choose);
    await target.click({button:'right'});
    for (let tries=0;tries<100;tries++) { const {menu}=await stats(client); if (menu) return menu; await page.waitForTimeout(20); }
    throw new Error('No menu opened');
  };
  const row=page.locator('.chat-history-row').first();
  await button(page,'Garden plan').click({button:'right'});
  await visible(row.getByRole('button',{name:'Rename',exact:true}));
  for (const name of ['Pin','Archive','Delete']) await visible(row.getByRole('button',{name,exact:true}));
  await page.keyboard.press('Escape');
  await button(page,'Garden plan').click();
  const asked=page.locator('[data-message-id=asked]'), answered=page.locator('[data-message-id=answered]');
  await visible(answered.getByText('ferns',{exact:true}));
  assert.deepEqual(await on(page.locator('#message-box')),['Cut','Copy','Paste','Select all']);
  assert.deepEqual(await on(answered.getByText('Fern guide')),['Copy link','Open link']);
  assert.deepEqual(await on(asked.locator('img')),['Copy image','Save image']);
  assert.deepEqual(await on(asked.locator('.user-bubble'),'Copy text'),['Copy text','Copy as Markdown','-','Rewind','Fork chat']);
  assert.equal((await stats(client)).clipboard,'What grows in **shade**?','A question is copied as it was typed');
  assert.deepEqual(await on(answered.locator('p'),'Copy text'),['Copy text','Copy as Markdown','-','Fork chat']);
  await page.waitForTimeout(300);
  assert.equal((await stats(client)).clipboard,'Plant ferns first.\n\n- Fern guide');
  await on(answered.locator('p'),'Copy as Markdown');
  await page.waitForTimeout(100);
  assert.match((await stats(client)).clipboard,/\*\*ferns\*\*/);
  await answered.locator('p').selectText();
  assert.deepEqual(await on(answered.locator('p')),['Copy'],'Selected words can be copied on their own');
  await page.evaluate(()=>getSelection().removeAllRanges());
  await on(asked.locator('.user-bubble'),'Rewind');
  await visible(asked.locator('.rewind-menu .flyout'));
  await page.keyboard.press('Escape');
  await on(answered.locator('p'),'Fork chat');
  await visible(page.locator('.chat-history-row.active').getByText('Garden plan copy',{exact:true}));
}

await run('diagrams',diagrams);
await run('diagrams',visuals);
console.log('Diagrams and math passed in both themes, offline.');
await run('accessibility',motion);
console.log('Motion passed: it plays, never holds up a click, and stops when asked.');
await run('phone-reach',phoneReach);
await run('first-ideas',firstIdeas);
console.log('Phone page passed: one click to a code, and what to check when no phone gets through.');
// Fresh processes, storage and provider state on every pass. A failed pass is never retried.
for(let pass=1;pass<=3;pass++){
  await run('app',setupAndChat);
  await run('app',setupThenPhone);
  await run('first-run',firstRun);
  await run('summary-locale',summaryLocale);
  await run('snip',snip);
  await run('quick-reply-error',(client,page)=>quickAskFailure(client,page,false));
  await run('quick-request-error',(client,page)=>quickAskFailure(client,page,true));
  await run('quick-request-error-empty',(client,page)=>quickAskFailure(client,page,true,false));
  await run('double-send',doubleSend);
  await run('create-fails',createFails);
  await run('temporary-opening',temporaryOpening);
  await run('queue-save-failure',queueSaveFailure);
  await run('queue-pair',queuePair);
  await run('queue-returned',queueReturned);
  await run('queue',queueStrip);
  await run('queue-write',queueWrite);
  await run('backup-import',backupImport);
  await run('long-chat',longChat.verifyLongChat);
  await run('long-chat',readAloud);
  await run('context-menu',rightClicks);
  await run('shortcuts',shortcuts);
  await run('shortcuts',tooltips);
  await run('modes',modes);
  await run('approvals',approvals);
  await run('plans',plans);
  await run('changes',changes);
  await run('picture',picture);
  console.log('Desktop UI flows passed: '+pass+'/3');
}
