// Unshipped Electron entry point. Only the window/preload under test sees this IPC map.
// No profile, clipboard, captures, model server, phone listener or native credentials are used.
const { app, BrowserWindow, ipcMain, protocol, session } = require('electron');
// Pictures always show the same day and time. This runs before any sample data reads the clock.
if (process.argv.includes('--flow=pictures')) { const fixed = Date.parse(require('./pictures-host.cjs').now); Date.now = () => fixed; }
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { resolve, relative, extname, isAbsolute } = require('node:path');
const { closeSession, contextMenu, messageMenu, CanvasPreviews, visualPage, diagramPage, diagramSample, drawingScript, fixtureData, encodeChatCode, decodeChatBackup, mergeChats, ComposerDrafts, decodeHistory, restoreFollowUps, returnFollowUp, sentByHand, changeQueue, takeFollowUp, currentTurn, undoneChanges } = require('../../.cache/ui-flows/codec.cjs');
const { longChat } = require('./long-chat.cjs');
const { diagramChats } = require('./diagram-chats.cjs');
const { listen, visualChats } = require('./visual-chats.cjs');
const demoPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP/MAP8HZALLHq9xLwAAAABJRU5ErkJggg==', 'base64');
const root = resolve(__dirname, '../../dist/ui');
const fresh = () => ({firstRun:true, theme:'dark', connections:[], threads:[], prompts:[], personas:[], whatsNew:{available:false, show:false}});
const state = fresh();
const phone = {available:true,enabled:true,listening:true,hosts:['127.0.0.1'],port:19881,devices:[],folders:[]};
const stats = {calls:[], clipboard:'', network:[], languages:[], phoneCode:'', quickQuestions:[], files:[]};
const requestedFlow = process.argv.find(value => value.startsWith('--flow='))?.slice('--flow='.length);
const flow = requestedFlow === 'queue-write' ? 'queue' : requestedFlow;
if (flow === 'long-chat') {
  state.firstRun = false;
  state.threads = [longChat()];
}
if (flow === 'context-menu' || flow === 'shortcuts' || flow === 'modes' || flow === 'approvals' || flow === 'plans' || flow === 'changes') {
  state.firstRun = false;
  state.threads = [{id:'garden',title:'Garden plan',updated:1,mode:'chat',steps:[],messages:[
    {id:'asked',role:'user',status:'done',text:'What grows in **shade**?',attachments:[{id:'c'.repeat(32),kind:'image',name:'Garden.png',size:90,mime:'image/png',width:1,height:1}]},
    {id:'answered',role:'assistant',status:'done',text:'Plant **ferns** first.\n\n- [Fern guide](https://example.com/ferns)'}]}];
}
if (flow === 'approvals') state.threads.push(...[['tests','Run the tests','npm test',[]],['lint','Check the style','npm run lint',[]],['build','Clear the build','Remove-Item build -Recurse',['Deletes folders and everything inside them']]].map(([id,title,command,risks])=>({
  id,title,updated:2,mode:'act',workspace:'C:/Harbor',workspaceId:'1:2',steps:[{id:id+'-step',name:'run_command',shell:true,status:'pending',callId:id+'-call',params:{command},risks,standing:id==='lint'}],
  messages:[{id:id+'-asked',role:'user',status:'done',text:'Go on'},{id:id+'-call-turn',role:'assistant',status:'done',text:'The next step.',toolCalls:[{id:id+'-call',name:'run_command',arguments:'{}'}]}]})));
