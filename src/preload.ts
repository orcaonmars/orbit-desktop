import type { DictationEvent } from './dictation-types';
import { contextBridge, ipcRenderer } from 'electron';
import type { Orbit, StreamEvent, Thread } from './shared';

const orbit: Orbit = {
  showHistoryFile: () => ipcRenderer.invoke('orbit:showHistoryFile'),
  quickPreferences: options => ipcRenderer.invoke('orbit:quickPreferences', options),
  quickInfo: () => ipcRenderer.invoke('orbit:quickInfo'),
  quickResize: height => ipcRenderer.invoke('orbit:quickResize', height),
  quickHide: () => ipcRenderer.invoke('orbit:quickHide'),
  quickSend: text => ipcRenderer.invoke('orbit:quickSend', text),
  quickStop: () => ipcRenderer.invoke('orbit:quickStop'),
  quickOpen: id => ipcRenderer.invoke('orbit:quickOpen', id),
  onQuickShown(listener) {
    const handler = () => listener();
    ipcRenderer.on('orbit:quickShown', handler);
    return () => ipcRenderer.removeListener('orbit:quickShown', handler);
  },
  onQuickReset(listener) {
    const handler = () => listener();
    ipcRenderer.on('orbit:quickReset', handler);
    return () => ipcRenderer.removeListener('orbit:quickReset', handler);
  },
  onQuickChat(listener) {
    const handler = (_event: unknown, thread: Thread, open: boolean) => listener(thread, open);
    ipcRenderer.on('orbit:quickChat', handler);
    return () => ipcRenderer.removeListener('orbit:quickChat', handler);
  },
  dictationProbe: () => ipcRenderer.invoke('orbit:dictationProbe'),
  dictationStart: session => ipcRenderer.invoke('orbit:dictationStart', session),
  dictationStop: (session, cancel) => ipcRenderer.invoke('orbit:dictationStop', session, cancel),
  openMicrophoneSettings: () => ipcRenderer.invoke('orbit:openMicrophoneSettings'),
  onDictation(listener) {
    const handler = (_event: unknown, payload: DictationEvent) => listener(payload);
    ipcRenderer.on('orbit:dictation', handler);
    return () => ipcRenderer.removeListener('orbit:dictation', handler);
  },
  initial: () => ipcRenderer.invoke('orbit:initial'),
  dismissWhatsNew: () => ipcRenderer.invoke('orbit:dismissWhatsNew'),
  setTheme: theme => ipcRenderer.invoke('orbit:theme', theme),
  setAccent: accent => ipcRenderer.invoke('orbit:accent', accent),
  setReadingFont: font => ipcRenderer.invoke('orbit:readingFont', font),
  setSidebarCollapsed: collapsed => ipcRenderer.invoke('orbit:sidebarCollapsed', collapsed),
  setSidebarWidth: width => ipcRenderer.invoke('orbit:sidebarWidth', width),
  setModel: (id, model, threadId) => ipcRenderer.invoke('orbit:setModel', id, model, threadId),
  setZoom: zoom => ipcRenderer.invoke('orbit:zoom', zoom),
  create: (mode, options) => ipcRenderer.invoke('orbit:create', mode, options),
  closeTemporary: id => ipcRenderer.invoke('orbit:closeTemporary', id),
  updateChat: (id, action, value) => ipcRenderer.invoke('orbit:updateChat', id, action, value),
  setPersonal: value => ipcRenderer.invoke('orbit:setPersonal', value),
  setUseMemory: value => ipcRenderer.invoke('orbit:setUseMemory', value),
  removeMemory: id => ipcRenderer.invoke('orbit:removeMemory', id),
  saveProject: input => ipcRenderer.invoke('orbit:saveProject', input),
  deleteProject: id => ipcRenderer.invoke('orbit:deleteProject', id),
  addProjectFile: (id, name, bytes, image) => ipcRenderer.invoke('orbit:addProjectFile', id, name, bytes, image),
  removeProjectFile: (id, attachment) => ipcRenderer.invoke('orbit:removeProjectFile', id, attachment),
  proposeChatExport: (id, format) => ipcRenderer.invoke('orbit:proposeChatExport', id, format),
  copyChatCode: id => ipcRenderer.invoke('orbit:copyChatCode', id),
  previewCanvas: source => ipcRenderer.invoke('orbit:previewCanvas', source),
  releaseCanvas: id => ipcRenderer.invoke('orbit:releaseCanvas', id),
  setCanvasWidth: width => ipcRenderer.invoke('orbit:canvasWidth', width),
  saveArtifactEdit: (threadId, key, source) => ipcRenderer.invoke('orbit:artifactEdit', threadId, key, source),
  selectModel: id => ipcRenderer.invoke('orbit:model', id),
  saveConnection: (connection, key) => ipcRenderer.invoke('orbit:saveConnection', connection, key),
  models: (connection, key) => ipcRenderer.invoke('orbit:models', connection, key),
  probeLocal: kind => ipcRenderer.invoke('orbit:probeLocal', kind),
  testConnection: (connection, key) => ipcRenderer.invoke('orbit:testConnection', connection, key),
  dismissSetup: () => ipcRenderer.invoke('orbit:dismissSetup'),
  send: (id, text, options) => ipcRenderer.invoke('orbit:send', id, text, options),
  addImage: (name, bytes, id) => ipcRenderer.invoke('orbit:addImage', name, bytes, id),
  addFile: (name, bytes, id) => ipcRenderer.invoke('orbit:addFile', name, bytes, id),
  removeUpload: id => ipcRenderer.invoke('orbit:removeUpload', id),
  attachmentText: id => ipcRenderer.invoke('orbit:attachmentText', id),
  proposeImageSave: id => ipcRenderer.invoke('orbit:proposeImageSave', id),
  stop: id => ipcRenderer.invoke('orbit:stop', id),
  editMessage: (thread, message, text) => ipcRenderer.invoke('orbit:editMessage', thread, message, text),
  compareMessage: (thread, original, model) => ipcRenderer.invoke('orbit:compareMessage', thread, original, model),
  keepComparedReply: (thread, original, chosen) => ipcRenderer.invoke('orbit:keepComparedReply', thread, original, chosen),
  retryMessage: (thread, message, style, model) => ipcRenderer.invoke('orbit:retryMessage', thread, message, style, model),
  switchMessage: (thread, message, offset) => ipcRenderer.invoke('orbit:switchMessage', thread, message, offset),
  remember: text => ipcRenderer.invoke('orbit:remember', text),
  copy: text => ipcRenderer.invoke('orbit:copy', text),
  proposeSave: (text, format) => ipcRenderer.invoke('orbit:proposeSave', text, format),
  decideSave: (id, approved) => ipcRenderer.invoke('orbit:decideSave', id, approved),
  chooseWorkspace: id => ipcRenderer.invoke('orbit:workspace', id),
  compact: thread => ipcRenderer.invoke('orbit:compact', thread),
  commands: thread => ipcRenderer.invoke('orbit:commands', thread),
  files: (id, deep) => ipcRenderer.invoke('orbit:files', id, deep),
  preview: (id, path) => ipcRenderer.invoke('orbit:preview', id, path),
  decideTool: (thread, id, approved, feedback, confirmRisk) => ipcRenderer.invoke('orbit:decideTool', thread, id, approved, feedback, confirmRisk),
  approveReads: value => ipcRenderer.invoke('orbit:approveReads', value),
  startAct: id => ipcRenderer.invoke('orbit:startAct', id),
  restore: (id, step) => ipcRenderer.invoke('orbit:restore', id, step),
  rename: (id, title) => ipcRenderer.invoke('orbit:rename', id, title),
  remove: id => ipcRenderer.invoke('orbit:remove', id),
  savePrompt: prompt => ipcRenderer.invoke('orbit:savePrompt', prompt),
  importCode: (type, code) => ipcRenderer.invoke('orbit:importCode', type, code),
  copyShareCode: (type, name) => ipcRenderer.invoke('orbit:copyShareCode', type, name),
  persona: name => ipcRenderer.invoke('orbit:persona', name),
  importBackup: () => ipcRenderer.invoke('orbit:importBackup'),
  phoneHealth: () => ipcRenderer.invoke('orbit:phoneHealth'),
  phoneStatus: () => ipcRenderer.invoke('orbit:phoneStatus'),
  phoneSettings: change => ipcRenderer.invoke('orbit:phoneSettings', change),
  phonePair: () => ipcRenderer.invoke('orbit:phonePair'),
  phoneCancelPair: () => ipcRenderer.invoke('orbit:phoneCancelPair'),
  phoneRevoke: id => ipcRenderer.invoke('orbit:phoneRevoke', id),
  phoneAddFolder: () => ipcRenderer.invoke('orbit:phoneAddFolder'),
  phoneRemoveFolder: id => ipcRenderer.invoke('orbit:phoneRemoveFolder', id),
  onPhone(listener) {
    const handler = () => listener();
    ipcRenderer.on('orbit:phone', handler);
    return () => ipcRenderer.removeListener('orbit:phone', handler);
  },
  onThread(listener) {
    const handler = (_event: unknown, thread: Thread) => listener(thread);
    ipcRenderer.on('orbit:thread', handler);
    return () => ipcRenderer.removeListener('orbit:thread', handler);
  },
  onStream(listener) {
    const handler = (_event: unknown, payload: StreamEvent) => listener(payload);
    ipcRenderer.on('orbit:stream', handler);
    return () => ipcRenderer.removeListener('orbit:stream', handler);
  },
  onCommand(listener) {
    const handler = (_event: unknown, payload: { threadId: string; delta: string }) => listener(payload);
    ipcRenderer.on('orbit:command', handler);
    return () => ipcRenderer.removeListener('orbit:command', handler);
  },
};
contextBridge.exposeInMainWorld('orbit', orbit);
