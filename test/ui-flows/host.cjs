// Unshipped Electron entry point. Only the window/preload under test sees this IPC map.
// No profile, clipboard, captures, model server, phone listener or native credentials are used.
const { app, BrowserWindow, ipcMain, protocol, session } = require('electron');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { resolve, relative, extname, isAbsolute } = require('node:path');
const { encodeChatCode } = require('../../.cache/ui-flows/codec.cjs');
const demoPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP/MAP8HZALLHq9xLwAAAABJRU5ErkJggg==', 'base64');
const root = resolve(__dirname, '../../dist/ui');
const fresh = () => ({firstRun:true, theme:'dark', connections:[], threads:[], prompts:[], personas:[], whatsNew:{available:false, show:false}});
const state = fresh();
const phone = {available:true,enabled:true,listening:true,hosts:['127.0.0.1'],port:19881,devices:[],folders:[]};
const stats = {calls:[], clipboard:'', network:[], languages:[], phoneCode:'', quickQuestions:[]};
const flow = process.argv.find(value => value.startsWith('--flow='))?.slice('--flow='.length);
const quickFailure = flow === 'quick-request-error' ? 'request' : flow === 'quick-reply-error' ? 'reply' : undefined;
let releaseQuickFailure;
let window;
const register = (name, fn) => ipcMain.handle('orbit:' + name, (event,...args) => {
  assert.equal(event.sender,window.webContents);
  stats.calls.push(name);
  return fn(...args);
});
const handle = (name, fn) => register(name, (...args) => ({ok:true,value:fn(...args)}));
handle('initial',()=>state);
handle('interfaceLanguage',locale=>{assert.ok(['en','zh-CN'].includes(locale));stats.languages.push(locale);});
handle('updateReady',()=>false);
handle('phoneStatus',()=>phone);
handle('ollamaStatus',()=>({state:'running',models:['Museum fixture']}));
handle('probeLocal',()=>['Museum fixture']);
handle('testConnection',(connection,key)=>{ assert.equal(connection.model,'Museum fixture'); assert.ok(!key); return 'The in-process model is ready.'; });
handle('saveConnection',(connection,key)=>{ assert.ok(!key); assert.ok(['lmstudio','ollama'].includes(connection.kind)); const next={...connection,id:'museum'}; state.connections=[next]; state.activeConnection=next.id; state.firstRun=false; return next; });
handle('create',mode=>{assert.equal(mode,'chat'); const thread={id:'tour',title:'Museum tour',updated:1,mode,messages:[],steps:[],connectionId:'museum',model:'Museum fixture'}; state.threads=[thread]; return thread;});
handle('send',(id,text,options)=>{const thread=state.threads.find(t=>t.id===id); assert.ok(thread); assert.deepEqual(options.uploads,[]); assert.equal(text,'Which room has the sundial?');
  thread.messages.push({id:'question',role:'user',text},{id:'answer',role:'assistant',text:'The sundial is in room 7.',status:'complete'}); return thread;});
handle('copyChatCode', id=> {stats.clipboard=encodeChatCode(state.threads.find(t=>t.id===id));});
handle('quickInfo',()=>({theme:'dark',model:'Museum fixture'}));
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
    if (quickFailure === 'request') return {ok:false,error:'Orbit could not save the reply.'};
  }
  const failed = number === 1;
  return {ok:true,value:{id:threadId,mode:'chat',messages:[
    {id:'quick-question-' + number,role:'user',text:input},
    {id:messageId,role:'assistant',text:failed ? '' : 'The sundial is in room 7.',
      status:failed ? 'error' : 'done',error:failed ? 'The museum model stopped responding.' : undefined},
  ]}};
});
handle('fleetSnapshot',()=>({now:1,concurrency:3,keys:[],tasks:[],totals:{keys:0,ready:0,cooling:0,requests:0,tokens:0,rateLimits:0,running:0,queued:0}}));
handle('mcpStatus',()=>({servers:[],policies:{}}));
// Record a mistaken start even if the renderer catches the rejected call. Never launch a task.
handle('fleetStartGoal',()=>{throw new Error('A preview tried to start a task');});
handle('fleetPickWorkspace',kind=>{assert.equal(kind,'plan');return 'D:\\MuseumDemo';});
handle('phonePair',()=>{stats.phoneCode='DEMO-OFFER';phone.offer={qr:stats.phoneCode,expires:Date.now()+300000,fingerprint:'DEMO'};phone.qr={size:1,path:'M0 0h1v1H0z'};return phone;});
handle('phoneRevoke',id=>{assert.equal(id,'phone-demo');phone.devices=[];return phone;});
handle('commands',()=>[]);
handle('dictationProbe',()=>({count:0}));
handle('skillProblem',()=>undefined);
handle('quickDropSnip',()=>undefined);
// Never expose a test-control surface over renderer IPC. Only Playwright's main-process driver owns these.
app.flowProbe = {
  stats:()=>structuredClone(stats),
  failQuickRequest() {
    assert.equal(typeof releaseQuickFailure, 'function', 'The first Quick Ask request must be pending');
    const release = releaseQuickFailure;
    releaseQuickFailure = undefined;
    release();
  },
  acceptDemoOffer(code) {assert.equal(code,phone.offer?.qr);delete phone.offer;delete phone.qr;phone.devices=[{id:'phone-demo',name:'Museum phone',fingerprint:'DEMO',added:1,connected:true}];window.webContents.send('orbit:phone');},
  deliverDemoSnip() {window.webContents.send('orbit:quickSnip',{id:'sample',name:'Museum label.png',type:'image/png',size:demoPng.length});},
};
app.enableSandbox();
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('lang','en-US');
app.commandLine.appendSwitch('disable-background-networking');
protocol.registerSchemesAsPrivileged([{scheme:'orbit',privileges:{standard:true,secure:true,supportFetchAPI:true}},{scheme:'orbit-file',privileges:{standard:true,secure:true}}]);
app.whenReady().then(async()=>{
  const ses=session.fromPartition('ui-flow');
  ses.setPermissionRequestHandler((_w,_p,answer)=>answer(false));
  ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']}, (request,next)=>{stats.network.push(new URL(request.url).origin);next({cancel:true});});
  ses.protocol.handle('orbit',async request=>{const url=new URL(request.url); if(url.host!=='app')return new Response(null,{status:404});
    const file=resolve(root,'.'+decodeURIComponent(url.pathname)); const path=relative(root,file);
    if(path.startsWith('..')||isAbsolute(path))return new Response(null,{status:404});
    const type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'}[extname(file)]??'application/octet-stream';
    try{return new Response(await readFile(file),{headers:{'Content-Type':type}});}catch{return new Response(null,{status:404});}});
  ses.protocol.handle('orbit-file',request=>new URL(request.url).pathname==='/sample.thumb.jpg'
    ? new Response(demoPng,{headers:{'Content-Type':'image/png'}})
    : new Response(null,{status:404}));
  window=new BrowserWindow({width:1280,height:840,show:true,webPreferences:{session:ses,contextIsolation:true,sandbox:true,nodeIntegration:false,preload:resolve(__dirname,'../../dist/preload/index.cjs')}});
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',event=>event.preventDefault());
  await window.loadURL('orbit://app/index.html'+(flow === 'snip' || quickFailure ? '?quick-ask' : ''));
}).catch(error=>{console.error(error);app.exit(1);});