if (flow === 'modes') state.threads.push({id:'harbor',title:'Harbor survey',updated:2,mode:'plan',workspace:'C:/Harbor',workspaceId:'1:2',steps:[],messages:[]},{id:'boat',title:'Boat trip',updated:1,mode:'chat',steps:[],messages:[{id:'boat-asked',role:'user',status:'done',text:'Where to?'}]});
if (flow === 'shortcuts') state.threads.push(...['Museum notes','Boat trip'].map(title=>({id:title,title,updated:1,mode:'chat',steps:[],messages:[{id:title+'-asked',role:'user',status:'done',text:'Where to?'}]})));
if (flow === 'summary-locale') {
  const text='The museum visit starts in the courtyard.';
  state.firstRun=false;
  state.threads=[{id:'museum-summary',title:'Museum notes',updated:1,mode:'chat',steps:[],
    summary:{text,replaced:1},messages:[{id:'summary',role:'assistant',notice:'summary',text}]}];
}
if (flow === 'backup-import') {
  state.firstRun = false;
  state.activeConnection = 'museum';
  state.connections = [{id:'museum',name:'Museum local',kind:'lmstudio',model:'Museum fixture',url:'http://127.0.0.1:1234/v1'}];
  state.threads = [
    {id:'original',title:'Original notebook',updated:3,mode:'chat',connectionId:'museum',model:'Museum fixture',steps:[],
      messages:[{id:'original-question',role:'user',text:'Where is the map?'},{id:'original-reply',role:'assistant',text:'The map is by the entrance.',status:'done'}]},
    {id:'tickets',title:'Ticket notes',updated:2,mode:'chat',connectionId:'museum',model:'Museum fixture',steps:[],
      messages:[{id:'tickets-question',role:'user',text:'When is the next tour?'}]},
  ];
}
if (flow === 'diagrams') Object.assign(state,fixtureData('dark','canvas-diagram'),{firstRun:false,whatsNew:{available:false,show:false}},{threads:[...visualChats, ...diagramChats(diagramSample)]});
const paidFlow = ['double-send','create-fails','queue-save-failure','queue-pair','queue-returned','queue'].includes(flow);
let stopReply;
if (paidFlow) {
  state.firstRun = false;
  state.activeConnection = 'museum';
  state.connections = [{id:'museum',name:'Museum local',kind:'lmstudio',model:'Museum fixture',url:'http://127.0.0.1:1234/v1'}];
}
if (['queue-save-failure','queue-pair','queue-returned','queue'].includes(flow)) state.threads = [{id:'tour',title:'Museum tour',updated:1,mode:'chat',connectionId:'museum',model:'Museum fixture',steps:[],
  ...(flow === 'queue' ? {} : { queued:['Which room has the sundial?'] }),
  messages:[{id:'q',role:'user',text:'Where is the map?'},{id:'a',role:'assistant',text:'The map is by the entrance.',status:'done'}]}];
if (flow === 'queue-pair') state.threads[0].queued.push('When does the museum close?');
let releaseCreate;
const createGate = new Promise(resolve => { releaseCreate = resolve; });
const first = {id:'import-statue',title:'Statue notes',updatedAtEpochMs:6,
  messages:[{role:'user',content:'Read the plaque.',status:'DONE'},{role:'assistant',content:'Bronze, nineteenth century.',status:'DONE'}]};
const second = {id:'import-telescope',title:'Telescope notes',updatedAtEpochMs:5,
  messages:[{role:'user',content:'Where is the telescope?',status:'DONE'},{role:'assistant',content:'In the astronomy gallery.',status:'DONE'}]};
