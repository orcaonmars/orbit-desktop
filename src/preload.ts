import type { DictationEvent } from './dictation-types';
import type { DriveView } from './drive-types';
import { fleetLeadNativeProof } from './fleet-lead-native-proof';
import { contextBridge, ipcRenderer } from 'electron';
import type { Allowed, OllamaProgress, Pagoda, PhoneAction, StreamEvent, Thread, NoticeTarget, OwnerNotice } from './shared';

// A one-way visual hint, with no native controls exposed to the page.
ipcRenderer.on('orbit:mica', (_event, enabled) => {
  document.documentElement?.toggleAttribute('data-mica', enabled === true);
});

const orbit: Pagoda = {
  driveEnable: enabled => ipcRenderer.invoke('orbit:driveEnable', enabled),
  driveRun: request => ipcRenderer.invoke('orbit:driveRun', request),
  driveSetup: checkDesktop => ipcRenderer.invoke('orbit:driveSetup', checkDesktop),
  driveStop: () => ipcRenderer.invoke('orbit:driveStop'),
  driveSteps: step => ipcRenderer.invoke('orbit:driveSteps', step),
  driveActions: () => ipcRenderer.invoke('orbit:driveActions'),
  driveTiming: () => ipcRenderer.invoke('orbit:driveTiming'),
  drivePresented: id => ipcRenderer.invoke('orbit:drivePresented', id),
  driveControl: (action, id) => ipcRenderer.invoke('orbit:driveControl', action, id),
  driveCompanionHover: (over, pill) => ipcRenderer.invoke('orbit:driveCompanionHover', over, pill),
  onDriveView(listener) {
    const handler = (_event: unknown, view: DriveView, look: { theme: string; accent?: string; reduceMotion?: boolean }) => listener(view, look);
    ipcRenderer.on('orbit:driveView', handler);
    void ipcRenderer.invoke('orbit:driveCompanionReady');
    return () => ipcRenderer.removeListener('orbit:driveView', handler);
  },
  driveApps: apps => ipcRenderer.invoke('orbit:driveApps', apps),
  trustFolder: id => ipcRenderer.invoke('orbit:trustFolder', id),
  driveAllowed: remove => ipcRenderer.invoke('orbit:driveAllowed', remove),
  driveDemo: example => ipcRenderer.invoke('orbit:driveDemo', example),
  driveTasks: value => ipcRenderer.invoke('orbit:driveTasks', value),
  driveLauncher: options => ipcRenderer.invoke('orbit:driveLauncher', options),
  onDriveSettings(listener) {
    const handler = () => listener();
    ipcRenderer.on('orbit:driveSettings', handler);
    return () => ipcRenderer.removeListener('orbit:driveSettings', handler);
  },
  driveAppNotes: value => ipcRenderer.invoke('orbit:driveAppNotes', value),
  driveDrafts: value => ipcRenderer.invoke('orbit:driveDrafts', value),
  driveVoice: (action, options) => ipcRenderer.invoke('orbit:driveVoice', action, options),
  driveSpeechLanguages: () => ipcRenderer.invoke('orbit:driveSpeechLanguages'),
  showHistoryFile: () => ipcRenderer.invoke('orbit:showHistoryFile'),
  quickPreferences: options => ipcRenderer.invoke('orbit:quickPreferences', options),
  quickInfo: () => ipcRenderer.invoke('orbit:quickInfo'),
  quickDraft: text => ipcRenderer.invoke('orbit:quickDraft', text),
  quickResize: height => ipcRenderer.invoke('orbit:quickResize', height),
  quickHide: () => ipcRenderer.invoke('orbit:quickHide'),
  quickSend: (text, snip) => ipcRenderer.invoke('orbit:quickSend', snip ? { text, snip } : text),
  quickDropSnip: () => ipcRenderer.invoke('orbit:quickDropSnip'),
  onQuickSnip(listener) {
    const handler = (_event: unknown, file: unknown, problem: unknown) => listener(file as never, problem as never);
    ipcRenderer.on('orbit:quickSnip', handler);
    return () => ipcRenderer.removeListener('orbit:quickSnip', handler);
  },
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
  chatDraft: (slot, text) => ipcRenderer.invoke('orbit:chatDraft', slot, text),
  updateReady: () => ipcRenderer.invoke('orbit:updateReady'),
  onUpdateReady(listener) {
    const handler = (_event: unknown, ready: boolean) => listener(ready);
    ipcRenderer.on('orbit:updateReady', handler);
    return () => ipcRenderer.removeListener('orbit:updateReady', handler);
  },
  settingsAgentStatus: () => ipcRenderer.invoke('orbit:settingsAgentStatus'),
  settingsAgentSet: input => ipcRenderer.invoke('orbit:settingsAgentSet', input),
  settingsAgentAsk: (words, pasted) => ipcRenderer.invoke('orbit:settingsAgentAsk', words, pasted),
  settingsAgentStop: () => ipcRenderer.invoke('orbit:settingsAgentStop'),
  settingsAgentEdit: (id, values) => ipcRenderer.invoke('orbit:settingsAgentEdit', id, values),
  settingsAgentDecide: (id, approved) => ipcRenderer.invoke('orbit:settingsAgentDecide', id, approved),
  settingsAgentUndo: id => ipcRenderer.invoke('orbit:settingsAgentUndo', id),
  onSettingsAgent: listener => {
    const handler = (_event: unknown, settings: Parameters<typeof listener>[0]) => listener(settings);
    ipcRenderer.on('orbit:settingsAgent', handler);
    return () => { ipcRenderer.removeListener('orbit:settingsAgent', handler); };
  },
  onCheckUpdates: listener => {
    const handler = (_event: unknown, value: boolean) => listener(value);
    ipcRenderer.on('orbit:checkUpdatesChanged', handler);
    return () => ipcRenderer.removeListener('orbit:checkUpdatesChanged', handler);
  },
  restartToUpdate: hasDrafts => ipcRenderer.invoke('orbit:restartToUpdate', hasDrafts),
  dismissWhatsNew: () => ipcRenderer.invoke('orbit:dismissWhatsNew'),
  setInterfaceLanguage: (language, choice) => ipcRenderer.invoke('orbit:interfaceLanguage', language, choice),
  onChooseLanguage: listener => { ipcRenderer.on('orbit:chooseLanguage', (_event, choice) => listener(choice)); },
  setTheme: theme => ipcRenderer.invoke('orbit:theme', theme),
  setAccent: accent => ipcRenderer.invoke('orbit:accent', accent),
  setReadingFont: font => ipcRenderer.invoke('orbit:readingFont', font),
  setFonts: fonts => ipcRenderer.invoke('orbit:fonts', fonts),
  setSidebarCollapsed: collapsed => ipcRenderer.invoke('orbit:sidebarCollapsed', collapsed),
  setSidebarWidth: width => ipcRenderer.invoke('orbit:sidebarWidth', width),
  setModel: (id, model, threadId) => ipcRenderer.invoke('orbit:setModel', id, model, threadId),
  setZoom: zoom => ipcRenderer.invoke('orbit:zoom', zoom),
  create: (mode, options) => ipcRenderer.invoke('orbit:create', mode, options),
  closeTemporary: id => ipcRenderer.invoke('orbit:closeTemporary', id),
  setMode: (id, mode) => ipcRenderer.invoke('orbit:setMode', id, mode),
  setAccess: (id, level) => ipcRenderer.invoke('orbit:setAccess', id, level),
  allowed: () => ipcRenderer.invoke('orbit:allowed'),
  allowInProject: (thread, id, feedback) => ipcRenderer.invoke('orbit:allowInProject', thread, id, feedback),
  removeGrant: id => ipcRenderer.invoke('orbit:removeGrant', id),
  dismissEditOffer: thread => ipcRenderer.invoke('orbit:dismissEditOffer', thread),
  onNotice(listener) {
    const handler = (_event: unknown, target: NoticeTarget, notice?: OwnerNotice) => listener(target, notice);
    ipcRenderer.on('orbit:notice', handler);
    return () => ipcRenderer.removeListener('orbit:notice', handler);
  },
  onOpenNotice(listener) {
    const handler = (_event: unknown, target: NoticeTarget) => listener(target);
    ipcRenderer.on('orbit:openNotice', handler);
    return () => ipcRenderer.removeListener('orbit:openNotice', handler);
  },
  onAllowed(listener) {
    const handler = (_event: unknown, allowed: Allowed) => listener(allowed);
    ipcRenderer.on('orbit:allowed', handler);
    return () => ipcRenderer.removeListener('orbit:allowed', handler);
  },
  updateChat: (id, action, value) => ipcRenderer.invoke('orbit:updateChat', id, action, value),
  setPersonal: value => ipcRenderer.invoke('orbit:setPersonal', value),
  setUseMemory: value => ipcRenderer.invoke('orbit:setUseMemory', value),
  removeMemory: id => ipcRenderer.invoke('orbit:removeMemory', id),
  saveProject: input => ipcRenderer.invoke('orbit:saveProject', input),
  deleteProject: id => ipcRenderer.invoke('orbit:deleteProject', id),
  addProjectFile: (id, name, bytes, image) => ipcRenderer.invoke('orbit:addProjectFile', id, name, bytes, image),
  removeProjectFile: (id, attachment) => ipcRenderer.invoke('orbit:removeProjectFile', id, attachment),
  proposeChatExport: (id, format) => ipcRenderer.invoke('orbit:proposeChatExport', id, format),
  copyDiagnostics: () => ipcRenderer.invoke('orbit:copyDiagnostics'),
  profiles: () => ipcRenderer.invoke('orbit:profiles'),
  createProfile: name => ipcRenderer.invoke('orbit:createProfile', name),
  renameProfile: (id, name) => ipcRenderer.invoke('orbit:renameProfile', id, name),
  openProfile: id => ipcRenderer.invoke('orbit:openProfile', id),
  deleteProfile: id => ipcRenderer.invoke('orbit:deleteProfile', id),
  copyChatCode: id => ipcRenderer.invoke('orbit:copyChatCode', id),
  previewCanvas: source => ipcRenderer.invoke('orbit:previewCanvas', source),
  previewDiagram: (source, kind) => ipcRenderer.invoke('orbit:previewDiagram', source, kind),
  previewVisual: (html, libraries) => ipcRenderer.invoke('orbit:previewVisual', html, libraries),
  releaseCanvas: id => ipcRenderer.invoke('orbit:releaseCanvas', id),
  setCanvasWidth: width => ipcRenderer.invoke('orbit:canvasWidth', width),
  saveArtifactEdit: (threadId, key, source) => ipcRenderer.invoke('orbit:artifactEdit', threadId, key, source),
  selectModel: id => ipcRenderer.invoke('orbit:model', id),
  setRelay: route => ipcRenderer.invoke('orbit:setRelay', route),
  relayStatus: () => ipcRenderer.invoke('orbit:relayStatus'),
  relayDecision: (token, approved) => ipcRenderer.invoke('orbit:relayDecision', token, approved),
  onRelayReview(listener) {
    const handler = (_event: unknown, review?: import('./relay').RelayReview) => listener(review);
    ipcRenderer.on('orbit:relayReview', handler);
    return () => ipcRenderer.removeListener('orbit:relayReview', handler);
  },
  saveConnection: (connection, key) => ipcRenderer.invoke('orbit:saveConnection', connection, key),
  models: (connection, key) => ipcRenderer.invoke('orbit:models', connection, key),
  codexStatus: () => ipcRenderer.invoke('orbit:codexStatus'),
  codexLogin: () => ipcRenderer.invoke('orbit:codexLogin'),
  ollamaStatus: () => ipcRenderer.invoke('orbit:ollamaStatus'),
  ollamaStart: () => ipcRenderer.invoke('orbit:ollamaStart'),
  ollamaPull: () => ipcRenderer.invoke('orbit:ollamaPull'),
  ollamaCancel: () => ipcRenderer.invoke('orbit:ollamaCancel'),
  ollamaDownload: () => ipcRenderer.invoke('orbit:ollamaDownload'),
  openLink: (url: unknown) => ipcRenderer.invoke('orbit:openLink', url),
  openPrivacy: () => ipcRenderer.invoke('orbit:openPrivacy'),
  messageMenu: request => ipcRenderer.invoke('orbit:messageMenu', request),
  platform: process.platform,
  openKeyPage: (kind: unknown) => ipcRenderer.invoke('orbit:openKeyPage', kind),
  onOllamaProgress(listener) {
    const handler = (_event: unknown, progress: OllamaProgress) => listener(progress);
    ipcRenderer.on('orbit:ollamaProgress', handler);
    return () => ipcRenderer.removeListener('orbit:ollamaProgress', handler);
  },
  localContext: (connection, model) => ipcRenderer.invoke('orbit:localContext', connection, model),
  probeLocal: kind => ipcRenderer.invoke('orbit:probeLocal', kind),
  cloudModel: model => ipcRenderer.invoke('orbit:cloudModel', model),
  testConnection: (connection, key) => ipcRenderer.invoke('orbit:testConnection', connection, key),
  dismissSetup: () => ipcRenderer.invoke('orbit:dismissSetup'),
  cancelPhotoReview: token => ipcRenderer.invoke('orbit:cancelPhotoReview', token),
  reviewPhotos: (id, text, ids, connection) => ipcRenderer.invoke('orbit:reviewPhotos', id, text, ids, connection),
  send: (id, text, options) => ipcRenderer.invoke('orbit:send', id, text, options),
  addImage: (name, bytes, id) => ipcRenderer.invoke('orbit:addImage', name, bytes, id),
  addFile: (name, bytes, id) => ipcRenderer.invoke('orbit:addFile', name, bytes, id),
  removeUpload: id => ipcRenderer.invoke('orbit:removeUpload', id),
  attachmentText: id => ipcRenderer.invoke('orbit:attachmentText', id),
  proposeImageSave: id => ipcRenderer.invoke('orbit:proposeImageSave', id),
  stop: id => ipcRenderer.invoke('orbit:stop', id),
  resumeBudget: id => ipcRenderer.invoke('orbit:resumeBudget', id),
  gitChanges: id => ipcRenderer.invoke('orbit:gitChanges', id),
  gitDiff: (id, path) => ipcRenderer.invoke('orbit:gitDiff', id, path),
  gitCommit: (id, message, paths) => ipcRenderer.invoke('orbit:gitCommit', id, message, paths),
  review: (id, focus) => ipcRenderer.invoke('orbit:review', id, focus),
  editMessage: (thread, message, text, withoutImages) => ipcRenderer.invoke('orbit:editMessage', thread, message, text, withoutImages),
  compareMessage: (thread, original, model) => ipcRenderer.invoke('orbit:compareMessage', thread, original, model),
  keepComparedReply: (thread, original, chosen) => ipcRenderer.invoke('orbit:keepComparedReply', thread, original, chosen),
  retryMessage: (thread, message, style, model) => ipcRenderer.invoke('orbit:retryMessage', thread, message, style, model),
  switchMessage: (thread, message, offset) => ipcRenderer.invoke('orbit:switchMessage', thread, message, offset),
  remember: text => ipcRenderer.invoke('orbit:remember', text),
  copy: text => ipcRenderer.invoke('orbit:copy', text),
  proposeSave: (text, format) => ipcRenderer.invoke('orbit:proposeSave', text, format),
  proposeDocument: (text, format, title) => ipcRenderer.invoke('orbit:proposeDocument', text, format, title),
  proposeScreenshotSave: (threadId, answerId) => ipcRenderer.invoke('orbit:proposeScreenshotSave', threadId, answerId),
  decideSave: (id, approved) => ipcRenderer.invoke('orbit:decideSave', id, approved),
  chooseWorkspace: id => ipcRenderer.invoke('orbit:workspace', id),
  compact: (thread, apart) => ipcRenderer.invoke('orbit:compact', thread, apart),
  commands: thread => ipcRenderer.invoke('orbit:commands', thread),
  skillProblem: () => ipcRenderer.invoke('orbit:skillProblem'),
  files: (id, deep) => ipcRenderer.invoke('orbit:files', id, deep),
  preview: (id, path) => ipcRenderer.invoke('orbit:preview', id, path),
  decideTool: (thread, id, approved, feedback, confirmRisk, selection, pageReceipt) => ipcRenderer.invoke('orbit:decideTool', thread, id, approved, feedback, confirmRisk, selection, pageReceipt),
  previewBrowser: (thread, id) => ipcRenderer.invoke('orbit:previewBrowser', thread, id),
  approveReads: value => ipcRenderer.invoke('orbit:approveReads', value),
  browsePages: value => ipcRenderer.invoke('orbit:browsePages', value),
  plugins: () => ipcRenderer.invoke('orbit:plugins'),
  reviewPlugin: () => ipcRenderer.invoke('orbit:reviewPlugin'),
  installPlugin: digest => ipcRenderer.invoke('orbit:installPlugin', digest),
  pluginEnabled: (name, value) => ipcRenderer.invoke('orbit:pluginEnabled', name, value),
  removePlugin: name => ipcRenderer.invoke('orbit:removePlugin', name),
  spellcheck: value => ipcRenderer.invoke('orbit:spellcheck', value),
  checkUpdates: value => ipcRenderer.invoke('orbit:checkUpdates', value),
  setNoticeSound: value => ipcRenderer.invoke('orbit:noticeSound', value),
  viewing: place => ipcRenderer.invoke('orbit:viewing', place),
  showThinking: value => ipcRenderer.invoke('orbit:showThinking', value),
  hideFollowUps: value => ipcRenderer.invoke('orbit:hideFollowUps', value),
  reduceMotion: value => ipcRenderer.invoke('orbit:reduceMotion', value),
  vimKeys: value => ipcRenderer.invoke('orbit:vimKeys', value),
  changeQueue: (id, change, value) => ipcRenderer.invoke('orbit:changeQueue', id, change, value),
  returnQueued: (id, value, draft) => ipcRenderer.invoke('orbit:returnQueued', id, value, draft),
  controls: id => ipcRenderer.invoke('orbit:controls', id),
  preferences: (id, value) => ipcRenderer.invoke('orbit:preferences', id, value),
  neverRun: (action, value, typed) => ipcRenderer.invoke('orbit:neverRun', action, value, typed),
  externalPolicy: (key, permission) => ipcRenderer.invoke('orbit:externalPolicy', key, permission),
  fork: id => ipcRenderer.invoke('orbit:fork', id),
  branch: (id, title) => ipcRenderer.invoke('orbit:branch', id, title),
  makePicture: (id, request) => ipcRenderer.invoke('orbit:makePicture', id, request),
  aside: (id, question) => ipcRenderer.invoke('orbit:aside', id, question),
  command: (id, source) => ipcRenderer.invoke('orbit:commandRequest', id, source),
  fleetAnswer: (id, answer, revision) => ipcRenderer.invoke('orbit:fleetAnswer', id, answer, revision),
  fleetSteer: (id, guidance) => ipcRenderer.invoke('orbit:fleetSteer', id, guidance),
  continuity: value => ipcRenderer.invoke('orbit:continuity', value),
  setGoal: (id, text) => ipcRenderer.invoke('orbit:setGoal', id, text),
  startAct: (id, planRevision, choice) => ipcRenderer.invoke('orbit:startAct', id, planRevision, choice),
  undoWork: (id, choice) => ipcRenderer.invoke('orbit:undoWork', id, choice),
  restore: (id, step) => ipcRenderer.invoke('orbit:restore', id, step),
  branchFrom: (id, message) => ipcRenderer.invoke('orbit:branchFrom', id, message),
  rewind: (id, message, scope) => ipcRenderer.invoke('orbit:rewind', id, message, scope),
  rename: (id, title) => ipcRenderer.invoke('orbit:rename', id, title),
  remove: id => ipcRenderer.invoke('orbit:remove', id),
  removeOnClose: id => ipcRenderer.invoke('orbit:removeOnClose', id),
  savePrompt: prompt => ipcRenderer.invoke('orbit:savePrompt', prompt),
  importCode: (type, code) => ipcRenderer.invoke('orbit:importCode', type, code),
  copyShareCode: (type, name) => ipcRenderer.invoke('orbit:copyShareCode', type, name),
  persona: name => ipcRenderer.invoke('orbit:persona', name),
  importBackup: () => ipcRenderer.invoke('orbit:importBackup'),
  chooseHistory: request => ipcRenderer.invoke('orbit:chooseHistory', request),
  cancelHistory: request => ipcRenderer.invoke('orbit:cancelHistory', request),
  confirmHistory: token => ipcRenderer.invoke('orbit:confirmHistory', token),
  importSession: () => ipcRenderer.invoke('orbit:importSession'),
  phoneHealth: () => ipcRenderer.invoke('orbit:phoneHealth'),
  fleetSnapshot: () => ipcRenderer.invoke('orbit:fleetSnapshot'),
  fleetAgents: () => ipcRenderer.invoke('orbit:fleetAgents'),
  fleetAddAgent: input => ipcRenderer.invoke('orbit:fleetAddAgent', input),
  fleetEnvironment: folder => ipcRenderer.invoke('orbit:fleetEnvironment', folder),
  fleetSaveEnvironment: (folder, value) => ipcRenderer.invoke('orbit:fleetSaveEnvironment', folder, value),
  fleetRemoveAgent: id => ipcRenderer.invoke('orbit:fleetRemoveAgent', id),
  fleetAccess: request => ipcRenderer.invoke('orbit:fleetAccess', request),
  fleetAddKeys: input => ipcRenderer.invoke('orbit:fleetAddKeys', input),
  fleetUseSavedKey: connectionId => ipcRenderer.invoke('orbit:fleetUseSavedKey', connectionId),
  fleetUpdateKey: (id, patch) => ipcRenderer.invoke('orbit:fleetUpdateKey', id, patch),
  fleetRemoveKey: id => ipcRenderer.invoke('orbit:fleetRemoveKey', id),
  fleetCreateTask: input => ipcRenderer.invoke('orbit:fleetCreateTask', input),
  fleetCheckServer: (host, path) => ipcRenderer.invoke('orbit:fleetCheckServer', host, path),
  fleetControl: (id, action) => ipcRenderer.invoke('orbit:fleetControl', id, action),
  fleetCreateSchedule: input => ipcRenderer.invoke('orbit:fleetCreateSchedule', input),
  fleetScheduleControl: (id, action) => ipcRenderer.invoke('orbit:fleetScheduleControl', id, action),
  fleetRestoreCopy: id => ipcRenderer.invoke('orbit:fleetRestoreCopy', id),
  fleetFinishCopy: (id, mode) => ipcRenderer.invoke('orbit:fleetFinishCopy', id, mode),
  fleetDecide: (id, approvalId, approved, note) => ipcRenderer.invoke('orbit:fleetDecide', id, approvalId, approved, note),
  fleetCheckGoal: (plan, model) => ipcRenderer.invoke('orbit:fleetCheckGoal', plan, model),
  fleetForgetGoal: () => ipcRenderer.invoke('orbit:fleetForgetGoal'),
  fleetLeadDraft: (action, displayRevision) => ipcRenderer.invoke('orbit:fleetLeadDraft', action, displayRevision),
  fleetDraftGoal: (goal, folder, model) => ipcRenderer.invoke('orbit:fleetDraftGoal', goal, folder, model),
  fleetCombineGoal: id => ipcRenderer.invoke('orbit:fleetCombineGoal', id),
  fleetStartGoal: (id, keepManualRecord) => ipcRenderer.invoke('orbit:fleetStartGoal', id, keepManualRecord),
  fleetManualRecord: () => ipcRenderer.invoke('orbit:fleetManualRecord'),
  fleetDeleteManualRecord: () => ipcRenderer.invoke('orbit:fleetDeleteManualRecord'),
  fleetStopGoal: id => ipcRenderer.invoke('orbit:fleetStopGoal', id),
  fleetGoalEdit: id => ipcRenderer.invoke('orbit:fleetGoalEdit', id),
  fleetLeadStart: input => ipcRenderer.invoke('orbit:fleetLeadStart', input),
  fleetLeadAct: (action, revision, note) => ipcRenderer.invoke('orbit:fleetLeadAct', action, revision, note),
  fleetLeadAssign: (revision, task, model) => ipcRenderer.invoke('orbit:fleetLeadAssign', revision, task, model),
  fleetLeadRaise: (task, raise) => ipcRenderer.invoke('orbit:fleetLeadRaise', task, raise),
  fleetLeadSteer: (note, task) => ipcRenderer.invoke('orbit:fleetLeadSteer', note, task),
  fleetLeadRetry: (note, again) => ipcRenderer.invoke('orbit:fleetLeadRetry', note, again),
  fleetLeadUpdate: () => ipcRenderer.invoke('orbit:fleetLeadUpdate'),
  fleetLeadNext: input => ipcRenderer.invoke('orbit:fleetLeadNext', input),
  fleetLeadShow: project => ipcRenderer.invoke('orbit:fleetLeadShow', project),
  fleetLeadClosing: project => ipcRenderer.invoke('orbit:fleetLeadClosing', project),
  fleetLeadReview: () => ipcRenderer.invoke('orbit:fleetLeadReview'),
  fleetLeadCheck: commands => ipcRenderer.invoke('orbit:fleetLeadCheck', commands),
  fleetLeadRace: (revision, task, models) => ipcRenderer.invoke('orbit:fleetLeadRace', revision, task, models),
  fleetLeadRaceEntries: task => ipcRenderer.invoke('orbit:fleetLeadRaceEntries', task),
  fleetLeadRaceCheck: (task, commands) => ipcRenderer.invoke('orbit:fleetLeadRaceCheck', task, commands),
  fleetLeadKeep: task => ipcRenderer.invoke('orbit:fleetLeadKeep', task),
  fleetLeadSendBack: (task, note, output) => ipcRenderer.invoke('orbit:fleetLeadSendBack', task, note, output),
  fleetLeadComment: (file, line, note) => ipcRenderer.invoke('orbit:fleetLeadComment', file, line, note),
  fleetLeadCheckStop: () => ipcRenderer.invoke('orbit:fleetLeadCheckStop'),
  fleetLeadAutoCheck: on => ipcRenderer.invoke('orbit:fleetLeadAutoCheck', on),
  fleetLeadApply: id => ipcRenderer.invoke('orbit:fleetLeadApply', id),
  fleetLeadUndoReview: () => ipcRenderer.invoke('orbit:fleetLeadUndoReview'),
  fleetLeadUndo: id => ipcRenderer.invoke('orbit:fleetLeadUndo', id),
  fleetLeadIssues: folder => ipcRenderer.invoke('orbit:fleetLeadIssues', folder),
  fleetLeadIssue: (folder, number) => ipcRenderer.invoke('orbit:fleetLeadIssue', folder, number),
  fleetLeadPullReview: () => ipcRenderer.invoke('orbit:fleetLeadPullReview'),
  fleetLeadPull: (id, title, body) => ipcRenderer.invoke('orbit:fleetLeadPull', id, title, body),
  githubStatus: () => ipcRenderer.invoke('orbit:githubStatus'),
  githubEnable: () => ipcRenderer.invoke('orbit:githubEnable'),
  githubDisable: folder => ipcRenderer.invoke('orbit:githubDisable', folder),
  githubPulls: folder => ipcRenderer.invoke('orbit:githubPulls', folder),
  githubMerge: (folder, choice) => ipcRenderer.invoke('orbit:githubMerge', folder, choice),
  githubMergeList: (folder, choice) => ipcRenderer.invoke('orbit:githubMergeList', folder, choice),
  githubFix: (folder, choice) => ipcRenderer.invoke('orbit:githubFix', folder, choice),
  githubReview: id => ipcRenderer.invoke('orbit:githubReview', id),
  githubAllow: (id, commit) => ipcRenderer.invoke('orbit:githubAllow', id, commit),
  githubSendBack: (id, commit, note) => ipcRenderer.invoke('orbit:githubSendBack', id, commit, note),
  githubResume: id => ipcRenderer.invoke('orbit:githubResume', id),
  githubCancel: id => ipcRenderer.invoke('orbit:githubCancel', id),
  fleetLeadForgetScores: () => ipcRenderer.invoke('orbit:fleetLeadForgetScores'),
  fleetLeadFull: (on, confirmed) => ipcRenderer.invoke('orbit:fleetLeadFull', on, confirmed),
  fleetPickWorkspace: purpose => ipcRenderer.invoke('orbit:fleetPickWorkspace', purpose),
  fleetConcurrency: value => ipcRenderer.invoke('orbit:fleetConcurrency', value),
  mcpStatus: () => ipcRenderer.invoke('orbit:mcpStatus'),
  mcpCheck: (name, revision) => ipcRenderer.invoke('orbit:mcpCheck', name, revision),
  mcpSignIn: (name, revision) => ipcRenderer.invoke('orbit:mcpSignIn', name, revision),
  mcpCancelSignIn: name => ipcRenderer.invoke('orbit:mcpCancelSignIn', name),
  mcpSignOut: name => ipcRenderer.invoke('orbit:mcpSignOut', name),
  phoneStatus: opened => ipcRenderer.invoke('orbit:phoneStatus', opened === true),
  phoneSettings: change => ipcRenderer.invoke('orbit:phoneSettings', change),
  phoneChats: () => ipcRenderer.invoke('orbit:phoneChats'),
  phoneSyncChat: (id, on) => ipcRenderer.invoke('orbit:phoneSyncChat', id, on),
  phonePair: () => ipcRenderer.invoke('orbit:phonePair'),
  phoneCheck: () => ipcRenderer.invoke('orbit:phoneCheck'),
  phoneFirewall: () => ipcRenderer.invoke('orbit:phoneFirewall'),
  phoneCancelPair: () => ipcRenderer.invoke('orbit:phoneCancelPair'),
  phoneRevoke: id => ipcRenderer.invoke('orbit:phoneRevoke', id),
  phoneAddFolder: () => ipcRenderer.invoke('orbit:phoneAddFolder'),
  phoneRemoveFolder: id => ipcRenderer.invoke('orbit:phoneRemoveFolder', id),
  onPhoneAction(listener) {
    const handle = (_event: unknown, id: string, action?: PhoneAction) => listener(id, action);
    ipcRenderer.on('orbit:phoneAction', handle);
    return () => { ipcRenderer.removeListener('orbit:phoneAction', handle); };
  },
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
if (fleetLeadNativeProof) {
  // Only the separately built proof preload contains these names. There is no generic invoke hook.
  contextBridge.exposeInMainWorld('orbitLeadNativeProof', {
    check: (plan: unknown, model: unknown, policy: unknown) => ipcRenderer.invoke('orbit:leadNativeProofCheck', plan, model, policy),
    start: (receipt: unknown) => ipcRenderer.invoke('orbit:leadNativeProofStart', receipt),
    status: () => ipcRenderer.invoke('orbit:leadNativeProofStatus'),
    approveCandidate: (receipt: unknown) => ipcRenderer.invoke('orbit:leadNativeProofApproveCandidate', receipt),
    checkConflict: () => ipcRenderer.invoke('orbit:leadNativeProofCheckConflict'),
    approveResolution: (receipt: unknown) => ipcRenderer.invoke('orbit:leadNativeProofApproveResolution', receipt),
    checkFinalReview: () => ipcRenderer.invoke('orbit:leadNativeProofCheckFinalReview'),
    confirmFinalReview: (receipt: unknown) => ipcRenderer.invoke('orbit:leadNativeProofConfirmFinalReview', receipt),
  });
}