const backup = (conversations) => JSON.stringify({format:'hydrogen-chat-backup',version:1,conversations});
const samples = {
  damaged: backup([first,{id:second.id,title:second.title,updatedAtEpochMs:second.updatedAtEpochMs}]),
  corrected: backup([first,second]),
};
let resolvePick;
let notifyPick;
const quickFailure = flow === 'quick-request-error' || flow === 'quick-request-error-empty' ? 'request' : flow === 'quick-reply-error' ? 'reply' : undefined;
let releaseQuickFailure;
let window;
const register = (name, fn) => ipcMain.handle('orbit:' + name, (event,...args) => {
  assert.equal(event.sender,window.webContents);
  stats.calls.push(name);
  return fn(...args);
});
const handle = (name, fn) => register(name, (...args) => ({ok:true,value:fn(...args)}));
handle('viewing', () => undefined);
handle('dismissSetup', () => { state.firstRun = false; });
// The queue and drafts are the app's own code on an in-memory disk. Each opening after the first reads that disk again.
const disk = {history:'',drafts:'{"chats":[],"quick":""}'};
let drafts;
const save = async () => { disk.history = JSON.stringify(state); };
if (flow === 'queue-returned' || flow === 'queue') {
  register('initial',async ()=>{
    if (disk.history) Object.assign(state,decodeHistory(disk.history).data);
    drafts = new ComposerDrafts(state,async text=>{disk.drafts=text;},error=>{throw error;});
    drafts.restore(JSON.parse(disk.drafts));
    await restoreFollowUps(state.threads,drafts,save,()=>false);
    return {ok:true,value:{...state,chatDrafts:drafts.chatDrafts}};
  });
  handle('chatDraft',(slot,text)=>drafts.setChat(slot,text));
} else {
handle('initial',()=>state);
handle('chatDraft',()=>undefined);
}
if (flow === 'backup-import') register('importBackup',async ()=>{
  assert.equal(resolvePick,undefined);
  const picked = await new Promise(resolve => {
    resolvePick = resolve;
    notifyPick?.();
    notifyPick = undefined;
  });
  if (picked === 'cancel') return {ok:true,value:undefined};
  assert.ok(Object.hasOwn(samples,picked));
  try {
    const imported = decodeChatBackup(samples[picked]);
    const merged = mergeChats(state.threads,imported);
    state.threads = merged.threads;
    return {ok:true,value:{added:merged.added,skipped:merged.skipped,data:state}};
  } catch(error) {
    // The trusted app channel returns a plain Error's message, not its stack.
    if (!(error instanceof Error)) throw error;
    return {ok:false,error:error.message};
  }
});
handle('interfaceLanguage',locale=>{assert.ok(['en','zh-CN'].includes(locale));stats.languages.push(locale);});
handle('updateReady',()=>false);
handle('removeOnClose',()=>undefined);
handle('allowed',()=>({grants:[],offers:[]}));
if (flow === 'approvals') {
  stats.decided = [];
  handle('gitChanges', () => ({ repository: false, files: [] }));
  handle('decideTool', (id, stepId, yes, note, confirmed) => {
    const thread = state.threads.find(item => item.id === id), step = thread.steps.find(item => item.id === stepId);
    stats.decided.push([id, yes, confirmed, note ?? null]);
    Object.assign(step, { status: yes ? 'approved' : 'rejected', decision: yes ? 'once' : 'no' });
    thread.messages.push({ id: id + '-result', role: 'tool', status: 'done', toolId: step.callId, text: 'Result' });
    return thread;
  });
  const allowed = { grants: [], offers: [] }, tell = () => window.webContents.send('orbit:allowed', allowed);
  handle('allowInProject', (id, stepId) => {
    const thread = state.threads.find(item => item.id === id), step = thread.steps.find(item => item.id === stepId);
    stats.decided.push([id, 'project']);
    Object.assign(step, { status: 'approved', decision: 'project' });
    thread.messages.push({ id: id + '-result', role: 'tool', status: 'done', toolId: step.callId, text: 'Result' });
    allowed.grants = [{ id: 'g', folderId: thread.workspaceId, folder: thread.workspace, command: step.params.command, granted: 1, used: 1 }];
    allowed.offers = [thread.workspaceId];
    tell();
    return thread;
  });
  handle('removeGrant', id => { stats.decided.push(['removed', id]); allowed.grants = []; tell(); });
  handle('dismissEditOffer', id => { stats.decided.push(['dismissed', id]); allowed.offers = []; tell(); });
}
if (flow === 'changes') {
  stats.undone = [];
  state.connections = [{ id: 'museum', name: 'Museum local', kind: 'lmstudio', model: 'Museum fixture', url: 'http://127.0.0.1:1234/v1' }];
  state.activeConnection = 'museum';
  const before = Array.from({ length: 20 }, (_, line) => 'Page ' + line + '\n').join('');
  const step = (id, path, before, after) => ({ id, name: 'edit_file', params: { path }, callId: id, status: 'approved', checkpoint: true, output: 'Updated ' + path + '.', turn: 'ask', changes: [{ path, before, after }] });
  state.threads.push({ id: 'tides', title: 'Tide pages', updated: 9, mode: 'act', workspace: 'C:\\Orbit\\guide', workspaceId: '1:2',
    steps: [step('one', 'guide.md', before, before.replace('Page 2\n', 'Page two\n').replace('Page 15\n', 'Page fifteen\n')), step('two', 'new.md', null, 'Tides\n')],
    messages: [{ id: 'ask', role: 'user', status: 'done', text: 'Correct the pages' }, ...['one', 'two'].map(id => ({ id: id + '-done', role: 'tool', toolId: id, status: 'done', text: 'Updated.' })), { id: 'end', role: 'assistant', status: 'done', text: 'Both pages are right.' }] });
  handle('gitChanges', () => ({ repository: false, files: [] }));
  handle('undoWork', (id, choice) => {
    const thread = state.threads.find(item => item.id === id), turn = currentTurn(thread.messages);
    stats.undone.push([id, choice]);
    const changes = undoneChanges(thread.steps, turn, choice);
    thread.steps = [...thread.steps, { id: 'undo-' + thread.steps.length, name: 'restore', params: {}, status: 'approved', checkpoint: true, output: 'Restored.', turn, changes }];
    return thread;
  });
}
if (flow === 'plans') {
  stats.plans = [];
  state.connections = [{ id: 'museum', name: 'Museum local', kind: 'lmstudio', model: 'Museum fixture', url: 'http://127.0.0.1:1234/v1' }];
  state.activeConnection = 'museum';
  const plan = 'The guide has no tides.\n\n1. Read `guide.md`.\n2. Add the tides. (after 1)\n\nNothing else changes.';
  state.threads.push(...['First', 'Second'].map((name, index) => ({ id: 'plan-' + index, title: name + ' visit', updated: 5 - index, mode: 'plan', workspace: 'C:\\Orbit\\guide', workspaceId: '1:2', steps: [],
    messages: [{ id: 'ask-' + index, role: 'user', status: 'done', text: name + ' visit' }, { id: 'reply-' + index, role: 'assistant', status: 'done', text: plan }] })));
  handle('gitChanges', () => ({ repository: false, files: [] }));
  handle('startAct', (id, revision, choice) => {
    stats.plans.push([id, revision, choice]);
    const thread = state.threads.find(item => item.id === id);
    thread.messages.push({ id: id + '-go', role: 'user', status: 'done', text: (choice.text ? 'I changed the plan and accept it as follows.' : 'I accept the following plan.') + ' Propose the first step.\n\n' + (choice.text ?? plan) }, { id: id + '-end', role: 'assistant', status: 'done', text: 'Working on it.' });
    return Object.assign(thread, { mode: 'act' });
  });
}
if (flow === 'modes') {
  const task = id => state.threads.find(thread => thread.id === id);
  stats.chips = [];
  let visits = 0;
  register('files', (_id, deep) => {
    if (!deep) return {ok:true, value:[]};
    if (++visits === 1) return {ok:false, error:'EACCES'};
    return {ok:true, value:visits === 2 ? [] : [{kind:'file',path:'guide.md'}]};
  });
  handle('gitChanges', () => ({ repository: false, files: [] }));
  handle('setMode', (id, mode) => { stats.chips.push(mode); return Object.assign(task(id), { mode }); });
  handle('setAccess', (id, level) => { stats.chips.push(level); const policy = level === 'edit' ? { edit_file: 'allow', write_file: 'allow' } : {}; return level === 'full' ? task(id) : Object.assign(task(id), { options: { policy } }); });
}
if (flow === 'shortcuts') {
  handle('rename',(id,title)=>Object.assign(state.threads.find(thread=>thread.id===id),{title}));
  handle('remove',id=>{state.threads=state.threads.filter(thread=>thread.id!==id);});
}
handle('phoneStatus',()=>phone);
handle('ollamaStart',()=>({state:'running',models:['Museum fixture']}));
handle('ollamaStatus',()=>({state:'running',models:['Museum fixture']}));
handle('probeLocal',()=>['Museum fixture']);
handle('localContext',()=>undefined);
// Closing Settings resets the preview. This offline fixture never enables Drive.
handle('driveEnable',enabled=>{assert.equal(enabled,false);});
handle('driveAllowed',remove=>{assert.equal(remove,undefined);return [];});
handle('testConnection',(connection,key)=>{ assert.equal(connection.model,'Museum fixture'); assert.ok(!key); return 'The in-process model is ready.'; });
handle('saveConnection',(connection,key)=>{ assert.ok(!key); assert.ok(['lmstudio','ollama'].includes(connection.kind)); const next={...connection,id:'museum'}; state.connections=[next]; state.activeConnection=next.id; state.firstRun=false; return next; });
if (paidFlow) {
  register('create',async mode=>{
    assert.equal(mode,'chat');
    if (flow === 'create-fails' && stats.calls.filter(call=>call==='create').length === 1) return {ok:false,error:'Pagoda could not save the chat.'};
    // Hold every new chat until the driver has pressed twice, as a slow disk would.
    await createGate;
    const thread={id:'tour-'+(state.threads.length+1),title:'Museum tour',updated:1,mode,messages:[],steps:[]};
    state.threads=[thread,...state.threads];
    return {ok:true,value:thread};
  });
  register('send',async (id,text,options)=>{
    // The model answered, then the chat could not be saved: the request was already paid for.
    if (flow === 'queue-save-failure' || flow === 'queue-pair') return {ok:false,error:'Pagoda could not save the reply.'};
    const thread=state.threads.find(t=>t.id===id);
    // A missing connection or folder, or a file that is too large, stops a follow-up before it leaves the queue.
    if (flow === 'queue-returned' && options.fromQueue) return {ok:false,error:'Choose a workspace folder first.'};
    if (options.fromQueue) takeFollowUp(thread,text); else sentByHand(thread,text);
    if (flow === 'queue') {
      stats.texts = [...stats.texts ?? [], text];
      // A long reply runs until it is stopped; every other one comes at once.
      const cancelled = text === 'Tell me about the hall.' && await new Promise(resolve => { stopReply = () => resolve(true); });
      thread.messages.push({id:'question-'+stats.texts.length,role:'user',text},{id:'answer-'+stats.texts.length,role:'assistant',text:cancelled ? 'The hall has' : 'Answer to: '+text,status:cancelled ? 'cancelled' : 'done'});
      await save();
      return {ok:true,value:thread};
    }
    thread.messages=[{id:'question-'+id,role:'user',text},{id:'answer-'+id,role:'assistant',text:'The sundial is in room 7.',status:'done'}];
    await save();
    return {ok:true,value:thread};
  });
  if (flow === 'queue') register('addFile',async (name,bytes)=>{
    stats.paste = Buffer.from(bytes).toString();
    return {ok:true,value:{id:'pasted',kind:'text',name,size:bytes.length,chars:stats.paste.length}};
  });
  register('stop',async ()=>{stopReply?.(); return {ok:true};});
  register('changeQueue',async (id,change,value)=>{
    if (flow === 'queue-pair' && change === 'hold') await createGate;
    const thread=state.threads.find(t=>t.id===id);
    if (changeQueue(thread,change,value)) stopReply?.();
    await save();
    return {ok:true,value:{queued:thread.queued,queueHeld:thread.queueHeld}};
  });
  register('returnQueued',async (id,value,draft)=>{
    if (flow !== 'queue-save-failure') await returnFollowUp(state.threads.find(t=>t.id===id),value,draft,drafts,save,()=>false);
    const {queued,queueHeld}=state.threads.find(t=>t.id===id);
    return {ok:true,value:{queued,queueHeld}};
  });
} else {
handle('create',mode=>{if (flow === 'modes') { const made={id:'made-'+state.threads.length,title:'New '+mode,updated:Date.now(),mode,messages:[],steps:[]}; state.threads.unshift(made); return made; } assert.equal(mode,'chat'); const thread={id:'tour',title:'Museum tour',updated:1,mode,messages:[],steps:[],connectionId:'museum',model:'Museum fixture'}; state.threads=[thread]; return thread;});
handle('send',(id,text,options)=>{const thread=state.threads.find(t=>t.id===id); assert.ok(thread); assert.deepEqual(options.uploads,[]);
  if (text.startsWith('This diagram can’t be drawn.')) { thread.messages.push({id:'fix',role:'user',text},{id:'fixed',role:'assistant',status:'done',text:'```mermaid\nflowchart LR\n  A[Start] --> B\n```'}); return thread; }
  if (flow === 'diagrams' || flow === 'plans' || flow === 'changes') { thread.messages.push({id:'more-'+thread.messages.length,role:'user',text},{id:'done-'+thread.messages.length,role:'assistant',status:'done',text:'Here is more.'}); return thread; }
  assert.equal(text,'Which room has the sundial?');
  thread.messages.push({id:'question',role:'user',text},{id:'answer',role:'assistant',text:'The sundial is in room 7.',status:'complete'}); return thread;});
}
handle('profiles', ()=> ({current:'main',profiles:[{id:'main',name:''}]}));
handle('copyDiagnostics', ()=> {stats.clipboard='Pagoda 0.0.0';});
handle('copyChatCode', id=> {stats.clipboard=encodeChatCode(state.threads.find(t=>t.id===id));});
handle('quickInfo',()=>({theme:'dark',model:'Museum fixture',draft:stats.quickDraft}));
handle('quickDraft',text=>{stats.quickDraft=text;});
handle('quickResize',()=>undefined);
register('quickSend', async input => {
  if (!quickFailure) {
    const {text,snip} = input;
    assert.equal(text,'What is in this picture?');
    assert.equal(snip,'sample');
    return {ok:true,value:{id:'snip-thread',mode:'chat',messages:[{id:'sq',role:'user',text},{id:'sa',role:'assistant',text:'A painted sundial.'}]}};
  }
  assert.equal(typeof input, 'string');
  const number = stats.quickQuestions.push(input);
  const threadId = 'quick-thread-' + number;
  const messageId = 'quick-reply-' + number;
  if (number === 1) {
    // This never resolves on a timer. The driver releases it after the second draft is visible.
    await new Promise(resolve => {
      releaseQuickFailure = resolve;
      window.webContents.send('orbit:stream', {threadId,messageId,waiting:true});
    });
    window.webContents.send('orbit:stream', {threadId,messageId,done:true});
    if (quickFailure === 'request') return {ok:false,error:'Pagoda could not save the reply.'};
  }
  const failed = number === 1;
  return {ok:true,value:{id:threadId,mode:'chat',messages:[
    {id:'quick-question-' + number,role:'user',text:input},
    {id:messageId,role:'assistant',text:failed ? '' : 'The sundial is in room 7.',
      status:failed ? 'error' : 'done',error:failed ? 'The museum model stopped responding.' : undefined},
  ]}};
});
handle('fleetSnapshot',()=>({now:1,concurrency:3,keys:[],tasks:[],totals:{keys:0,ready:0,cooling:0,requests:0,tokens:0,rateLimits:0,running:0,queued:0}}));
handle('mcpStatus',()=>({servers:[],problems:[],policies:{}}));
// The app's own preview store, page and policy, with the script from the build.
const previews = new CanvasPreviews();
register("previewDiagram",async (source,kind)=>{
  // Mermaid stops itself on large work, so a script that never ends stands in for one that doesn't.
  const {body,csp}=diagramPage(source,source.includes('Never finishes') ? 'for(;;);' : await drawingScript(kind === "chart" ? "chart" : "diagram",resolve(__dirname,"../../dist")));
  return {ok:true,value:previews.add(body,csp)};
});
register("previewVisual",async (html,libraries)=>{
  const {body,csp}=await visualPage(html,libraries,resolve(__dirname,"../../dist"));
  return {ok:true,value:previews.add(body,csp)};
});
// The names a real save dialog would return. Making the files is tested by scripts/document-e2e.mjs.
handle('proposeDocument',(text,format,title)=>{stats.files.push([text,format,title]);return {id:'file-'+stats.files.length,path:'D:\\MuseumDemo\\file.'+format};});
handle('proposeChatExport',(id,format)=>{stats.files.push([id,format]);return {id:'file-'+stats.files.length,path:'D:\\MuseumDemo\\chat.'+format};});
handle('decideSave',(id,approved)=>{stats.files.push([id,approved]);});
handle('releaseCanvas',id=>previews.delete(id));
handle('artifactEdit',(id,key,source)=>{const thread=state.threads.find(t=>t.id===id); thread.artifactEdits={...thread.artifactEdits,[key]:source}; return source;});
handle('copy',text=>{stats.clipboard=text;});
// A native menu can't be clicked from a test. The flow reads its items and says which one is chosen.
handle('messageMenu',request=>{let chosen; const items=messageMenu(request,choice=>{chosen=choice;}); stats.menu=items.map(item=>item.label??'-'); items.find(item=>item.label===stats.choose)?.click(); return chosen;});
handle('fork',id=>{const copy={...state.threads.find(t=>t.id===id),id:'copy',title:'Garden plan copy'}; state.threads.unshift(copy); return copy;});
// Record a mistaken start even if the renderer catches the rejected call. Never launch a task.
handle('fleetStartGoal',()=>{throw new Error('A preview tried to start a task');});
handle('fleetPickWorkspace',kind=>{assert.equal(kind,'plan');return 'D:\\MuseumDemo';});
handle('phonePair',()=>{stats.phoneCode='DEMO-OFFER';phone.offer={qr:stats.phoneCode,expires:Date.now()+300000,fingerprint:'DEMO'};phone.qr={size:1,path:'M0 0h1v1H0z'};return phone;});
handle('phoneSettings',({enabled})=>{Object.assign(phone,{enabled,listening:enabled});return phone;});
handle('phoneCheck',()=>({answers:true,host:'192.168.1.5',network:'public'}));
handle('phoneFirewall',()=>undefined);
handle('phoneRevoke',id=>{assert.equal(id,'phone-demo');phone.devices=[];return phone;});
handle('commands',()=>[]);
handle('dictationProbe',()=>({count:0}));
handle('skillProblem',()=>undefined);
handle('quickDropSnip',()=>undefined);
// Never expose a test-control surface over renderer IPC. Only Playwright's main-process driver owns these.
app.flowProbe = {
  releaseCreate:()=>releaseCreate(),
  stats:()=>structuredClone(stats),
  choose:label=>{stats.choose=label;stats.menu=undefined;},
  takeNetwork:()=>stats.network.splice(0),
  threadSnapshot:()=>structuredClone(state.threads),
  async finishPick(choice) {
    if (!resolvePick) await new Promise((ready,failed)=>{
      const timeout=setTimeout(()=>{notifyPick=undefined;failed(new Error('The library did not open its picker'));},5000);
      notifyPick=()=>{clearTimeout(timeout);ready();};
    });
    const resolve=resolvePick;
    assert.equal(typeof resolve,'function');
    resolvePick=undefined;
    resolve(choice);
  },
  failQuickRequest() {
    assert.equal(typeof releaseQuickFailure, 'function', 'The first Quick Ask request must be pending');
    const release = releaseQuickFailure;
    releaseQuickFailure = undefined;
    release();
  },
  phoneState(connected, enabled = true) {
    Object.assign(phone.devices[0], { connected, lastSeen: Date.now() - 300000 });
    Object.assign(phone, { enabled, listening: enabled });
    window.webContents.send('orbit:phone');
  },
  phoneOff() {state.firstRun=false;Object.assign(phone,{enabled:false,listening:false});},
  acceptDemoOffer(code) {assert.equal(code,phone.offer?.qr);delete phone.offer;delete phone.qr;phone.devices=[{id:'phone-demo',name:'Museum phone',fingerprint:'DEMO',added:1,connected:true}];window.webContents.send('orbit:phone');},
  deliverDemoSnip() {window.webContents.send('orbit:quickSnip',{id:'sample',name:'Museum label.png',type:'image/png',size:demoPng.length});},
};
// First run, one path at a time. `begin` starts over as a new install, and `outbound` keeps what each call was about.
if (flow === 'first-run') {
  let pc;
  const replace = (name,fn) => { ipcMain.removeHandler('orbit:'+name); register(name, async (...args)=>{ try { return {ok:true,value:await fn(...args)}; } catch(error) { return {ok:false,error:error.message}; } }); };
  const note = (name,connection,key) => stats.outbound.push([name,connection.kind,connection.model,Boolean(key)]);
  app.flowProbe.begin = next => {
    pc = {ollama:{state:'missing',models:[]},lmstudio:[],codex:'missing',recognizers:0,...next};
    Object.assign(state,fresh()); delete state.activeConnection;
    stats.calls.length=0; stats.outbound=[];
  };
  app.flowProbe.change = next => { Object.assign(pc,next); };
  app.flowProbe.begin();
  replace('ollamaStatus',()=>pc.ollama);
  replace('ollamaDownload',()=>undefined);
  replace('openPrivacy',()=>undefined);
  replace('ollamaPull',()=>(pc.ollama={state:'running',models:['ministral-3:3b']}));
  replace('ollamaStart',()=>(pc.ollama={state:'running',models:[]}));
  replace('ollamaCancel',()=>undefined);
  replace('cloudModel',()=>false);
  replace('probeLocal',kind=>{ if (kind==='ollama') return pc.ollama.models; if (!pc.lmstudio) throw new Error('Nothing is listening at this address.'); return pc.lmstudio; });
  replace('codexStatus',()=>pc.codex);
  replace('codexLogin',()=>(pc.codex='signed-in'));
  replace('models',(connection,key)=>{ note('models',connection,key); return ['demo-model']; });
  replace('testConnection',(connection,key)=>{ note('testConnection',connection,key); return 'The in-process model is ready.'; });
  replace('saveConnection',connection=>{ const next={...connection,id:'museum'}; state.connections=[next]; state.activeConnection=next.id; state.firstRun=false; return next; });
  replace('dismissSetup',()=>{ state.firstRun=false; });
  replace('dictationProbe',()=>({type:'probe',count:pc.recognizers,culture:'en-US'}));
  replace('dictationStart',()=>undefined);
  replace('dictationStop',()=>undefined);
}
// A made-up image service: it refuses the first picture and makes the second. Every request is kept with the price it carried.
const kite = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1536 1024" width="1536" height="1024"><rect width="1536" height="1024" fill="#8fc1e3"/><path d="M0 820Q400 700 800 800T1536 760V1024H0Z" fill="#4d7f52"/><path d="M900 160 1080 400 900 640 720 400Z" fill="#c8372d"/><path d="M900 640Q820 760 640 860" stroke="#fff" stroke-width="8" fill="none"/></svg>';
if (flow === 'picture') {
  state.firstRun = false;
  state.activeConnection = 'museum';
  state.connections = [{id:'museum',name:'Museum local',kind:'lmstudio',model:'Museum fixture',url:'http://127.0.0.1:1234/v1'},
    {id:'openai',name:'OpenAI',kind:'openai',model:'gpt-5-mini',url:'https://api.openai.com/v1',keyMask:'••••'},
    {id:'google',name:'Google Gemini',kind:'google',model:'gemini-3-flash',url:'https://generativelanguage.googleapis.com/v1beta/openai',keyMask:'••••'}];
  stats.pictures = [];
  handle('makePicture',(id,request)=>{
    const thread=state.threads.find(item=>item.id===id), number=stats.pictures.push(request);
    const {model,shape,detail,prompt}=request, picture={model,shape,detail};
    thread.messages=[{id:'asked',role:'user',status:'done',text:prompt,displayOnly:true},{id:'picture-'+number,role:'assistant',text:'',displayOnly:true,model,provider:'OpenAI',picture,
      ...(number===1 ? {status:'error',error:'The provider refused to make this picture. Describe it differently, then try again.'}
        : {status:'done',usage:{input:10,output:1132,total:1142,estimatedUsd:.03401},attachments:[{id:'b'.repeat(32),kind:'image',name:'Picture.png',size:90000,mime:'image/png',width:1536,height:1024}]})}];
    return thread;
  });
}
const scenes = flow === 'accessibility' || flow === 'pictures';
const sceneHost = {
  app, state, phone,
  replace:(name,fn)=>{ ipcMain.removeHandler('orbit:'+name); register(name, async (...args)=>{ try { return {ok:true,value:await fn(...args)}; } catch(error) { return {ok:false,error:error.message}; } }); },
  send:(name,...values)=>window.webContents.send('orbit:'+name,...values),
};
if (flow === 'temporary-opening') {
  // Synthetic recognizer events exercise the real draft path without using a microphone.
  sceneHost.replace('dictationProbe',()=>({count:1}));
  sceneHost.replace('dictationStart',session=>{
    stats.voiceSession=session;
    sceneHost.send('dictation',{type:'ready',session});
  });
  app.flowProbe.finishVoice=text=>{
    for (const event of [{type:'final',text},{type:'done'}]) sceneHost.send('dictation',{...event,session:stats.voiceSession});
  };
  sceneHost.replace('dictationStop',(session,cancel)=>{
    stats.voiceStop={session,cancel};
  });
  stats.uploadTargets = [];
  for (const action of ['addFile','addImage']) sceneHost.replace(action,(name,bytes,thread)=>{
    stats.uploadTargets.push([action,thread??null]);
    return {id:'fixture-'+stats.uploadTargets.length,kind:'text',name,size:bytes.length,chars:bytes.length};
  });
  handle('removeUpload',()=>undefined);
  state.firstRun = false;
  stats.writes = []; stats.closedPrivate = [];
  let gate=createGate;
  app.flowProbe.delayCreate=()=>{ gate=new Promise(resolve=>{ releaseCreate=resolve; }); };
  handle('closeTemporary',id=>{
    assert.equal(id,['private','late-private'][stats.closedPrivate.length]); stats.closedPrivate.push(id);
    state.threads=state.threads.filter(thread=>thread.id!==id);
  });
  let created = 0;
  sceneHost.replace('chatDraft', (slot,text) => { stats.writes.push([slot,text]); });
  sceneHost.replace('create', async (mode,options) => {
    assert.equal(mode,'chat'); assert.equal(options?.temporary,true);
    await gate;
    if (++created === 1) throw new Error('Could not open the temporary chat.');
    const thread={id:created===2?'private':'late-private',title:'Temporary chat',updated:2,mode,temporary:true,messages:[],steps:[]};
    state.threads=[thread]; return thread;
  });
}
if (requestedFlow === 'queue-write') {
  state.threads.push({ ...state.threads[0], id:'gallery', title:'Gallery notes', messages:[] });
  sceneHost.replace('changeQueue',async ()=>{
    await createGate;
    throw new Error('Pagoda could not save the message.');
  });
  sceneHost.replace('chatDraft',(slot,text)=>{
    drafts.setChat(slot,text);
    stats.draft={slot,text};
  });
}
if (scenes) require('./accessibility-host.cjs')(sceneHost);
if (flow === 'pictures') require('./pictures-host.cjs').scenes(sceneHost);
app.enableSandbox();
app.disableHardwareAcceleration();
if (scenes) for (const name of ['disable-renderer-backgrounding','disable-backgrounding-occluded-windows']) app.commandLine.appendSwitch(name);
app.commandLine.appendSwitch('lang','en-US');
app.commandLine.appendSwitch('disable-background-networking');
protocol.registerSchemesAsPrivileged([{scheme:'orbit',privileges:{standard:true,secure:true,supportFetchAPI:true}},{scheme:'orbit-file',privileges:{standard:true,secure:true}},{scheme:'orbit-preview',privileges:{standard:true,secure:true}}]);
app.whenReady().then(async()=>{
  const ses=session.fromPartition('ui-flow');
  await closeSession(app, ses);
  if (state.threads?.some(thread => thread.title === 'Ways out')) await listen(state.threads, stats);
  ses.setPermissionRequestHandler((_w,_p,answer)=>answer(false));
  ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']}, (request,next)=>{stats.network.push(new URL(request.url).origin);next({cancel:true});});
  ses.protocol.handle('orbit',async request=>{const url=new URL(request.url); if(url.host!=='app')return new Response(null,{status:404});
    const file=resolve(root,'.'+decodeURIComponent(url.pathname)); const path=relative(root,file);
    if(path.startsWith('..')||isAbsolute(path))return new Response(null,{status:404});
    const type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'}[extname(file)]??'application/octet-stream';
    try{return new Response(await readFile(file),{headers:{'Content-Type':type}});}catch{return new Response(null,{status:404});}});
  ses.protocol.handle('orbit-preview',request=>previews.handle(request.url,request.method));
  ses.protocol.handle('orbit-file',request=>flow === 'picture' ? new Response(kite,{headers:{'Content-Type':'image/svg+xml'}}) : flow === 'pictures' ? require('./pictures-host.cjs').photo(new URL(request.url).pathname) : flow === 'context-menu' || new URL(request.url).pathname==='/sample.thumb.jpg'
    ? new Response(demoPng,{headers:{'Content-Type':'image/png'}})
    : new Response(null,{status:404}));
  window=new BrowserWindow({width:1280,height:840,show:true,webPreferences:{session:ses,contextIsolation:true,sandbox:true,nodeIntegration:false,preload:resolve(__dirname,'../../dist/preload/index.cjs')}});
  // Several accessibility windows share a screen. A covered window would otherwise draw one frame a second.
  if (scenes) window.webContents.setBackgroundThrottling(false);
  window.webContents.on('context-menu',(_event,params)=>{stats.menu=contextMenu(params,true,{}).map(item=>item.label??'-');});
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',event=>event.preventDefault());
  window.webContents.on('will-frame-navigate',event=>{if(event.isMainFrame||!previews.has(event.url))event.preventDefault();});
  // A driver that opens other pages waits for this first, or its own page would cancel the load and end the app.
  await (app.flowProbe.loaded=window.loadURL('orbit://app/index.html'+(flow === 'snip' || quickFailure ? '?quick-ask' : '')));
}).catch(error=>{console.error(error);app.exit(1);});
