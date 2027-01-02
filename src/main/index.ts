import { partialReview } from './hunk-review';
import { chatRelay, type RelayAccess } from './relay-chat';
import { afterRelayEdit, relayLogKept } from '../relay';
import { RelaySpend } from './relay-spend';
import { transferNotes } from './relay-notes';
import { RelayReviews } from './relay-reviews';
import { guardSettingsDispatch, SettingsAgent, type SettingsAgentHost } from './settings-agent';
import { isRelaySetting, settingData, type SettingValue } from '../settings-agent';
import type { DriveLauncherOptions } from '../drive-types';
import type { LanguageChoice } from '../ui/locale';
import { approvalDeadline, deadline, readBudget, runBudget } from '../time-budget';
import { bookmark, budgetConnection, canResume, checkpointWriter, closingReply, continuationPrompt, discardBookmark, joinContinuation, markBudgetReached, markStopped, recoverEach, recovery } from './reply-journal';
import type { MessageMenuChoice, ReplyJournal, SendOptions } from '../shared';
import { screenshotFile, screenshotResult } from '../screenshot-results';
import { branchSession, sessionGuard, unreferencedUploads } from './session-branch';
import { forkChat, externalKey, fontsFor, optionsFor, permissions, selectedModel, permissionFor } from '../preferences';
import { accessLevels, accessOf, answerOffer, countEdit, offerAfter, rememberEdit, runsUnseen, stepPermission, withAccess } from '../access';
import { Grants, grantScope } from './grants';
import { noTrust, trustOf, trustQuestion, withTrust, type Folder, type TrustLevel, type TrustMoment } from './folder-trust';
import { hookFile, runHooks } from './hooks';
import { actPlan, applyPlan, pageGuard, planChoice, type PlanChoice, stillCurrentPlan, taskHookTrust, taskToolInMode } from './task-policy';
import { app, crashReporter, Notification, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, Tray, nativeImage, nativeTheme, powerMonitor, powerSaveBlocker, protocol, session, shell, type IpcMainInvokeEvent } from 'electron';
import { QuickRegistration, quickConflict, quickDefault, quickOptions, quickThread, registerQuick, replaceQuick, snipConflict, snipKeys, snipOptions, type QuickOptions, type SnipKey } from '../quick-ask';
import { chooseRegion, pickFailed } from './quick-snip/picker';
import { stageRegion } from './quick-snip/staging';
import { QuickWindow } from './quick-window';
import { pcInUse } from './pc-in-use';
import { ComposerDrafts } from './composer-drafts';
import { draftSlot } from '../draft-cache';
import { createShellWindow } from './window-material';
import { contextMenu, messageMenu, messageMenuRequest, pictureInAddress } from './context-menu';
import { checkConversation, checkKeyboard, checkNarrowApproval, largeChat, measureLargeChat, namedButtons, waitFor } from './polish-fixture';
import { nextFollowUp, PhoneQueue, saveQueueChange, restoreFollowUps, returnFollowUp, sentByHand, takeFollowUp } from './follow-ups';
import { restartNote, retryDelayMs } from '../continuity-status';
import { countWork, runStep } from './run-step';
import { goalLength, goalReached } from '../goal';
import { continuationFor, continuationLimit, continuityOptions, instructionFor, lastGoal, stallRetries, stalledNudge, stripStatus, StallWatch, pauseFor } from './continuity';
import { answerLink } from '../answer-links';
import { openCrashMail, openMicrophoneSettings, openPrivacyPage, openWebPage } from './open-external';
import { trustedSender } from './trusted-sender';
import { isCloudModel } from '../cloud-model';
import { isLocalProvider, defaultContinuity, diagramLimit, keyPages, maxDraftPhotos, recommendedOllamaModel, stillClosing } from '../shared';
import { ollamaDownloadUrl } from '../ollama-download';
import { parseStatus, type TurnSummary } from './fleet/monitor';
import { LeadDrafts } from './fleet/lead-drafts';
import { ManualFleetHistory, ManualFleetHistoryFile } from './fleet/manual-goal-history';
import { fleetLeadNativeProof } from '../fleet-lead-native-proof';
import { openLeadNativeProof, type LeadNativeProof } from './fleet/lead-native-host';
import { parseMcpArguments, qualifyMcpTools, type QualifiedMcpTool } from './mcp/names';
import { fitResult, notRun, openCalls, separateCalls } from './tool-calls';
import { browseTool, pageActions, delegateTool, driveTool } from './tools';
import { acceptsFrame, describeBrowserFrame } from './browser-vision';
import { actionProblem, browseNote, checkBrowseUrl, controlActions, controlLine, pageForModel, quietBrowserActions, siteOf, type BrowserAction } from './browse';
import { actOnPage, closeAllPages, closePages, controlKey, openPage, openedPage } from './browse-window';
import { skillNote, skillText, skillTool, taskSkills } from './skills';
import { consumeDelegation, delegationContext, stageDelegation, loadSubAgents, subAgentAnswer, subAgentNote, subAgentReadTools, type SubAgent } from './subagents';
import { verifyJumpToLatest } from './scroll-fixture';
import { verifyDraftRetention } from './draft-fixture';
import { verifyD2Canvas, verifyD2Sidebar, verifyD2Work, verifyD2Search } from './d2-fixture';
import type { Allowed, StreamEvent, WorkspaceChange } from '../shared';
import { Dictation } from './dictation';
import { DriveSession } from './drive/session';
import { isScreenQuestion, questionAllowed, screenMessages } from './drive/question';
import { DriveCompanion } from './drive/companion';
import { DriveRecords } from './drive/log';
import { setFrameAccent } from './drive/frame';
import { DriveLauncher, launcherOptions } from './drive/launcher';
import { driveApps } from './drive/apps';
import type { DriveRequest } from '../drive-types';
import { consentPlan, granted, liveGrants, scopeOf, withGrant, withoutGrant } from './drive/consent';
import { driveDrafts } from './drive/drafts';
import { driveDemo } from './drive/demo';
import { driveSetup } from './drive/setup';
import { checkGoal } from './drive/planner';
import { editAppNotes, notesForProgram } from './drive/notes';
import { PushToTalk, speechLanguages } from './drive/voice';
import { randomUUID } from 'node:crypto';
import { readFile, lstat, mkdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve, relative, extname, isAbsolute } from 'node:path';
import { historyNotice } from '../history-notice';
import { fileErrorMessage, friendlyError, mainProblemMessage, reachErrorMessage, rendererGoneMessage, rendererUnresponsiveMessage,
  rewindCommitted, rewindEdited, rewindErrorMessage, screenErrorMarker } from '../friendly-error';
import { whatsNewDecision } from '../whats-new';
import { dot, WaitingSign } from './waiting-sign';
import { nativeText, setNativeLanguage } from './native-text';
import { defaultData, maskKey, SaveError, Storage, type HistoryStartup } from './storage';
import { chatFileName, chatMarkdown, chatJson } from '../chat-export';
import { acceptPicture, addPicture } from './picture-chat';
import type { PictureRequest } from '../pictures';
import { updateArtifactEdits } from '../artifact-edits';
import { systemPrompt } from './system-prompt';
import { useSystemProxy } from './system-proxy';
import { closeSession } from './closed-session';
import { CanvasPreviews } from './canvas-preview';
import { diagramPage, drawingScript } from './diagram-page';
import { visualPage } from './visual-page';
import { isVisualLibrary, visualLimit } from '../visual';
import { attachmentFixtures, fixtureSettingsAnswer, captureRoute, captureScreens, reviewScreens, fixtureData, fixtureFetch, prepareCapture, verifyComparison, type FixtureScreen } from './fixtures';
import { addComparedReply, comparisonParent, keepComparedReply } from '../comparison';
import { activePath, addChild, allTurns, fromLinear, switchSibling, treeOf } from '../tree';
import { rewritten } from '../unread-images';
import { undoChoice, undoneChanges } from '../work-changes';
import { branchBefore, commitsBefore, continuedChat, currentTurn, isRewindScope, rewindBlocked, rewindChat, rewindCheckpoints } from '../rewind';
import { PhotoReviews } from './photo-batches';
import { AttachmentStore, attachmentImageUrl, cleanTemporaryUploads, uploadImageDimensions } from './attachments';
import { checkUploadBudget, confirmUploads, mentionedPhotos, photoReply, uploadsForReply } from './attachment-turns';
import { checkSearch, searchQuestion } from './search-question';
import { HistoryReview, historyWorker } from './history-review';
import { setupFailure, setupKey } from './setup-problem';
import { HistoryImportProblem, historyImportFailure } from './history-import-problem';
import { officeSpec, withoutTags, titleOf } from '../docgen/reply';
import { officeFormats, type DocumentFormat, type DocumentJob } from '../docgen/types';
import { makeDocument } from './document-maker';
import { chatExportFailure, chatExportRequest } from './chat-export-problem';
import { appendImportedPersona, libraryImportFailure } from './library-import-problem';
import { LibraryFileImportProblem, libraryFileImportFailure } from './library-file-import-problem';
import { importLimits, parseAgentSession } from './agent-import';
import { readPublicPage } from './read-page';
import { parseHeadlessArgs, runHeadless } from './headless';
import { settingsKeys } from './saved-keys';
import { committedSince, gitChanges, gitCommit, gitDiff, gitHead, gitBranchReviewDiff, gitReviewDiff, branchReviewInstructions, reviewInstructions, reviewPrompt } from './git';
import { DesktopDiagnostics, type DiagnosticEvent } from './diagnostics';
import { CrashReports, crashIssueAddress, takeDumps } from './crash-report';
import { askAboutUpdates, installedBuild, installedUpdater, updateChoice } from './updates';
import { localFacts, type LeadFacts } from './fleet/lead-models';
import { cancelOllamaPull, ollamaStatus, pullOllama, startOllama } from './ollama-setup';
import { codexLogin, codexStatus, stopCli } from './codex-provider';
import { checkOpenRouterKey, HttpStatusError, listModels, mayBeBilled, onThisPc, probeLocalModels, providerBinding, providerUrl, recipientOf, sendSetupTest, streamChat } from './provider';
import { checkReach, lastKnock, openFirewallApps } from './bridge/reachability';
import { checkCloud } from './ollama-cloud';
import { withoutPrice } from './usage-meter';
import { agentInstructions, parseTool, repeatsRejected, toolDefinitions, toolNames, visualTool } from './tools';
import { isSecret, requiresReview, Workspace } from './workspace';
import { lookFor } from './look';
import { applyChanges, currentMatches, prepareRestore, previewWrite } from './journal';
import { reviewCommand, runApprovedCommand } from './command';
import { reviewTool, setNeverRun } from './danger';
import { editNeverRun } from '../never-run';
import { offlineHint, outputForModel, reviewSandboxCommand, runShellCommand, usesNetwork } from './shell';
import { commandsRunOn, noCommandsHere, openAdapter, prepareSandbox } from './sandbox';
import { customCommands, discoverRules, projectNotes } from './commands';
import { personalSkillProblem } from './skills';
import { installPlugin, listPlugins, pluginContent, removePlugin, reviewPlugin, setPluginEnabled } from './plugins';
import { pluginFixtures } from './plugin-fixture';
import { mentionedPaths, type SlashCommand } from '../composer';
import { recentTurns, runCeilingMs, stepLimit } from './run-limits';
import { activeSummary, compactionCut, contextTurns, estimateContext, shouldCompact, summaryInstructions, summaryTurnId, transcriptForSummary, type TaskSummary } from './compaction';
import { parseTodos, todoProgress } from '../todos';
import type { Attachment, PhoneStatus } from '../shared';
import { decodeChatBackup, encodeChatCode, decodePersona, decodePrompts, encodePersona, encodePrompts, mergeChats, phoneHealth, validatePrompt } from './phone';
import { Notices, question, settleMs, threadNotice } from './notices';
import { FleetService } from './fleet/service';
import { enableDialog, listDialog, mergeDialog, pushDialog } from './github/dialogs';
import { GithubWorks } from './github/work';
import { agentDialog, environmentDialog, leadApplyDialog, leadPullDialog, leadUndoDialog } from './fleet/lead-apply-dialog';
import { fleetFixture } from './fleet/fixture';
import { McpRegistry, type McpServerStatus } from './mcp/registry';
import { recheckTools, rememberTool, toolPermission } from './mcp/allowed';
import { createMcpClient } from './mcp/http';
import { McpOAuth, safeEndpoint } from './mcp/oauth';
import { DeskBridge, type BridgeStatus } from './bridge/server';
import { fileReviewDialog } from './bridge/file-review-dialog';
import { ChatSync } from './bridge/chats';
import { PcModels } from './bridge/models';
import { PhoneHost, startPhoneFleet } from './bridge/host';
import { KeyStoreError } from './key-store';
import { isPackaged } from './packaged';
import { Profiles } from './profiles';
import { loadBridgeConfig, loadIdentity, qrPath, saveBridgeConfig } from './bridge/store';
import { homedir, hostname } from 'node:os';
import { accentNames, mainProfile, noticeSounds, presets, requiresProviderKey, readingFontNames, projectColors, themeNames, zoomLevels, type NoticeSound, type Project, type ProjectColor, type PhoneAction, type Queue, type QueueChange, type Accent, type ReadingFont, type AppData, type ChatTree, type Connection, type Message, type ProviderKind, type Reply, type Theme, type Thread, type ToolCall, type ToolName, type ToolStep, type Zoom } from '../shared';

// Without commands, tasks still read, search and change files.
const milestone = commandsRunOn() ? 5 : 3;

const origin = 'orbit://app';
/** Every flag that runs a fixture or QA check. Each one needs the fixture data, so it implies screenshot mode. */
const qaFlags = new Set(['--orbit-a11y-0.2', '--orbit-damaged-upgrade', '--orbit-d2-qa', '--orbit-d2-search-qa', '--orbit-dictation-probe',
  '--orbit-draft-qa', '--orbit-history-fixture', '--orbit-polish-access', '--orbit-polish-size', '--orbit-screenshots', '--orbit-scroll-qa',
  '--orbit-upgrade-fixture']);
const packaged = isPackaged(app);
const fixtureMode = !packaged && process.argv.some(argument => qaFlags.has(argument) || argument.startsWith('--orbit-capture='));
/** Unpackaged test runs on a desktop someone is using: render offscreen and never show, focus or notify. */
const hiddenRun = !packaged && process.env.ORBIT_HEADLESS === '1';
const offscreen = fixtureMode || hiddenRun;
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-logging');
app.commandLine.removeSwitch('remote-debugging-port');
app.commandLine.removeSwitch('remote-debugging-pipe');
const requestedProfile = app.commandLine.getSwitchValue('user-data-dir');
// A relative folder is resolved against where Orbit was started, so it is never ignored without a word.
const overrideProfile = requestedProfile ? resolve(requestedProfile) : '';
const isolatedProfile = Boolean(overrideProfile);
const nativeLeadProof = fleetLeadNativeProof ? openLeadNativeProof({
  packaged, stage: app.commandLine.getSwitchValue('stage'), entry: process.argv[1],
  root: process.cwd(), profile: overrideProfile,
}) : undefined;
if (fleetLeadNativeProof && !nativeLeadProof) {
  // A rejected proof build never falls through to app profile initialization.
  process.stderr.write('Lead proof refused before profile startup.\n');
  process.exit(73);
}
if (requestedProfile && !isAbsolute(requestedProfile)) process.stderr.write('Using the profile folder ' + overrideProfile + '.\n');
const captureScale = fixtureMode && process.argv.includes('--orbit-capture-hires') ? 2 : 1;
const historyFixture = fixtureMode && process.argv.includes('--orbit-history-fixture');
const upgradeFixture = fixtureMode && process.argv.includes('--orbit-upgrade-fixture');
if (isolatedProfile) app.setPath('userData', overrideProfile);
if (fixtureMode) {
  app.disableHardwareAcceleration();
  if (!isolatedProfile) app.setPath('userData', resolve(app.getAppPath(), '.cache', 'fixture-user-data-0.2'));
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
}
const profiles = new Profiles(app.getPath('userData'));
// Before anything reads the folder, the single-instance lock included. Test runs with sample data have no profiles.
if (!fixtureMode && !nativeLeadProof && profiles.current !== mainProfile) app.setPath('userData', profiles.folder());
protocol.registerSchemesAsPrivileged([
  { scheme: 'orbit', privileges: { standard: true, secure: true } },
  { scheme: 'orbit-file', privileges: { standard: true, secure: true } },
  { scheme: 'orbit-preview', privileges: { standard: true, secure: true } },
]);
app.enableSandbox();

let window: BrowserWindow | undefined;
let refreshTitle: (() => void) | undefined;
let updatable = Promise.resolve(false);
/** The same, once it is known. */
let updatesItself = false;
/** What the owner chose in the window, which keeps it. Unknown until the window has said. */
let languageChoice: LanguageChoice | undefined;
const updateReady = (ready: boolean) => {
  if (window && !window.isDestroyed()) window.webContents.send('orbit:updateReady', ready);
};
const updates = updateChoice(() => installedUpdater(updateReady), updateReady);
let diagnostics: DesktopDiagnostics | undefined;
let crashes: CrashReports | undefined;
let storage: Storage;
let fleet: FleetService | undefined;
let github: GithubWorks | undefined;
let mcp: McpRegistry | undefined;
let uploads: AttachmentStore;
const photoReviews = new PhotoReviews();
const relayReviews = new RelayReviews(review => {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed() ||
      !window.webContents.getURL().startsWith(origin + '/')) return false;
  // Never publish a review or its one-time token to phone, Quick ask or companion listeners.
  window.webContents.send('orbit:relayReview', review);
  return true;
});
const relaySpend = new RelaySpend(() => state.relaySpent, spent => { state.relaySpent = spent; void persist().catch(() => undefined); });
/** The way to the next provider for one message sent from the main window. */
function relayAccess(thread: Thread): RelayAccess | undefined {
  const access = relayReviews.access(thread.id, (id, binding) => storage.key(id, binding));
  return access && { ...access, spend: relaySpend, switched: (entry, receipt) => {
    state.relayLog = [{ at: Date.now(), ...entry }, ...state.relayLog ?? []].slice(0, relayLogKept);
    window?.webContents.send('orbit:stream', { threadId: thread.id, messageId: '', relay: receipt } satisfies StreamEvent);
  } };
}
let closingUploads = false;
let state: AppData;
let drafts: ComposerDrafts;
let openedHistory: HistoryStartup | undefined;
let whatsNewPending = false;
/** What the settings agent changes outside the saved settings. A setting that this PC doesn't have is left out, and then the agent can't name it. */
function liveSettings(): SettingsAgentHost['live'] {
  const live: SettingsAgentHost['live'] = {}, lead = fleet?.lead, tasks = fleet, phone = bridge;
  if (lead) live.fullAutonomy = { read: () => lead.status().full, write: async value => { await lead.setFull(value === true, value === true); } };
  if (tasks) live.tasksAtOnce = { read: () => tasks.concurrency, write: async value => tasks.setConcurrency(value) };
  if (languageChoice) live.language = { read: () => languageChoice!, write: async value => {
    languageChoice = value as LanguageChoice;
    window?.webContents.send('orbit:chooseLanguage', value);
  } };
  if (updatesItself) live.checkUpdates = { read: () => Boolean(state.checkUpdates), write: value => saveUpdateChoice(value === true) };
  const quick = (read: (now: QuickOptions) => SettingValue, change: (value: never) => Partial<QuickOptions>) => ({ read: () => read(state.quickAsk ?? quickDefault), write: async (value: SettingValue) => {
    const before = state.quickAsk ?? quickDefault, { notice } = await applyQuick({ ...before, ...change(value as never) }, before);
    if (notice) throw new Error(notice);
  } });
  live.quickAskKey = quick(now => now.key, (key: QuickOptions['key']) => ({ key }));
  live.quickAsk = quick(now => now.enabled, (enabled: boolean) => ({ enabled }));
  live.snipKey = quick(now => now.snipKey ?? snipKeys[0], (snipKey: SnipKey) => ({ snipKey }));
  live.snipToAsk = quick(now => now.snip === true, (snip: boolean) => ({ snip }));
  if (process.platform === 'win32' && !fixtureMode) {
    const launcher = (key: 'tray' | 'shortcut') => ({ read: () => launcherOptions(state.driveLauncher)[key], write: async (value: SettingValue) => {
      const { notice } = await applyDriveLauncher({ ...launcherOptions(state.driveLauncher), [key]: value === true });
      if (notice) throw new Error(notice);
    } });
    live.driveTray = launcher('tray');
    live.driveShortcut = launcher('shortcut');
  }
  if (phone) {
    const access = (key: 'enabled' | 'tailnet' | 'fleetAccess' | 'approveResults' | 'approveSettings' | 'chatSync') => ({ read: () => Boolean(phone.status()[key]), write: (value: SettingValue) => phone.update({ [key]: value === true }) });
    live.phonePort = { read: () => phone.status().port, write: value => phone.update({ port: Number(value) }) };
    live.phoneAccess = access('enabled');
    live.phoneTailnet = access('tailnet');
    live.phoneFleet = access('fleetAccess');
    live.phoneResults = access('approveResults');
    live.phoneSettings = access('approveSettings');
    live.phoneChats = access('chatSync');
  }
  return live;
}
const settingsAgent = new SettingsAgent({
  data: () => state,
  get live() { return liveSettings(); },
  applied(setting, value) {
    if (setting === 'theme') { nativeTheme.themeSource = state.theme === 'midnight' ? 'dark' : state.theme; refreshTitle?.(); }
    if (setting === 'zoom') window?.webContents.setZoomFactor(state.zoom ?? 1);
    if (setting === 'spellcheck') session.defaultSession.setSpellCheckerEnabled(value === true);
    if (setting === 'browsePages' && !value) { closeAllPages(); fleet?.revokePages(); }
    if (setting === 'autoContinue' && !value) stopContinuing();
    if (setting === 'driveTasks' && !value) drive.stopTask();
    if (setting === 'driveOnly' || setting === 'driveNever') drive.stop();
    if (setting === 'blockedCommands') setNeverRun(state.neverRun);
    // A review that is open describes what would be sent with the old settings.
    if (isRelaySetting(setting) || ['replyStyle', 'ownName', 'aboutOwner', 'assistant', 'useMemory', 'defaultModel', 'modelOrder'].includes(setting)) { photoReviews.invalidate(); relayReviews.invalidate(); }
  },
  persist,
  readCredential: connection => fixtureMode ? Promise.resolve('fixture-credential') : storage.key(connection.id, providerBinding(connection)),
  async ask(system, words, signal) {
    if (fixtureMode) return fixtureSettingsAnswer(words);
    const saved = state.connections.find(item => item.id === state.activeConnection);
    if (!saved) throw new Error('Save a model in Settings first.');
    const connection = { ...saved };
    const key = connection.keyMask ? await storage.key(connection.id, providerBinding(connection)) : undefined;
    guardSettingsDispatch(system, words, key);
    signal.throwIfAborted();
    let text = '';
    const reply = await streamChat({ ...connection, webSearch: false }, key, [{ id: '', role: 'user', status: 'done', text: words }], signal, delta => { text += delta; }, system);
    return text || reply.content || '';
  },
  changed: () => window?.webContents.send('orbit:settingsAgent', settingData(state)),
});
const quickWindow = new QuickWindow();
const quickHotkey = new QuickRegistration(
  (key, action) => globalShortcut.register(key, action), key => globalShortcut.unregister(key),
  () => {
    if (!state.quickAsk?.enabled || !window || window.isDestroyed()) return;
    void quickWindow.show(origin, offscreen).catch(() => undefined);
  });
const snipHotkey = new QuickRegistration<SnipKey>(
  (key, action) => globalShortcut.register(key, action), key => globalShortcut.unregister(key), () => void snipToAsk());
// One snip waits in Quick ask at a time. It is a saved image only once the question is sent.
let quickSnip: Attachment | undefined;
let snipping: AbortController | undefined;

/** With `before`, a shortcut that is taken changes nothing. Without it, only that shortcut stays off. */
async function applyQuick(wanted: QuickOptions, before?: QuickOptions) {
  const { options, notice } = fixtureMode ? { options: wanted } as ReturnType<typeof registerQuick>
    : before ? replaceQuick(wanted, before, quickHotkey, snipHotkey) : registerQuick(wanted, quickHotkey, snipHotkey);
  state.quickAsk = options;
  if (!before || !notice) quickNotice = notice;
  if (!options.enabled || !options.snip) { snipping?.abort(); await dropSnip(); }
  if (!options.enabled) {
    if (quickActive) streams.get(quickActive)?.abort();
    quickWindow.close();
  }
  return { options, notice };
}

async function applyDriveLauncher(options: DriveLauncherOptions) {
  if (changingDriveLauncher) throw new Error('Wait for the last change of the Drive tray or shortcut.');
  changingDriveLauncher = true;
  try {
    const result = await driveLauncher.apply(options);
    state.driveLauncher = result.options;
    return result;
  } finally { changingDriveLauncher = false; }
}

/** Nothing goes on by itself from here: running replies aren't restarted, and unfinished ones wait for the owner. */
function stopContinuing() {
  for (const controller of streams.values()) disabledRuns.add(controller);
  for (const waiter of retryWaits) waiter.abort();
  for (const thread of state.threads) {
    if (streams.has(thread.id)) delete thread.resume;
    else if (thread.resume) {
      discardBookmark(thread);
      publishThread(thread);
    }
  }
}

async function dropSnip() {
  const file = quickSnip;
  quickSnip = undefined;
  if (file) await uploads.remove(file.id).catch(() => undefined);
}

/** The owner pressed the snip shortcut: pick a region of the active window, then open Quick ask with it. */
async function snipToAsk() {
  if (!state.quickAsk?.enabled || !state.quickAsk.snip || snipping || quickActive || !window || window.isDestroyed()) return;
  const controller = snipping = new AbortController();
  try {
    quickWindow.hide();
    const region = await chooseRegion(controller.signal, () => driveApps(state.driveApps));
    if (!region) return;
    await stageRegion<Attachment>(controller.signal, region.png, {
      save: png => uploads.add('Snip from ' + region.app + '.png', png, true, false, false),
      remove: file => uploads.remove(file.id), clear: dropSnip,
      stage: file => { quickSnip = file; }, open: () => quickWindow.show(origin, offscreen, controller.signal),
      current: file => quickSnip === file, show: file => quickWindow.emit('quickSnip', file),
    });
  } catch {
    if (controller.signal.aborted) return;
    await quickWindow.show(origin, offscreen, controller.signal).catch(() => undefined);
    if (controller.signal.aborted) return;
    quickWindow.emit('quickSnip', undefined, pickFailed);
  } finally {
    if (snipping === controller) snipping = undefined;
  }
}
let quickNotice: string | undefined;
let quickActive: string | undefined;
let quickLast: string | undefined;
const dictation = new Dictation();
const companion = new DriveCompanion(origin, () => ({ theme: state.theme, accent: state.accent, reduceMotion: state.reduceMotion }));
setFrameAccent(() => state.accent);
const driveLauncher = new DriveLauncher((key, action) => globalShortcut.register(key, action), key => globalShortcut.unregister(key),
  async (open, stop) => {
    const icon = await app.getFileIcon(process.execPath, { size: 'small' });
    if (icon.isEmpty()) throw new Error('Drive icon unavailable.');
    const tray = new Tray(icon);
    tray.on('click', open);
    return {
      update(status) {
        tray.setToolTip(nativeText('Orbit Drive · {0}', nativeText(status)));
        tray.setContextMenu(Menu.buildFromTemplate([
          { label: nativeText('Drive · {0}', nativeText(status)), enabled: false },
          { label: nativeText('Open Drive Settings'), click: open },
          { label: nativeText('Stop Drive'), click: stop },
        ]));
      },
      close() { tray.destroy(); },
    };
  }, () => {
    const target = window;
    if (!target || target.isDestroyed()) return;
    talk.discard();
    drive.stop();
    if (target.isMinimized()) target.restore();
    if (!hiddenRun) { target.show(); target.focus(); }
    target.webContents.send('orbit:driveSettings');
  }, () => { talk.discard(); drive.stop(); });
let changingDriveLauncher = false;
const drive = new DriveSession(undefined, undefined, () => driveApps(state.driveApps), (view, avoid) => {
  driveLauncher.update(view.state);
  companion.update(view, avoid);
},
  (id, signal) => companion.presented(id, signal), undefined, exe => notesForProgram(state.driveAppNotes, exe), undefined, allowDrive);
const talk = new PushToTalk();
const driveRecords = new DriveRecords();
/** "Let Orbit use Excel?", asked by the main process so no page can answer it. */
async function allowDrive(app: { app: string; exe: string }, request: DriveRequest, connection: Connection | undefined, signal: AbortSignal, verifyPlace?: string) {
  const recipient = connection ? connection.model + ' · ' + recipientOf(connection) : '', scope = scopeOf(request, recipient, connection && providerBinding(connection));
  if (!verifyPlace && granted(state.driveGrants, app, scope)) return true;
  const owner = window;
  if (!owner || owner.isDestroyed()) return false;
  if (owner.isMinimized()) owner.restore();
  owner.focus();
  const { response } = await dialog.showMessageBox(owner, {
    type: 'question', title: 'Orbit Drive', message: nativeText('Let Orbit use {0}?', app.app),
    detail: [...(verifyPlace ? [nativeText('Check that the foreground page or folder is {0} before allowing the next step.', verifyPlace)] : []), ...consentPlan(request, app.app, recipient)].join('\n'),
    buttons: verifyPlace ? [nativeText('Allow once'), nativeText('Cancel')] : [nativeText('Allow for 2 hours'), nativeText('Allow once'), nativeText('Cancel')],
    defaultId: verifyPlace ? 1 : 2, cancelId: verifyPlace ? 1 : 2, noLink: true, signal,
  });
  if (signal.aborted || (verifyPlace ? response !== 0 : response !== 0 && response !== 1)) return false;
  if (!verifyPlace && response === 0) { state.driveGrants = withGrant(state.driveGrants, app, scope); await persist(); }
  if (owner.isDestroyed()) return false;
  // Back to the app behind Orbit. Drive stops if another one is there now.
  owner.minimize();
  return true;
}

function disableDrive() {
  talk.discard();
  drive.enable(false);
}
let dictationSession: number | undefined;
const streams = new Map<string, AbortController>();
const commands = new Map<string, AbortController>();
const retryWaits = new Set<AbortController>();
const disabledRuns = new WeakSet<AbortController>();
const sending = new Set<string>();
const uploadJobs = new Set<Promise<unknown>>();
const projectJobs = new Set<string>();
const canvasPreviews = new CanvasPreviews();
let temporaryClosing: Promise<void> | undefined;
const saveProposals = new Map<string, { path: string; text: string | Uint8Array | Promise<Uint8Array> }>();
let saveWindow: NodeJS.Timeout | undefined;
let savedBounds = { width: 1280, height: 800 };
let bridge: DeskBridge | undefined;
const chatSync = new ChatSync({
  threads: () => state.threads, busy: thread => replyBusy(thread) || sending.has(thread.id),
  add: thread => { state.threads.unshift(thread); }, drop: thread => { state.threads = state.threads.filter(item => item !== thread); },
  save: () => persist(), changed: thread => publishThread(thread),
});
let phoneHost: PhoneHost | undefined;
/** Tasks whose current work the phone started, so the desktop window is told when they change. */
const phoneDriven = new Map<string, PhoneAction>();
/** Tasks with Full access. Only this window sets it, it is never saved, and work the phone started still asks. */
export const fullAccess = new Set<string>();
/** Tasks whose current run took a message the phone had queued, also when this window sent it or the work began here. */
const phoneWords = new Set<string>();
const forPhone = (thread: Thread) => phoneDriven.has(thread.id) || phoneWords.has(thread.id);
const hasFullAccess = (thread: Thread) => fullAccess.has(thread.id) && !forPhone(thread);
/** A waiting message leaves the queue for the chat. One from the phone makes the rest of the run ask. */
export function takeQueued(thread: Thread, text: string) {
  if (thread.queuedByPhone?.includes(text.trim())) phoneWords.add(thread.id);
  takeFollowUp(thread, text);
}
/** Commands the owner allowed for a project. Work the phone started asks anyway. */
export const grants = new Grants(tellAllowed);
const allowedNow = (): Allowed => ({ grants: grants.list(), offers: Object.entries(state.editCounts ?? {}).filter(([, count]) => count === offerAfter).map(([id]) => id),
  ...!fixtureMode && { trusted: Object.entries(state.folderTrust ?? {}).filter(([, { level }]) => level === 'trusted').map(([id]) => id) } });
function tellAllowed() { if (window && !window.isDestroyed()) window.webContents.send('orbit:allowed', allowedNow()); }

const reminders = new Set<string>();
/** One call for a request that nobody answered. It never answers for them. */
export function remindOnce(thread: Thread, after = settleMs, kept = () => state.threads.includes(thread),
  tell = (step: ToolStep) => notices.show({ kind: 'needs-you', target: { thread: thread.id }, title: thread.title, body: question(step) })) {
  const step = thread.steps?.find(item => item.status === 'pending');
  if (!step || reminders.has(step.id)) return;
  reminders.add(step.id);
  setTimeout(() => { reminders.delete(step.id); if (step.status === 'pending' && kept()) tell(step); }, after).unref();
}

function emitStream(event: StreamEvent) {
  window?.webContents.send('orbit:stream', event);
  phoneHost?.stream(event);
}
function emitCommand(threadId: string, delta: string) {
  window?.webContents.send('orbit:command', { threadId, delta });
  phoneHost?.output(threadId, delta);
}
function stepChanged(thread: Thread, step: ToolStep, ended?: number) {
  window?.webContents.send('orbit:stream', { threadId: thread.id, messageId: step.id, step: runStep(thread.steps ?? [], step, ended) } satisfies StreamEvent);
}
const queueChanges: QueueChange[] = ['add', 'add-now', 'now', 'remove', 'hold'];
const queueOf = ({ queued, queueHeld, queuedByPhone }: Thread): Queue => ({ queued, queueHeld, queuedByPhone });
/** The checklist, mode and goal move on in the window while the reply is still on its way. */
function tellTask(thread: Thread) {
  const { mode, title, plan, todos, goal } = thread;
  window?.webContents.send('orbit:stream', { threadId: thread.id, messageId: '', task: { mode, title, plan, todos, goal } } satisfies StreamEvent);
}
function taskChanged(thread: Thread) {
  if (!thread.steps?.some(step => step.status === 'pending')) notices.answered({ thread: thread.id });
  try { phoneHost?.changed(thread); } catch { /* A phone update never stops the task. */ }
  if (phoneDriven.has(thread.id)) window?.webContents.send('orbit:thread', thread);
}
function publishThread(thread: Thread) {
  if (window && !window.isDestroyed() && !closingUploads) window.webContents.send('orbit:thread', thread);
}
function replyBusy(thread: Thread) {
  return streams.has(thread.id) || sending.has(thread.id) ||
    (!!thread.resume && thread.messages.at(-1)?.status === 'streaming');
}
function stopTask(id: string) {
  closePages(id);
  mcp?.endTask(id);
  const thread = state.threads.find(item => item.id === id);
  if (thread?.resume) {
    const tail = thread.messages.at(-1);
    if (!streams.has(id) && tail?.id === thread.resume.messageId) {
      tail.status = 'cancelled';
      delete tail.error;
      delete tail.retryInSeconds;
    }
    delete thread.resume;
    if (!streams.has(id)) publishThread(thread);
    void persist().catch(() => undefined);
  }
  streams.get(id)?.abort();
  commands.get(id)?.abort();
}

function expectText(value: unknown, limit: number, blank = false): string {
  if (typeof value !== 'string' || value.length > limit || (!blank && !value.trim())) throw new Error('Invalid input.');
  return value;
}

function findThread(id: unknown): Thread {
  const thread = state.threads.find(item => item.id === expectText(id, 128));
  if (!thread) throw new Error('This chat is no longer available.');
  return thread;
}

async function removeChat(id: unknown) {
  const thread = findThread(id);
  if (replyBusy(thread) || thread.steps?.some(step => ['pending', 'running'].includes(step.status))) throw new Error('Resolve the pending activity before deleting this chat.');
  if (leavingChat === thread.id) leavingChat = undefined;
  mcp?.endTask(thread.id);
  state.threads = state.threads.filter(item => item !== thread);
  // Pin cleanup to this save, not to a second deletion that may still be pending.
  const retired = unreferencedUploads(thread, state);
  await persist();
  drafts.discard(draftSlot(thread.id));
  await uploads.removeChat(retired);
}

/** The deleted chat that Undo can still bring back. Undo ends with the window, so the chat goes then. */
let leavingChat: string | undefined, leavingRemoval: Promise<void> | undefined;
function finishRemoval() {
  if (leavingChat) leavingRemoval = removeChat(leavingChat).catch(() => undefined);
  return leavingRemoval;
}

function validateConnection(value: unknown): Connection {
  if (!value || typeof value !== 'object') throw new Error('Choose a provider.');
  const input = value as Partial<Connection>;
  if (!input.kind || !Object.hasOwn(presets, input.kind)) throw new Error('Unknown provider.');
  const kind = input.kind as ProviderKind;
  const name = expectText(input.name, 80).trim();
  const id = expectText(input.id, 128, true);
  const model = expectText(input.model, 256, true).trim();
  if (input.toolProtocol !== undefined && input.toolProtocol !== 'native' && input.toolProtocol !== 'text') throw new Error('Unknown tool protocol.');
  let url: string;
  try { url = providerUrl(kind, expectText(input.url, 2048, true).trim()); }
  catch { throw new Error('Use HTTPS for remote providers or a local loopback address.'); }
  const contextTokens = input.contextTokens;
  if (contextTokens !== undefined && (!Number.isSafeInteger(contextTokens) || contextTokens < 1 || contextTokens > 1_000_000_000)) {
    throw new Error('Enter a positive context length, or leave it blank.');
  }
  return { id, kind, name, url, model, toolProtocol: kind === 'codex' ? 'native' : input.toolProtocol ?? 'native', contextTokens };
}

function matchingConnection(candidate: Connection) {
  return state.connections.find(connection => connection.id === candidate.id &&
    connection.kind === candidate.kind && connection.url === candidate.url);
}

const historyReview = new HistoryReview();

async function persist() {
  if (fixtureMode) return;
  if (historyReview.saving) await historyReview.saving.catch(() => undefined);
  try {
    await storage.write(state);
    bridge?.chatsChanged();
  } catch (error) {
    // The IPC reply carries the SaveError's plain message to the window; the log keeps only the event.
    diagnostics?.record('save-failed');
    throw error;
  }
}

/** Until its folder is trusted, a task only reads there, and nothing kept in the folder instructs the model. */
const readsOnly = (thread: Thread, trusts = state.folderTrust) => !fixtureMode && Boolean(thread.workspace && thread.workspaceId)
  && trustOf(trusts, { id: thread.workspaceId!, directory: thread.workspace! }) !== 'trusted';

function rememberTrust(scope: Folder, level: TrustLevel) { state.folderTrust = withTrust(state.folderTrust, scope, level); }

/** Asked by the main process, so neither a page nor a model can answer it. */
async function askTrust(scope: Workspace, moment: TrustMoment) {
  if (trustOf(state.folderTrust, scope) === 'trusted') return 'trusted';
  const { message, detail, buttons, levels } = trustQuestion(scope.directory, moment);
  if (!window || window.isDestroyed()) throw new Error('Open Orbit first.');
  const { response } = await dialog.showMessageBox(window, { type: 'question', title: 'Orbit', message, detail, buttons,
    defaultId: buttons.length - 1, cancelId: buttons.length - 1, noLink: true });
  const level = levels[response];
  if (level) { rememberTrust(scope, level); await persist(); tellAllowed(); }
  return level;
}

/** Before a task may change files or run commands. A phone can't answer for the PC. */
async function needTrust(thread: Thread) {
  if (!readsOnly(thread)) return;
  if (phoneDriven.has(thread.id) || await askTrust(await taskWorkspace(thread), 'again') !== 'trusted') throw new Error(noTrust);
}

/** The folder whose notes, commands, skills and sub-agents a task follows. */
const guidingFolder = async (thread: Thread) => thread.workspace && !readsOnly(thread) ? await taskWorkspace(thread) : undefined;

async function taskWorkspace(thread: Thread) {
  if (thread.mode === 'chat' || !thread.workspace || !thread.workspaceId) throw new Error('Choose a workspace folder first.');
  return Workspace.open(thread.workspace, thread.workspaceId);
}

function applyTree(thread: Thread, tree: ChatTree) {
  Object.assign(thread, tree);
  thread.messages = activePath(tree);
}

function appendTurn(thread: Thread, message: Message, parentId = thread.messages.at(-1)?.id ?? null) {
  const tree = addChild(treeOf(thread), parentId, message);
  applyTree(thread, tree);
  return tree.nodes[message.id];
}

function addComparison(thread: Thread, originalId: string, answer: Message) {
  const result = addComparedReply(treeOf(thread), originalId, answer);
  applyTree(thread, result);
  return result.nodes[answer.id];
}

function canChangeChat(thread: Thread) {
  if (thread.mode !== 'chat' || replyBusy(thread)) {
    throw new Error('Finish the current reply before changing this chat.');
  }
}

function chatMessage(thread: Thread, id: unknown, role?: Message['role']) {
  const key = expectText(id, 128);
  if (!thread.messages.some(message => message.id === key)) throw new Error('This chat changed. Open it again.');
  const message = treeOf(thread).nodes[key];
  if (!message || (role && message.role !== role)) throw new Error('Choose a message in this chat.');
  if (message.inherited && message.displayOnly) throw new Error('Imported messages are for reading only.');
  if (message.picture) throw new Error('Choose Try again on the picture to see its price first.');
  if (message.photoBatch && role === 'assistant') {
    throw new Error('Photo batches cannot be sent again. Start a new review instead.');
  }
  return message;
}

function chatConnection(thread: Thread, model?: string) {
  const selected = state.connections.find(item => item.id === (thread.model ? thread.connectionId : state.activeConnection));
  if (!selected) throw new Error('Choose a model in Settings first.');
  return { ...selected, model: model ?? thread.model ?? selected.model };
}

/** Sub-agents from the owner's folder and the project's `.orbit/agents` folder. Never offered in plain chat. */
async function chatSkills(thread: Thread): Promise<SlashCommand[]> {
  try {
    const scope = await guidingFolder(thread);
    return await taskSkills(app.getPath('userData'), scope, (await pluginContent(app.getPath('userData'))).skills);
  } catch { return []; }
}

async function chatSubAgents(thread: Thread): Promise<SubAgent[]> {
  try {
    const scope = await guidingFolder(thread);
    return await loadSubAgents(app.getPath('userData'), scope, (await pluginContent(app.getPath('userData'))).agents);
  } catch { return []; }
}

/** Reads a sub-agent may run itself: only in a task folder, and only those this task allows without review. */
function subAgentReads(thread: Thread, connection: Connection): ToolName[] {
  if (!thread.workspace || thread.mode === 'chat' || connection.toolProtocol === 'text') return [];
  return subAgentReadTools.filter(name => permissionFor(thread.options, name, state.approveReads) === 'allow');
}

/** One sub-agent answers one task. It gets nothing from the chat except the task text, and it can never change anything. */
async function runSubAgent(thread: Thread, connection: Connection, key: string | undefined, agent: SubAgent, task: string, signal: AbortSignal) {
  const reads = subAgentReads(thread, connection);
  const system = agent.body + '\n\nYou are a sub-agent. Answer the task directly and completely. You cannot change files or run commands.'
    + (reads.length ? ' You can look at files in the task folder with your read tools when the task needs it.' : '');
  return subAgentAnswer((messages, tools) => streamChat(connection, key, messages, signal, () => {}, system, tools), task, reads,
    async (name, params) => performRead(await taskWorkspace(thread), name, params), signal);
}

/** The read-only workspace tools. Paths go through the workspace, which blocks links, parent folders and secret files. */
async function performRead(scope: Workspace, name: ToolName, params: ToolStep['params']) {
  if (name === 'list_files' || name === 'read_file' || name === 'search_files') return lookFor(scope, name, params);
  throw new Error('This tool is unavailable here.');
}

const plainReads: ReadonlySet<string> = new Set(['list_files', 'read_file', 'search_files']);

/** Only servers checked by the owner in this session can offer tools. */
async function chatMcpTools(): Promise<QualifiedMcpTool[]> {
  if (!mcp) return [];
  try { return qualifyMcpTools(await mcp.discover()); } catch { return []; }
}

function externalToolNote(tools: readonly QualifiedMcpTool[]) {
  const list = tools.map(tool => ({ name: tool.name, description: tool.description, parameters: tool.inputSchema }));
  return `External tools from MCP servers the owner set up. Each call follows the owner's tool permissions, so use one only when it helps, and never say it ran before its result arrives. Tools: ${JSON.stringify(list)}`;
}

/** Gives one call of a reply its result without a step of its own, because nothing ran. */
function answerCall(thread: Thread, toolId: string, text: string) {
  appendTurn(thread, { id: randomUUID(), role: 'tool', status: 'done', text, toolId });
}

/** Answers the calls that will not run any more, so the next request has a result for each. */
function settleCalls(thread: Thread, text: string = notRun.stopped) {
  for (const { id } of openCalls(thread.messages)?.calls ?? []) answerCall(thread, id, text);
}

function appendToolResult(thread: Thread, step: ToolStep, result: string) {
  step.output = fitResult(result, step.callId ? openCalls(thread.messages)?.message.toolCalls?.length ?? 1 : 1);
  appendTurn(thread, { id: randomUUID(), role: 'tool', status: 'done',
    text: step.callId ? step.output : 'Orbit tool result (' + step.name + '):\n' + step.output, toolId: step.callId });
}

/** A task stopped inside a step has no reply to mark, so it gets an empty one that says so and offers Continue. */
function noteStopped(thread: Thread) {
  settleCalls(thread);
  if (thread.mode === 'chat' || thread.finished || thread.messages.at(-1)?.role !== 'tool') return;
  appendTurn(thread, { id: randomUUID(), role: 'assistant', text: '', status: 'cancelled' });
}

function browserReview(thread: Thread, step: ToolStep) {
  const page = openedPage(thread.id);
  const selected = state.connections.find(item => item.id === thread.connectionId);
  const connection = selected && selectedModel(thread, { ...selected, model: thread.model ?? selected.model });
  if (!state.browsePages || !state.threads.includes(thread) || thread.mode !== 'act' || !thread.steps?.includes(step) ||
      step.name !== 'browser_action' || step.params.action !== 'screenshot' ||
      permissionFor(thread.options, 'browse_page') === 'deny' || permissionFor(thread.options, 'browser_action') === 'deny' ||
      !connection || !acceptsFrame(connection) || !page || !page.revision() || page.revision() !== step.params.view ||
      siteOf(page.url()) !== step.params.site) throw new Error('This page or task changed. Request a new screenshot.');
  return { page, connection };
}

/** Hook programs get the write scope approved commands have: the task folder and Orbit's sandbox temp. */
async function hookSandbox(scope: Workspace) {
  return process.platform === 'win32' ? prepareSandbox(app.getPath('userData'), scope.directory, scope.id) : undefined;
}

async function performTool(thread: Thread, step: ToolStep, run: ReturnType<typeof runBudget>, pageReceipt?: unknown) {
  if (step.name === 'delegate') {
    const { agent, connection, task } = consumeDelegation(step, {
      ...delegationContext(thread, thread.connectionId ?? state.activeConnection),
      denied: permissionFor(thread.options, 'delegate') === 'deny',
    });
    const signal = commands.get(thread.id)?.signal;
    if (!signal || thread.mode === 'chat') throw new Error('Ask a sub-agent from a task.');
    const key = connection.keyMask ? await storage.key(connection.id, providerBinding(connection)) : undefined;
    run.throwIfAborted();
    signal.throwIfAborted();
    return await runSubAgent(thread, connection, key, agent, task, signal) || '(No answer)';
  }
  if (step.name === 'browse_page') {
    if (thread.mode !== 'act' || !state.browsePages) throw new Error('Web pages are turned off in Settings.');
    const signal = commands.get(thread.id)?.signal;
    run.throwIfAborted();
    return pageForModel(await openPage(thread.id, String(step.params.url), signal, step.params.new_tab === 'yes'));
  }
  if (step.name === 'browser_action') {
    if (thread.mode !== 'act' || !state.browsePages) throw new Error('Web pages are turned off in Settings.');
    run.throwIfAborted();
    if (step.params.action === 'screenshot') {
      const signal = commands.get(thread.id)?.signal;
      if (!signal || !pageReceipt) throw new Error('Review the screenshot on the PC first.');
      const { connection } = browserReview(thread, step);
      const key = connection.keyMask ? await storage.key(connection.id, providerBinding(connection)) : undefined;
      run.throwIfAborted();
      signal.throwIfAborted();
      const current = browserReview(thread, step);
      if (current.connection.id !== connection.id || providerBinding(current.connection) !== providerBinding(connection))
        throw new Error('The model changed. Request a new screenshot.');
      const png = current.page.preview.take(step.id, current.page.revision(), current.connection, pageReceipt);
      return describeBrowserFrame(current.connection, key, png, signal);
    }
    const element = typeof step.params.element === 'number' ? step.params.element : undefined;
    const page = await actOnPage(thread.id, String(step.params.action) as BrowserAction, element, String(step.params.text ?? ''),
      step.params.submit === 'yes', typeof step.params.key === 'string' ? step.params.key : undefined, commands.get(thread.id)?.signal,
      typeof step.params.tab === 'number' ? step.params.tab : undefined);
    return page ? pageForModel(page) : 'Closed the page.';
  }
  if (step.name === 'drive_app') {
    if (thread.mode !== 'act' || !state.driveTasks || process.platform !== 'win32') throw new Error('Drive for tasks is turned off in Settings.');
    const owner = window;
    if (!owner || owner.isDestroyed() || talk.busy || dictationSession !== undefined) throw new Error('Stop voice typing before Drive starts.');
    // Plan with the model and effort the task itself uses, not the connection's saved default.
    const connection = selectedModel(thread, chatConnection(thread));
    if (!connection.model) throw new Error('Choose a model for this task first.');
    const signal = commands.get(thread.id)?.signal;
    const stop = () => drive.stop();
    signal?.addEventListener('abort', stop, { once: true });
    try {
      run.throwIfAborted();
      // The same session, rules and helper as Settings. The task's own connection and saved key plan each step.
      return await drive.runForTask({ mode: step.params.preview !== 'no' ? 'dry' : 'drive', goal: String(step.params.goal), vision: false },
        { ...connection }, (id, binding) => storage.key(id, binding), () => owner.minimize());
    } finally {
      signal?.removeEventListener('abort', stop);
      const record = drive.lastRecord('task');
      if (record?.instructed) step.instructed = true;
      if (record?.actions.length) { step.actions = record.actions; driveRecords.set(step.id, record); }
      if (!owner.isDestroyed()) { if (owner.isMinimized()) owner.restore(); owner.focus(); }
    }
  }
  if (step.name.startsWith('mcp__')) {
    const registry = mcp;
    if (thread.mode !== 'act' || !registry) throw new Error('External tools run only in Act.');
    const server = String(step.params.server), tool = String(step.params.tool), config = String(step.params.config ?? '');
    const key = externalKey(server, tool, config);
    if (permissionFor({ policy: state.externalPolicy }, key) === 'deny') throw new Error('This tool is now blocked.');
    const input = parseMcpArguments(step.params.arguments);
    const reviewed = reviewTool(tool, input, 'ask', thread.workspace);
    if (reviewed.stopped) throw new Error(reviewed.stopped);
    if (reviewed.risks.some(risk => !step.risks?.includes(risk))) throw new Error('This call needs a new review. Request it again.');
    const result = await registry.call(server, tool, input, config, { task: thread.id, project: thread.workspaceId }, commands.get(thread.id)?.signal);
    step.commandState = result.isError ? 'failed' : 'completed';
    return result.text || '(No output)';
  }
  const scope = await taskWorkspace(thread);
  run.throwIfAborted();
  if (step.name === 'run_command' && step.shell) {
    const source = String(step.params.command);
    const review = reviewSandboxCommand(source, scope.directory);
    if (thread.mode !== 'act' || review.blocked) throw new Error(review.blocked ?? 'This command is blocked.');
    if ((review.risks ?? []).some(risk => !step.risks?.includes(risk))) throw new Error('This command changed after review.');
    const controller = commands.get(thread.id);
    if (!controller) throw new Error('A command approval is required.');
    const open = step.network ? undefined : await openAdapter();
    // A VPN can connect while the card waits. The answer was for a command without the network.
    if (open) throw new Error('Orbit can’t turn the network off while “' + open + '” is connected. Send the command again so the owner can decide.');
    const sandbox = { ...await prepareSandbox(app.getPath('userData'), scope.directory, scope.id), offline: !step.network };
    const began = performance.now();
    const result = await runShellCommand(scope.directory, source, controller.signal, delta => emitCommand(thread.id, delta), undefined, undefined, sandbox);
    step.ms = Math.round(performance.now() - began);
    step.commandState = result.state;
    if (result.exitCode !== undefined) step.exitCode = result.exitCode;
    const exit = result.exitCode === undefined ? '' : ' Exit code ' + result.exitCode + '.';
    return 'Command ' + result.state + '.' + exit + '\n' + (outputForModel(result.output, undefined, result.omitted) || '(No output)') + (sandbox.offline && result.state !== 'completed' ? '\n' + offlineHint : '');
  }
  if (step.name === 'run_command') {
    const review = reviewCommand(String(step.params.command));
    if (thread.mode !== 'act' || !review.command) throw new Error('This command is blocked.');
    const controller = commands.get(thread.id);
    if (!controller) throw new Error('A command approval is required.');
    const began = performance.now();
    const result = await runApprovedCommand(scope, review.command, controller.signal, delta => emitCommand(thread.id, delta));
    step.ms = Math.round(performance.now() - began);
    step.commandState = result.state;
    return 'Command ' + result.state + '.\n' + (result.output || '(No output)') + (result.truncated ? '\n[Output capped at 32 KiB]' : '');
  }
  if (step.name === 'write_file' || step.name === 'edit_file' || step.name === 'restore') {
    if (thread.mode !== 'act' || !step.changes?.length) throw new Error('A reviewed change is required in Act.');
    // Someone can commit while a restore waits for its answer.
    if (step.name === 'restore' && step.head) {
      const files = await committedSince(scope.directory, new Map(step.changes.map(change => [change.path, step.head!])));
      if (files.length) throw new Error(rewindCommitted(files));
    }
    const head = await gitHead(scope.directory);
    await applyChanges(scope, app.getPath('userData'), thread.id, step.id, step.changes);
    step.checkpoint = true;
    if (head) step.head = head; else delete step.head;
    const names = step.changes.map(change => change.path).join(', ');
    const count = step.selectedHunks;
    const note = count ? ' The owner approved ' + count.accepted + ' of ' + count.total + ' changes. Leave the others as they are.' : '';
    return (step.name === 'restore' ? 'Restored ' : 'Updated ') + names + '.' + note;
  }
  return performRead(scope, step.name as ToolName, step.params);
}

async function completeTool(thread: Thread, step: ToolStep, approved: boolean, feedback: string, run: ReturnType<typeof runBudget>, pageReceipt?: unknown,
  save: () => Promise<void> = persist, trusts = state.folderTrust, ready?: () => Promise<string>) {
  if (step.status !== 'pending') throw new Error('This approval is no longer pending.');
  const guard = pageGuard(thread);
  if (approved && !guard.mayRun(step.decision)) throw new Error('Review this step and allow it once.');
  step.status = approved ? 'running' : 'rejected';
  if (!approved) {
    if (step.name === 'browser_action' && step.params.action === 'screenshot') openedPage(thread.id)?.preview.clear();
    appendToolResult(thread, step, 'The owner rejected this step. Do not request the same step again. Try another approach or ask the owner how to continue.' + (feedback ? ' Feedback: ' + feedback : ''));
    await save();
    return;
  }
  const cancellable = step.name === 'run_command' || step.name === 'delegate' || step.name === 'browse_page' || step.name === 'browser_action'
    || step.name === 'drive_app' || step.name.startsWith('mcp__');
  if (cancellable) commands.set(thread.id, new AbortController());
  stepChanged(thread, step);
  try {
    await save();
    taskChanged(thread);
    if (!taskToolInMode(readsOnly(thread, trusts) && thread.mode === 'act' ? 'plan' : thread.mode, step.name) || permissionFor(thread.options, step.name) === 'deny')
      throw new Error('This tool is now blocked.');
    const trust = taskHookTrust(thread);
    if (trust && (await hookFile(await taskWorkspace(thread))).digest !== trust) {
      throw new Error('Project hooks changed. Review the hooks and request the step again.');
    }
    // A page must not be able to run a project hook while the step is still waiting for review.
    if (trust && step.name !== 'restore' && guard.review) {
      const scope = await taskWorkspace(thread);
      await runHooks(scope, () => taskHookTrust(thread), 'PreToolUse', { tool: step.name, input: step.params },
        commands.get(thread.id)?.signal ?? run.signal, () => hookSandbox(scope));
    }
    commands.get(thread.id)?.signal.throwIfAborted();
    run.throwIfAborted();
    const output = await (ready ? ready() : performTool(thread, step, run, pageReceipt));
    step.status = step.commandState === 'stopped' ? 'interrupted' :
      step.commandState === 'failed' || step.commandState === 'timed-out' ? 'failed' : 'approved';
    appendToolResult(thread, step, output);
  } catch (error) {
    if (commands.get(thread.id)?.signal.aborted || run.signal.aborted) {
      step.status = 'interrupted';
      step.commandState = 'stopped';
      appendToolResult(thread, step, 'This step was interrupted. Check the result before trying it again.');
    } else {
      step.status = 'failed';
      appendToolResult(thread, step, error instanceof Error && !('code' in error) ? error.message : 'The workspace item could not be accessed.');
    }
  } finally {
    if (cancellable) commands.delete(thread.id);
    stepChanged(thread, step, Date.now());
  }
  await save();
  taskChanged(thread);
}

/** How much context a local server loaded a model with, by connection and model, as the server last said. */
const loadedContexts = new Map<string, number>();
const loadedKey = ({ id, model }: Connection) => id + '\n' + model;
/** What fits before the model or its server drops something: the smaller of what is set and what is loaded. */
function contextLimit(connection: Connection) {
  const sizes = [connection.contextTokens, loadedContexts.get(loadedKey(connection))].filter(size => size !== undefined);
  return sizes.length ? Math.min(...sizes) : undefined;
}

/** The task, by its first message, whose automatic summary failed. */
const failedSummaries = new WeakMap<Thread, string>();

/** Replaces older messages with handover notes the model writes, and leaves a divider in the conversation. */
async function compactThread(thread: Thread, connection: Connection, key: string | undefined, signal: AbortSignal) {
  const previous = activeSummary(thread.messages, thread.summary);
  const cut = compactionCut(thread.messages, previous);
  if (!cut) return false;
  const turns = thread.messages.slice(cut.from, cut.to).filter(turn => !turn.displayOnly);
  const text = await writeSummary(turns, previous, connection, key, signal);
  thread.summary = { text, upTo: cut.upTo, created: Date.now(), replaced: turns.length + (previous?.replaced ?? 0) };
  appendTurn(thread, { id: randomUUID(), role: 'assistant', status: 'done', displayOnly: true, notice: 'summary', text });
  thread.usedTokens = estimateContext(await promptFor(thread), contextTurns(thread.messages, thread.summary));
  return true;
}

async function writeSummary(turns: readonly Message[], previous: TaskSummary | undefined, connection: Connection, key: string | undefined, signal: AbortSignal) {
  const size = contextLimit(connection), limit = size ? Math.min(120_000, Math.max(8_000, size * 2)) : 120_000;
  const transcript = transcriptForSummary(turns, previous, limit);
  let text = '';
  const result = await streamChat(connection, key, [{ id: '', role: 'user', status: 'done', text: transcript }], signal,
    delta => { text += delta; }, summaryInstructions);
  signal.throwIfAborted();
  text = (text || result.content || '').trim().slice(0, 12_000);
  if (!text) throw new Error('The model returned an empty summary.');
  return text;
}

function findProject(id: unknown) {
  const project = state.projects?.find(item => item.id === id);
  if (!project) throw new Error('Choose an existing project.');
  return project;
}

function projectUploadGuard(project: Project) {
  if (projectJobs.has(project.id)) throw new Error('Wait for the project file to finish reading.');
}

async function addTrackedUpload(job: Promise<import('../shared').Attachment>) {
  uploadJobs.add(job);
  try { return await job; }
  finally { uploadJobs.delete(job); }
}

async function discardTemporary(thread: Thread) {
  if (!thread.temporary) throw new Error('Choose a temporary chat.');
  streams.get(thread.id)?.abort();
  state.threads = state.threads.filter(item => item !== thread);
  const cleanup = Promise.allSettled([...uploadJobs]).then(() => uploads.closeTemporary());
  temporaryClosing = cleanup;
  try { await cleanup; }
  finally { if (temporaryClosing === cleanup) temporaryClosing = undefined; }
}

function noteFiles(thread: Thread) {
  return [...mentionedPaths(lastGoal(thread.messages)), ...(thread.steps ?? []).slice(-6)
    .filter(step => step.status === 'approved').map(step => String(step.params.path ?? '')).filter(Boolean)];
}

/** Re-read project context on every turn; never reuse notes from a missing or replaced folder. */
export async function taskNotes(thread: Thread, trusts = state.folderTrust) {
  if (thread.mode === 'chat') return '';
  delete thread.instructions;
  let scope: Workspace;
  try { scope = await taskWorkspace(thread); } catch { return ''; }
  const notes = await projectNotes(app.getPath('userData'), readsOnly(thread, trusts) ? undefined : scope, thread.options?.disabled, noteFiles(thread));
  thread.instructions = notes || undefined;
  return notes;
}

async function promptFor(thread: Thread) {
  const project = state.projects?.find(item => item.id === thread.projectId);
  const persona = state.personas.find(item => item.name === (thread.persona ?? state.activePersona));
  const files = await Promise.all((project?.files ?? []).filter(file => file.kind !== 'image')
    .map(async file => ({ file, text: await uploads.text(file.id) })));
  const ownPrompt = thread.systemPrompt === persona?.instructions ? undefined : thread.systemPrompt;
  return systemPrompt({
    persona: persona?.instructions, personal: state.personal, memory: state.memory, useMemory: state.useMemory,
    temporary: thread.temporary, instructions: project?.instructions, files,
    thread: thread.mode === 'chat' ? ownPrompt : [ownPrompt, agentInstructions(thread.mode, await taskNotes(thread), milestone, thread.todos, thread.plan !== undefined, thread.goal?.text)].filter(Boolean).join('\n\n'),
  });
}

type ReplyBranch = { parentId: string | null; previous?: string; hint?: string;
  comparison?: { originalId: string; candidateId: string } };

const waiting = new WaitingSign({
  title(text) { if (window && !window.isDestroyed()) window.setTitle(text); },
  badge(count, text) {
    if (offscreen || !window || window.isDestroyed()) return;
    if (process.platform === 'win32') window.setOverlayIcon(count ? nativeImage.createFromBitmap(dot(), { width: 16, height: 16 }) : null, text);
    else app.setBadgeCount(count);
  },
});
const notices = new Notices({
  focused: () => Boolean(window && !window.isDestroyed() && window.isFocused()),
  system({ title, body, silent }, open) {
    if (!window || offscreen || window.isDestroyed() || !Notification.isSupported()) return;
    try {
      const toast = new Notification({ title, body, silent });
      toast.on('click', open);
      toast.show();
      return toast;
    } catch { /* A notification failure must never change a completed reply. */ }
  },
  inside(target, notice) { if (window && !window.isDestroyed()) window.webContents.send('orbit:notice', target, notice); },
  beep: () => shell.beep(),
  open(target) { if (window && !window.isDestroyed()) { window.show(); window.focus(); window.webContents.send('orbit:openNotice', target); } },
  // Tests run replies without a profile.
  sound: () => state?.noticeSound ?? 'never',
});

const paused = `I paused after ${stepLimit} steps. Send a message to continue.`;
function pauseAtLimit(thread: Thread, assistant: Message, text = paused) {
  assistant.pausedAtLimit = true;
  settleCalls(thread);
  appendTurn(thread, { id: randomUUID(), role: 'assistant', status: 'done', text });
}

export async function respond(thread: Thread, connection: Connection, branch?: ReplyBranch,
  emit: (event: StreamEvent) => void = emitStream,
  runtime = { stream: streamChat, save: persist, prompt: promptFor, data: state, controller: new AbortController() },
  { resume, asked, remainingDeadline, relay, worked = 0 }: { resume?: ReplyJournal; asked?: boolean; remainingDeadline?: number; relay?: RelayAccess;
    /** Work already done in this turn, before a step waited for approval. */
    worked?: number } = {}) {
  const started = Date.now();
  let counted: Message | undefined;
  const goalBefore = thread.goal?.ms ?? 0;
  connection = selectedModel(thread, connection);
  let fallbackUsed = false;
  if (streams.has(thread.id)) throw new Error('A response is already in progress.');
  const controller = runtime.controller;
  const dispatch = relay && !branch && !resume && remainingDeadline === undefined && thread.id !== quickActive
    ? chatRelay(runtime.data, thread, connection, relay) : undefined;
  streams.set(thread.id, controller);
  // Continuity state for this one user message: the replies so far, automatic continuations and stall retries.
  const continuity = runtime.data.continuity ?? defaultContinuity;
  const runReplies: TurnSummary[] = [];
  let pendingNudge: string | undefined;
  let continuations = 0;
  let stalls = resume?.retries ?? 0;
  let retryNode = resume ? thread.messages.at(-1) : undefined;
  let retryAt = resume?.retryAt;
  const enabled = () => continuity.autoContinue && !disabledRuns.has(controller) &&
    (runtime.data.continuity ?? defaultContinuity).autoContinue;
  // Resending can cost a second full reply, so a hosted service needs the owner's own yes. A model on this PC doesn't.
  const mayResend = () => enabled() && (onThisPc(connection) || Boolean(runtime.data.continuity?.resendHosted));
  const canSave = () => !dispatch && thread.mode === 'chat' && !thread.temporary && !thread.archived && !branch?.comparison && !branch?.hint &&
    thread.id !== quickActive && enabled() && thread.connectionId === connection.id && !controller.signal.aborted;
  const limit = remainingDeadline ?? resume?.deadline ?? deadline(thread.options?.budgetMinutes, started);
  // A reply that is still arriving is never cut off early: silence and each reply's own limit end it.
  const parent = limit === undefined ? AbortSignal.any([controller.signal, AbortSignal.timeout(runCeilingMs)]) : controller.signal;
  const budget = runBudget(limit, () => commands.get(thread.id)?.abort(), parent);
  const { signal } = budget;
  const writer = checkpointWriter(runtime.save, () => !!thread.resume && !controller.signal.aborted);
  if (!resume) delete thread.resume;
  let externalTools: QualifiedMcpTool[] = [];
  let subAgents: SubAgent[] = [];
  let skills: SlashCommand[] = [];
  try {
    if (budget.elapsed()) {
      pauseForBudget(thread, connection);
      await runtime.save();
      return thread;
    }
    const key = !dispatch && connection.keyMask ? await storage.key(connection.id, providerBinding(connection)) : undefined;
    // Only Act can request MCP tools. Each call uses the policy for this server configuration.
    externalTools = thread.mode === 'act' ? await chatMcpTools() : [];
    const externalByName = new Map(externalTools.map(tool => [tool.name, tool] as const));
    subAgents = thread.mode === 'chat' ? [] : await chatSubAgents(thread);
    // Skills are text the owner or the project wrote. Reading one changes nothing, so Deny is the only other choice.
    skills = thread.mode === 'chat' || permissionFor(thread.options, 'use_skill') !== 'allow' ? [] : await chatSkills(thread);
    // Web pages are opt-in in Settings, and only Act can open them.
    const browsing = thread.mode === 'act' && Boolean(runtime.data.browsePages) && permissionFor(thread.options, 'browse_page') !== 'deny';
    const extraTools = [...externalTools.map(tool => ({ name: tool.name, description: tool.description, parameters: tool.inputSchema })),
      ...(subAgents.length ? [delegateTool(subAgents, subAgentReads(thread, connection).length > 0)] : []), ...(skills.length ? [skillTool(skills)] : []),
      ...(thread.mode !== 'chat' && permissionFor(thread.options, 'render_visualization') === 'allow' ? [visualTool] : []),
      ...(browsing ? [browseTool, pageActions(acceptsFrame(connection))] : []),
      // Drive for tasks is opt-in in Settings and only on Windows. Each request waits for the owner.
      ...(thread.mode === 'act' && runtime.data.driveTasks && process.platform === 'win32' && permissionFor(thread.options, 'drive_app') !== 'deny' ? [driveTool] : [])];
    const allowed = [...toolNames(thread.mode, milestone), ...extraTools.map(tool => tool.name)];
    let turn = 0, latestReply: Message | undefined;
    /** One call of a reply. `next` goes on, `stop` ends the run or waits for the owner, and `refused` means Orbit never started it. */
    const takeCall = async (call: NonNullable<ReturnType<typeof parseTool>>, assistant: Message, ready?: () => Promise<string>): Promise<'next' | 'stop' | 'refused'> => {
      const guard = pageGuard(thread);
      const step: ToolStep = { ...call, name: call.name as ToolStep['name'], id: randomUUID(), status: 'pending', turn: currentTurn(thread.messages) };
      const mcpTool = externalByName.get(step.name);
      if (mcpTool) step.params = { server: mcpTool.server, config: mcpTool.config ?? '', tool: mcpTool.tool, arguments: step.params.arguments ?? '{}' };
      if (repeatsRejected(thread.steps, step)) {
        // The owner already said no to this exact step since their last message. Don't ask them again.
        (thread.steps ??= []).push(step);
        step.status = 'blocked';
        appendToolResult(thread, step, 'The owner already rejected this exact step. Ask the owner how to continue.');
        return 'stop';
      }
      const external = mcpTool && reviewTool(mcpTool.tool, parseMcpArguments(step.params.arguments),
        toolPermission(runtime.data.externalPolicy, runtime.data.externalAllowed, mcpTool), thread.workspace);
      if (external?.risks.length) step.risks = external.risks;
      const policy = guard.permission(external ? external.permission : stepPermission(thread.options, step.name, Boolean(runtime.data.approveReads), hasFullAccess(thread)));
      try {
        if (!taskToolInMode(thread.mode, step.name)) throw new Error('This tool is not available in the current mode.');
        if (external?.stopped) throw new Error(external.stopped);
        if (policy === 'deny') throw new Error('Blocked by your tool settings.');
        const trust = taskHookTrust(thread);
        if (trust && !guard.review) {
          const hookScope = await taskWorkspace(thread);
          await runHooks(hookScope, () => taskHookTrust(thread), 'PreToolUse', { tool: step.name, input: step.params }, signal, () => hookSandbox(hookScope));
        }
      } catch (error) {
        budget.throwIfAborted();
        (thread.steps ??= []).push(step);
        step.status = 'blocked';
        appendToolResult(thread, step, error instanceof Error ? error.message : 'Tool blocked.');
        return 'refused';
      }
      budget.throwIfAborted();
      if (step.name === 'use_skill') {
        (thread.steps ??= []).push(step);
        try {
          appendToolResult(thread, step, skillText(skills, String(step.params.name)));
          step.status = 'approved';
        } catch (error) {
          step.status = 'failed';
          appendToolResult(thread, step, error instanceof Error ? error.message : 'Orbit could not read that skill.');
        }
        return 'next';
      }
      if (step.name === 'render_visualization') {
        (thread.steps ??= []).push(step);
        step.status = step.params.problem ? 'failed' : 'approved';
        appendToolResult(thread, step, step.params.problem ? String(step.params.problem) : 'Shown to the owner. Say in a sentence what to try.');
        return 'next';
      }
      if (step.name === 'delegate') {
        // A read-only answer can still use provider credits. Respect Ask just as for other tools.
        (thread.steps ??= []).push(step);
        const agent = subAgents.find(item => item.name === String(step.params.agent));
        try {
          if (!agent) throw new Error('That sub-agent is not set up.');
          if (policy !== 'allow') {
            stageDelegation(step, agent, connection, delegationContext(thread, thread.connectionId ?? state.activeConnection));
            return 'stop';
          }
          stepChanged(thread, step);
          const answer = await runSubAgent(thread, connection, key, agent, String(step.params.task), signal);
          step.status = 'approved';
          appendToolResult(thread, step, answer || '(No answer)');
        } catch (error) {
          step.status = 'failed';
          appendToolResult(thread, step, error instanceof Error && !('code' in error) ? error.message : 'The sub-agent could not finish.');
        } finally { if (step.status !== 'pending') stepChanged(thread, step, Date.now()); }
        return 'next';
      }
      (thread.steps ??= []).push(step);
      if (step.name === 'ask_user' || step.name === 'finish') {
        const detail = String(step.params.question ?? step.params.summary);
        if (step.name === 'finish') thread.finished = true;
        step.status = 'approved';
        appendToolResult(thread, step, detail);
        // Results come straight after their reply, before anything else is said.
        settleCalls(thread);
        if (!assistant.text || !step.callId) {
          appendTurn(thread, { id: randomUUID(), role: 'assistant', status: 'done', text: detail });
        }
        return 'stop';
      }
      if (step.name === 'update_todos') {
        try {
          thread.todos = parseTodos(String(step.params.list));
          tellTask(thread);
          const progress = todoProgress(thread.todos);
          step.status = 'approved';
          appendToolResult(thread, step, 'Checklist saved. ' + progress.done + ' of ' + progress.total + ' done.');
        } catch (error) {
          step.status = 'failed';
          appendToolResult(thread, step, error instanceof Error ? error.message : 'The checklist could not be read.');
        }
        return 'next';
      }
      if (step.name === 'browse_page') {
        // Check the address before the owner sees it, so the card only ever offers a page Orbit would open.
        const checked = checkBrowseUrl(String(step.params.url));
        if ('error' in checked) {
          step.status = 'blocked';
          appendToolResult(thread, step, checked.error);
          return 'next';
        }
        step.params = { url: checked.url, ...(step.params.new_tab === 'yes' ? { new_tab: 'yes' } : {}) };
        if (policy !== 'allow') return 'stop';
        await completeTool(thread, step, true, '', budget, undefined, runtime.save, runtime.data.folderTrust);
        return 'next';
      }
      if (step.name === 'drive_app') {
        // Refuse a goal Drive would refuse before the owner sees the card. Drive always waits for the owner, even when allowed.
        try { checkGoal(String(step.params.goal)); } catch {
          step.status = 'blocked';
          appendToolResult(thread, step, 'Drive takes one short goal in plain letters, numbers and basic punctuation, with no private details, commands or shortcuts. Rephrase it.');
          return 'next';
        }
        return 'stop';
      }
      if (step.name === 'browser_action') {
        const action = String(step.params.action) as BrowserAction;
        const page = openedPage(thread.id);
        let problem = page ? '' : 'No page is open in this task. Open one with browse_page first.';
        if (page && action === 'screenshot') {
          if (!acceptsFrame(connection) || !page.revision() || !page.url().startsWith('https:'))
            problem = 'A screenshot requires an open secure page and a model that reads images.';
          else step.params = { action, site: siteOf(page.url()), view: page.revision() };
        } else if (page && controlActions.includes(action)) {
          // The card names the exact control, and the step only runs on that same control.
          const control = page.control(Number(step.params.element));
          if (!control) problem = 'There is no control ' + step.params.element + ' in the latest reading. Read the page again.';
          else if (actionProblem(action, control)) problem = actionProblem(action, control)!;
          else step.params = { ...step.params, label: controlLine(control), key: controlKey(control, page.url(), action, String(step.params.text ?? ''), step.params.submit === 'yes'), site: siteOf(page.url()) };
        } else if (page) step.params = { ...step.params, site: siteOf(page.url()) };
        if (problem) {
          step.status = 'blocked';
          appendToolResult(thread, step, problem);
          return 'next';
        }
        // Even navigation can be a request from the page.
        if (guard.review || !quietBrowserActions.includes(action)) return 'stop';
        await completeTool(thread, step, true, '', budget, undefined, runtime.save, runtime.data.folderTrust);
        return 'next';
      }
      if (step.name === 'write_file' || step.name === 'edit_file') {
        try {
          const scope = await taskWorkspace(thread);
          step.changes = [await previewWrite(scope, String(step.params.path), String(step.params.text ?? step.params.replace), step.name === 'edit_file' ? String(step.params.find) : undefined)];
        } catch (error) {
          step.status = 'failed';
          appendToolResult(thread, step, error instanceof Error && !('code' in error) ? error.message : 'Orbit could not preview the requested file.');
        }
        if (step.status !== 'pending') return 'refused';
        if (policy !== 'allow' || requiresReview(step.changes![0].path)) return 'stop';
        await completeTool(thread, step, true, '', budget, undefined, runtime.save, runtime.data.folderTrust);
        return 'next';
      }
      if (step.name === 'run_command') {
        const review = reviewCommand(String(step.params.command));
        try {
          if (!review.command) {
            const shell = reviewSandboxCommand(String(step.params.command), (await taskWorkspace(thread)).directory);
            if (shell.blocked) throw new Error(shell.blocked);
            step.shell = true;
            step.risks = shell.risks;
            step.network = hasFullAccess(thread) || step.params.network === 'yes' || usesNetwork(String(step.params.command));
            if (!step.network) step.openAdapter = await openAdapter();
            // Full access keeps the network on. Otherwise only a command that asks for it gets it, and its card says so.
            if (step.openAdapter) step.network = true;
            if (!guard.review && !step.network && grantScope(step.params.command, step.risks)) step.standing = true;
          } else await (await taskWorkspace(thread)).resolve(review.command.path);
        } catch (error) {
          step.status = 'blocked';
          appendToolResult(thread, step, error instanceof Error && !('code' in error) ? error.message : 'This command’s path is unavailable.');
        }
        // Only Full access and a command the owner allowed for this project run unseen. A saved permission never does.
        const command = String(step.params.command);
        const granted = () => !step.network && !forPhone(thread) && grantScope(command, step.risks) !== undefined && grants.use(thread.workspaceId, command);
        if (step.status === 'blocked') return 'refused';
        if (guard.review || !(policy === 'allow' ? runsUnseen(command, step.risks) : granted())) return 'stop';
        window?.webContents.send('orbit:command', { threadId: thread.id, delta: '', command: step.params.command });
        try { await completeTool(thread, step, true, '', budget, undefined, runtime.save, runtime.data.folderTrust); }
        finally { window?.webContents.send('orbit:command', { threadId: thread.id, delta: '', command: '' }); }
        if (step.status === 'interrupted') return 'stop';
        // A long command can use up the time one run has.
        if (signal.aborted && !controller.signal.aborted && !budget.elapsed()) pauseAtLimit(thread, assistant, 'I paused because this run took too long. Send a message to continue.');
        return 'next';
      }
      if (policy !== 'allow') return 'stop';
      await completeTool(thread, step, true, '', budget, undefined, runtime.save, runtime.data.folderTrust, ready);
      return 'next';
    };
    /** Reads that need nobody's answer, from the start of these calls up to the first one that is something else. They run side by side. */
    const readAhead = async (calls: readonly ToolCall[]) => {
      const reads = new Map<string, () => Promise<string>>();
      if (pageGuard(thread).review || taskHookTrust(thread)) return reads;
      const found: { id: string; name: ToolName; params: ToolStep['params'] }[] = [];
      for (const call of calls) {
        if (!plainReads.has(call.name) || stepPermission(thread.options, call.name as ToolStep['name'], Boolean(runtime.data.approveReads), hasFullAccess(thread)) !== 'allow') break;
        try { found.push({ id: call.id, name: call.name as ToolName, params: parseTool('', [call], allowed)!.params }); } catch { break; }
      }
      if (found.length < 2) return reads;
      const scope = await taskWorkspace(thread);
      for (const { id, name, params } of found) {
        const read = performRead(scope, name, params);
        // Its turn to report comes later. Until then a failure is not an unhandled one.
        read.catch(() => undefined);
        reads.set(id, () => read);
      }
      return reads;
    };
    /**
     * Runs the calls of one reply that have no result yet, in the order the model gave them. Each goes through the same
     * permission check and review as a single call. False ends the run here: a step waits for the owner, or the task stopped.
     */
    const runCalls = async (assistant: Message) => {
      const calls = openCalls(thread.messages)?.calls ?? [];
      let reads = new Map<string, () => Promise<string>>(), refused = 0;
      try {
        for (const [index, raw] of calls.entries()) {
          // A run that paused has answered the rest already.
          if (!openCalls(thread.messages)?.calls.some(call => call.id === raw.id)) return true;
          budget.throwIfAborted();
          if (raw.name === 'finish') { answerCall(thread, raw.id, notRun.finish); continue; }
          if (!reads.has(raw.id)) reads = await readAhead(calls.slice(index));
          let call: ReturnType<typeof parseTool>;
          try { call = parseTool('', [raw], allowed.filter(pageGuard(thread).offers)); } catch (error) {
            refused++;
            answerCall(thread, raw.id, error instanceof Error ? error.message : 'Orbit could not read this call.');
            continue;
          }
          const outcome = await takeCall(call!, assistant, reads.get(raw.id));
          if (outcome === 'stop') return false;
          if (outcome === 'refused') refused++;
          if (index < calls.length - 1) publishThread(thread);
        }
        // As with a single call, a reply in which nothing could start ends the run.
        return !calls.length || refused < calls.length;
      } finally {
        if (!thread.steps?.some(step => step.status === 'pending')) settleCalls(thread);
      }
    };
    const endTurn = async (assistant: Message) => {
      const pending = thread.steps?.find(step => step.status === 'pending');
      if (pending && limit !== undefined) pending.budgetLeftMs = Math.max(0, limit - Date.now());
      if (!branch?.comparison) counted = countWork(thread, worked + Date.now() - started, counted);
      if (thread.goal && !branch?.comparison) thread.goal = { ...thread.goal, ms: goalBefore + Date.now() - started };
      if (goalReached(thread)) delete thread.goal;
      emit({ threadId: thread.id, messageId: assistant.id, done: true });
      await runtime.save();
    };
    // The owner answered one step of a reply that asked for more. Finish that reply before asking the model again.
    let open = branch || resume ? undefined : openCalls(thread.messages);
    const decided = thread.steps?.at(-1);
    // A step that was decided never runs again, even if its result got lost.
    if (decided?.callId && decided.status !== 'pending' && open?.calls.some(call => call.id === decided.callId)) {
      answerCall(thread, decided.callId, decided.output ?? 'This step ended without a result. Check what it did before trying it again.');
      open = openCalls(thread.messages);
    }
    let going = true;
    if (open && decided?.status === 'rejected') settleCalls(thread, notRun.rejected);
    else if (open) {
      latestReply = open.message;
      try { going = await runCalls(open.message); } catch (error) {
        if (!budget.elapsed() && !signal.aborted) throw error;
      } finally { await endTurn(open.message); }
    }
    for (; going && turn < stepLimit && !budget.elapsed() && !signal.aborted; turn++) {
      const comparison = branch?.comparison;
      if (!branch && thread.mode !== 'chat' && contextLimit(connection)) {
        const estimate = estimateContext(await runtime.prompt(thread), contextTurns(thread.messages, activeSummary(thread.messages, thread.summary)));
        if (budget.elapsed() || signal.aborted) break;
        const task = currentTurn(thread.messages);
        if ((!task || failedSummaries.get(thread) !== task) && shouldCompact(Math.max(estimate, thread.usedTokens ?? 0), contextLimit(connection))) {
          // A failed summary never stops the task; older tool output is still shortened as before.
          // Don't ask again at each step or approval of the same task: the service may have counted the first request.
          try { await compactThread(thread, connection, key, signal); } catch { if (signal.aborted) break; if (task) failedSummaries.set(thread, task); }
        }
      }
      if (budget.elapsed() || signal.aborted) break;
      const next = branch || retryNode ? undefined : nextFollowUp(thread);
      if (next !== undefined && !isScreenQuestion(next)) {
        const additions = await taskWorkspace(thread).then(scope => mentionedText(scope, next)).catch(() => []);
        // It may have been taken back while its files were read.
        if (!signal.aborted && nextFollowUp(thread) === next) {
          takeQueued(thread, next);
          appendTurn(thread, { id: randomUUID(), role: 'user', text: [next, ...additions].join('\n\n'), status: 'done' });
          thread.updated = Date.now();
          thread.finished = false;
          // New words from the owner start the count of steps again, as a message sent by hand does.
          turn = 0; continuations = 0; runReplies.length = 0; pendingNudge = undefined;
          publishThread(thread);
          emit({ threadId: thread.id, messageId: '', delivered: true });
        }
      }
      const answer: Message = { id: comparison?.candidateId ?? randomUUID(), role: 'assistant',
        text: '', status: 'streaming', model: connection.model, provider: connection.name, continuation: pendingNudge && continuations ? continuations : undefined };
      const assistant = retryNode ?? (comparison
        ? addComparison(thread, comparison.originalId, answer)
        : appendTurn(thread, answer, turn === 0 && branch ? branch.parentId : thread.messages.at(-1)?.id ?? null));
      latestReply = assistant;
      const partial = retryNode?.text ?? '';
      const resumed = Boolean(resume && retryNode);
      if (retryNode) {
        assistant.status = 'streaming';
        delete assistant.error;
        delete assistant.budgetReached;
        delete assistant.budgetSource;
        delete assistant.retryInSeconds;
        if (resumed) {
          assistant.resumed = true;
          if (mayBeBilled(connection, undefined)) assistant.usage ??= { costUnknown: true };
        }
        pendingNudge = partial ? continuationPrompt(partial) : stalledNudge;
        retryNode = undefined;
      }
      if (stalls) assistant.restarts = stalls;
      if (canSave()) thread.resume = bookmark(thread, connection, assistant, stalls, resume?.launches ?? 0, limit, retryAt);
      const publishWatch = () => emit({ threadId: thread.id, messageId: assistant.id,
        watch: { restarts: stalls, resumed, retryAt, resend: mayResend() } });
      const thinkingStart = performance.now();
      // A stall aborts only this attempt. The user's own stop still cancels the whole reply.
      const attempt = new AbortController();
      const abortAttempt = () => attempt.abort(signal.reason);
      signal.addEventListener('abort', abortAttempt, { once: true });
      const watch = new StallWatch(undefined, continuity.stallSeconds * 1000);
      let stallTimer: ReturnType<typeof setInterval> | undefined;
      let keepJournal = false;
      try {
        publishWatch();
        await runtime.save();
        budget.throwIfAborted();
        if (retryAt) {
          retryWaits.add(controller);
          try {
            if (enabled()) await pauseFor(Math.min(retryDelayMs(stalls), Math.max(0, retryAt - Date.now())), signal);
          } finally { retryWaits.delete(controller); }
          retryAt = undefined;
          if (thread.resume) delete thread.resume.retryAt;
          if (!mayResend()) { assistant.status = 'cancelled'; break; }
          publishWatch();
        }
        const checkDispatch = () => {
          // A click on Resume or Continue is its own yes. Only what Orbit repeats by itself needs the switch.
          if (pendingNudge && !asked && !enabled() || ((resumed && resume?.launches) || stalls) && !mayResend()) controller.abort();
          budget.throwIfAborted();
        };
        checkDispatch();
        const instruction = comparison ? undefined : instructionFor(thread.mode);
        const guard = pageGuard(thread);
        const externalNote = externalTools.length && !comparison ? externalToolNote(externalTools) : undefined;
        const system = [await runtime.prompt(thread), thread.options?.output && 'Use a ' + thread.options.output + ' writing style.', instruction, externalNote, subAgents.length && !comparison ? subAgentNote(subAgents, subAgentReads(thread, connection).length > 0) : undefined, skills.length && !comparison ? skillNote(skills) : undefined,
          browsing && !comparison ? browseNote + (acceptsFrame(connection) ? ' Use browser_action screenshot only for needed visual details. The owner must preview and share it.' : '') : undefined,
          guard.review && 'After a page read, every tool needs a separate review. Answer directly in text when done.']
          .filter(Boolean).join('\n\n');
        const stopAt = comparison ? thread.messages.findIndex(message => message.id === comparison.originalId) : -1;
        const { turns, left } = recentTurns(contextTurns(thread.messages.slice(0, stopAt), activeSummary(thread.messages, thread.summary)), contextLimit(connection), system);
        if (left) assistant.leftOut = left; else delete assistant.leftOut;
        if (branch?.hint && branch.previous !== undefined) {
          turns.push({ id: '', role: 'assistant', text: branch.previous }, { id: '', role: 'user', text: branch.hint });
        }
        if (partial) turns.push({ id: '', role: 'assistant', text: partial });
        if (pendingNudge) {
          turns.push({ id: '', role: 'user', text: pendingNudge });
          pendingNudge = undefined;
        }
        const append = joinContinuation(partial, delta => {
          if (!assistant.text && assistant.thinking) assistant.thinkingMs = performance.now() - thinkingStart;
          assistant.text += delta;
          writer.changed();
          emit({ threadId: thread.id, messageId: assistant.id, delta });
        });
        checkDispatch();
        watch.touch();
        // A silent reply always ends; only the automatic retry depends on the continuity switch.
        stallTimer = setInterval(() => { if (watch.check()) attempt.abort(); }, 1000);
        let photoSources: Message['photoSources'];
        const forRequest = () => {
          if (thread.mode !== 'chat' || comparison || partial) return uploadsForReply(turns, connection);
          // Run this again on fallback: the original model's sharing decision cannot follow it.
          const reply = photoReply(turns, connection, thread.id);
          photoSources = reply.sources;
          return reply.turns;
        };
        const text = (delta: string) => {
          if (budget.elapsed() || attempt.signal.aborted) return;
          watch.touch();
          append(delta);
        };
        const thought = (thinking: string) => {
          if (budget.elapsed() || attempt.signal.aborted) return;
          watch.touch();
          assistant.thinking = (assistant.thinking ?? '') + thinking;
          assistant.thinkingMs = performance.now() - thinkingStart;
          emit({ threadId: thread.id, messageId: assistant.id, thinking });
        };
        const usage = (value: NonNullable<Message['usage']>) => {
          assistant.usage = assistant.usage?.costUnknown ? withoutPrice(value) : value;
        };
        const uncounted = () => { assistant.usage = { costUnknown: true }; };
        const change = (waiting: boolean) => emit({ threadId: thread.id, messageId: assistant.id, waiting });
        const request = () => {
          // Known by the time the reply ends, so its cost isn't left looking like nothing.
          void checkCloud(connection.kind, connection.model);
          return runtime.stream(connection, key, forRequest(), attempt.signal, text, system,
            connection.toolProtocol === 'text' ? undefined : toolDefinitions(thread.mode, milestone, extraTools).filter(tool => guard.offers(tool.function.name)), thought,
            uploads, { usage, uncounted, change });
        };
        const result = dispatch ? await dispatch({ assistant, system, signal: attempt.signal, stream: runtime.stream,
          text, thinking: thought, waiting: change, usage, uncounted, retry: enabled, pause: on => watch.pause(on) })
          : await request().catch(async error => {
          checkDispatch();
          const fallback = thread.options?.fallback;
          if (!(error instanceof HttpStatusError) || error.status !== 429 || fallbackUsed || !fallback ||
            fallback === connection.model || assistant.text || assistant.thinking) throw error;
          fallbackUsed = true;
          connection = selectedModel({ ...thread, mode: 'act' }, { ...connection, model: fallback });
          assistant.model = fallback;
          if (canSave()) {
            thread.resume = bookmark(thread, connection, assistant, stalls, resume?.launches ?? 0, limit);
            await runtime.save();
          }
          checkDispatch();
          attempt.signal.throwIfAborted();
          watch.touch();
          return request();
        });
        clearInterval(stallTimer);
        budget.throwIfAborted();
        attempt.signal.throwIfAborted();
        append('', true);
        delete thread.resume;
        if (!assistant.text && !result.calls.length) throw new Error('The model returned an empty reply.');
        assistant.status = 'done';
        if (!resumed && !stalls && !partial) assistant.replyMs = performance.now() - thinkingStart;
        // Never retried on its own: the owner decides whether a longer answer is worth another request.
        if ('cutOff' in result && result.cutOff) assistant.outputLimit = true;
        const references = mentionedPhotos(photoSources, assistant.text);
        if (references) assistant.photoSources = references;
        if (result.tokens != null && result.tokens >= 0) {
          assistant.usedTokens = result.tokens;
          if (!comparison) thread.usedTokens = result.tokens;
        }
        // Only runs that asked for a status line should interpret one. Chat can quote these lines verbatim.
        if (!instruction) break;
        const latest = assistant.text;
        assistant.text = stripStatus(latest);
        runReplies.push({ text: assistant.text, status: 'done' });
        const several = result.calls.length > 1;
        const call = several ? undefined : parseTool(assistant.text, result.calls, allowed.filter(guard.offers));
        if (!several && !call) {
          const decision = continuationFor({ goal: lastGoal(thread.messages), replies: runReplies, latest, used: continuations,
            allowed: turn < stepLimit - 1 && !signal.aborted && enabled() });
          if (decision.action === 'stop') {
            const trust = taskHookTrust(thread);
            if (!guard.review && trust && turn < stepLimit - 1 && enabled() && continuations < continuationLimit) {
              const hookScope = await taskWorkspace(thread);
              const next = await runHooks(hookScope, () => taskHookTrust(thread), 'Stop', { text: assistant.text }, signal, () => hookSandbox(hookScope));
              if (next) { continuations++; pendingNudge = next; continue; }
            }
            if ((turn >= stepLimit - 1 || continuations >= continuationLimit) && enabled() && parseStatus(latest) === 'continue') {
              pauseAtLimit(thread, assistant, 'I paused after several steps. Send a message to continue.');
            }
            break;
          }
          continuations += 1;
          pendingNudge = decision.nudge;
          continue;
        }
        // Everything the reply asked for goes in the history, and every saved call gets exactly one result.
        if (several) {
          const { calls, unreadable } = separateCalls(result.calls);
          assistant.toolCalls = calls;
          for (const { id } of calls) if (unreadable.has(id)) answerCall(thread, id, notRun.unreadable);
          if (!await runCalls(assistant)) break;
          continue;
        }
        if (call!.callId) assistant.toolCalls = result.calls;
        if (await takeCall(call!, assistant) !== 'next') break;
      } catch (error) {
        const stalled = watch.stalled && !controller.signal.aborted;
        if (budget.elapsed()) {
          markBudgetReached(assistant, thread, dispatch ? undefined : connection);
        } else if (controller.signal.reason === closingReply && thread.resume && enabled()) {
          keepJournal = true;
        } else if (!dispatch && mayResend() && !comparison && stalled && stalls < stallRetries && turn < stepLimit - 1 && !signal.aborted) {
          // With the switch off a silent reply ends with an error and is never restarted.
          stalls++;
          retryAt = Date.now() + retryDelayMs(stalls);
          assistant.restarts = stalls;
          assistant.retryInSeconds = Math.ceil((retryAt - Date.now()) / 1000);
          if (thread.mode === 'chat' && !comparison) {
            retryNode = assistant;
            if (canSave()) {
              thread.resume = bookmark(thread, connection, assistant, stalls, resume?.launches ?? 0, limit, retryAt);
              keepJournal = true;
            }
          } else {
            assistant.status = 'error';
            assistant.error = restartNote(continuity.stallSeconds);
            pendingNudge = stalledNudge;
          }
          publishWatch();
          continue;
        } else {
          assistant.status = controller.signal.aborted ? 'cancelled' : 'error';
          if (controller.signal.aborted) { if (!comparison && !dispatch) markStopped(assistant, thread, connection); }
          else {
            assistant.error = stalled ? 'The model stopped responding. Try again.'
              : error instanceof SaveError ? error.message
              : error instanceof Error ? friendlyError(error, connection.name).message : 'Orbit could not finish the reply. Try again.';
            if (stalled && mayResend() && thread.resume && !resume?.launches && stalls === stallRetries) {
              thread.resume.stalled = true;
              assistant.error = 'The model stopped responding. Orbit will retry once when you reopen it.';
              keepJournal = true;
            }
          }
        }
        break;
      } finally {
        if (!keepJournal) delete thread.resume;
        clearInterval(stallTimer);
        signal.removeEventListener('abort', abortAttempt);
        await endTurn(assistant);
      }
    }
    // Every way to use the last step ends here, so a task never stops without saying so.
    if (turn >= stepLimit && latestReply && thread.messages.at(-1)?.role === 'tool' && !thread.finished && !signal.aborted && !budget.elapsed()) {
      pauseAtLimit(thread, latestReply);
      await runtime.save();
    }
    if (controller.signal.aborted && controller.signal.reason !== closingReply && !budget.elapsed() && !branch) {
      noteStopped(thread);
      await runtime.save();
    }
    const last = thread.messages.at(-1);
    if (budget.elapsed() && !branch?.comparison && !last?.budgetReached && !thread.finished &&
        (last?.role !== 'assistant' || last.status === 'streaming' || pendingNudge) &&
        !thread.steps?.some(step => step.status === 'pending' || step.status === 'running')) {
      pauseForBudget(thread, connection);
      await runtime.save();
    }
  } finally {
    // A finished or stopped task is done with its tool servers. One that waits for an answer may go on with them.
    if (thread.finished || controller.signal.aborted) mcp?.endTask(thread.id);
    const notice = thread.id === quickActive || branch?.comparison ? undefined : threadNotice(thread, worked + Date.now() - started);
    if (notice) notices.show(notice);
    remindOnce(thread);
    writer.dispose();
    budget.dispose();
    streams.delete(thread.id);
    phoneWords.delete(thread.id);
  }
  return thread;
}

function pauseForBudget(thread: Thread, connection?: Connection) {
  settleCalls(thread);
  const last = thread.messages.at(-1);
  const message = last?.role === 'assistant' && (last.status === 'streaming' || last.id === thread.resume?.messageId)
    ? last : appendTurn(thread, { id: randomUUID(), role: 'assistant', text: '', status: 'error' });
  markBudgetReached(message, thread, connection);
  delete thread.resume;
}

/** Recover at most two streams at once. No task tools, background commands or comparison branches. */
async function recoverChats() {
  await recoverEach(state.threads.filter(thread => thread.resume), {
    closing: () => closingUploads,
    // Ollama passes some models on to its servers. Ask before deciding that a resend is free.
    ask: thread => checkCloud(state.connections.find(item => item.id === thread.connectionId)?.kind ?? 'custom', thread.messages.at(-1)?.model ?? ''),
    async resume(thread) {
      if (!thread.resume || !state.threads.includes(thread) || streams.has(thread.id) || sending.has(thread.id)) return;
      const request = openedHistory?.sessionOnly || openedHistory?.problem ? undefined : recovery(state, thread, Date.now());
      if (!request) {
        discardBookmark(thread);
        publishThread(thread);
        await persist().catch(() => undefined);
        return;
      }
      let published = 0;
      try {
        await respond(thread, request.connection, undefined, event => {
          // Initial, retry and final states are immediate. Coalesce token updates across IPC.
          if (event.watch || event.done || Date.now() - published >= 120) {
            published = Date.now();
            publishThread(thread);
          }
        }, undefined, { resume: request.entry });
      } catch {
        const message = thread.messages.at(-1);
        if (!closingUploads && message?.id === request.entry.messageId) {
          message.status = 'error';
          message.error = 'Orbit could not resume this reply. Check your connection and try again.';
          delete thread.resume;
          await persist().catch(() => undefined);
        }
      } finally { publishThread(thread); }
    },
  });
}

/** The one approval gate. The desktop window and a paired phone both answer through it; the first answer wins. */
async function decideTool(thread: Thread, step: ToolStep, approved: boolean, feedback: string, confirmRisk: boolean, selection?: unknown, pageReceipt?: unknown,
  decision: ToolStep['decision'] = approved ? 'once' : 'no') {
  if (streams.has(thread.id)) throw new Error('Wait for the current response.');
  if (approved && step.risks?.length && !confirmRisk) throw new Error('Confirm the risky command before it runs.');
  if (selection !== undefined) Object.assign(step, partialReview(thread, step, approved, selection));
  if (step.status === 'pending') {
    step.decision = decision;
    if (approved && thread.workspaceId && thread.workspace && !phoneDriven.has(thread.id) && !pageGuard(thread).review) {
      if (decision === 'project') grants.add(randomUUID(), thread.workspaceId, thread.workspace, String(step.params.command));
      if ((step.name === 'edit_file' || step.name === 'write_file') && accessOf(thread.options, false) === 'ask') {
        state.editCounts = countEdit(state.editCounts, thread.workspaceId);
        tellAllowed();
      }
    }
  }
  const now = Date.now(), worked = thread.workedMs ?? 0;
  const limit = step.name === 'restore' ? undefined : approvalDeadline(thread.options?.budgetMinutes, step.budgetLeftMs, now);
  const budget = runBudget(limit, () => commands.get(thread.id)?.abort());
  const connection = state.connections.find(item => item.id === thread.connectionId);
  try {
    await completeTool(thread, step, approved, feedback, budget, pageReceipt);
  } finally { budget.dispose(); }
  if (thread.goal) thread.goal = { ...thread.goal, ms: thread.goal.ms + Date.now() - now };
  if (budget.elapsed()) {
    pauseForBudget(thread, connection && selectedModel(thread, connection));
    await persist();
    return thread;
  }
  if (connection && step.name !== 'restore' && step.commandState !== 'stopped' && !thread.finished) {
    return respond(thread, connection, undefined, emitStream, undefined, { remainingDeadline: limit, worked: worked + Date.now() - now });
  }
  if (step.name !== 'restore') {
    settleCalls(thread);
    if (step.commandState === 'stopped') noteStopped(thread);
    await persist();
  }
  return thread;
}

/**
 * Starts Act from the plan the person reviewed. A revision names that plan; when it is given, a newer plan is refused.
 * Only this window can send a choice. A phone starts the plan as written, with the access the task already has.
 */
async function startAct(thread: Thread, revision?: string, choice: PlanChoice = {}) {
  if (replyBusy(thread)) throw new Error('Finish the pending Plan review first.');
  const plan = actPlan(thread);
  const connectionForPlan = () => state.connections.find(item => item.id === (thread.connectionId ?? state.activeConnection));
  const connection = connectionForPlan();
  if (!plan || !connection) throw new Error('A numbered plan, workspace and model are required.');
  if (revision !== undefined && revision !== plan.reply.id) throw new Error('The plan changed. Review it before starting Act.');
  await needTrust(thread);
  await taskWorkspace(thread);
  if (!state.threads.includes(thread) || replyBusy(thread) || !stillCurrentPlan(thread, plan) || connectionForPlan() !== connection) {
    throw new Error('The plan changed. Review it before starting Act.');
  }
  if (choice.access === 'ask') fullAccess.delete(thread.id);
  appendTurn(thread, { id: randomUUID(), role: 'user', status: 'done', text: applyPlan(thread, plan.text, choice) });
  tellAllowed();
  tellTask(thread);
  return respond(thread, connection);
}

/** Runs work the phone asked for, keeping the desktop window in step with it. */
async function fromPhone<T>(thread: Thread, action: PhoneAction, work: () => Promise<T>) {
  phoneDriven.set(thread.id, action);
  window?.webContents.send('orbit:phoneAction', thread.id, action);
  window?.webContents.send('orbit:thread', thread);
  try { return await work(); }
  finally {
    phoneDriven.delete(thread.id);
    window?.webContents.send('orbit:thread', thread);
    window?.webContents.send('orbit:phoneAction', thread.id);
  }
}

const phoneQueue = new PhoneQueue({ threads: () => state.threads, busy: thread => replyBusy(thread) || commands.has(thread.id),
  held: thread => { publishThread(thread); void persist().catch(() => undefined); },
  send: (thread, text) => fromPhone(thread, 'message', () => sendMessage(thread, text, { fromQueue: true })) });

const phoneLogEvents: Record<string, DiagnosticEvent> = {
  listening: 'phone-listening', paired: 'phone-paired', connected: 'phone-connected', refused: 'phone-refused',
  revoked: 'phone-revoked', approved: 'phone-approved', rejected: 'phone-rejected',
};

let bridgeError: string | undefined;
async function startBridge() {
  const directory = app.getPath('userData');
  let config, identity;
  try {
    config = await loadBridgeConfig(directory);
    identity = await loadIdentity(() => storage.key('phone-identity'), value => storage.storeKey('phone-identity', value), config.devices.length > 0);
  } catch (error) {
    bridgeError = error instanceof KeyStoreError || (error instanceof Error && error.message.startsWith('Orbit could not')) ? error.message
      : process.platform === 'linux' ? 'Orbit could not save the phone key, so phone access is unavailable.'
      : 'Windows could not protect the phone key, so phone access is unavailable.';
    return;
  }
  phoneHost = new PhoneHost({
    name: () => hostname().slice(0, 60) || 'Orbit PC',
    version: () => app.getVersion(),
    threads: () => state.threads,
    busy: thread => streams.has(thread.id) || sending.has(thread.id) || commands.has(thread.id),
    allows: path => bridge?.allows(path) ?? false,
    async create(folder) {
      const scope = await Workspace.open(folder.path);
      if (!bridge?.allows(scope.directory)) throw new Error('This folder is not shared with your phone.');
      // Shared before Orbit asked about folders.
      if (!trustOf(state.folderTrust, scope)) { rememberTrust(scope, 'trusted'); tellAllowed(); }
      const thread: Thread = { id: randomUUID(), title: 'New task', mode: 'plan', created: Date.now(), updated: Date.now(), messages: [],
        workspace: scope.directory, workspaceId: scope.id };
      try { thread.instructions = await projectNotes(app.getPath('userData'), readsOnly(thread) ? undefined : scope) || undefined; } catch { /* Optional notes are absent. */ }
      applyTree(thread, fromLinear([]));
      state.threads.unshift(thread);
      await persist();
      return thread;
    },
    send: (thread, text) => fromPhone(thread, 'message', () => sendMessage(thread, text)),
    async queue(thread, text) {
      await saveQueueChange(thread, 'phone', text, persist);
      phoneQueue.watch();
      publishThread(thread);
    },
    act: (thread, revision) => fromPhone(thread, 'plan', () => startAct(thread, revision)),
    decide: (thread, step, approved, note, confirmRisk) => fromPhone(thread, approved ? 'approved' : 'rejected', () => decideTool(thread, step, approved, note, confirmRisk)),
    stop: thread => stopTask(thread.id),
    publish: (task, event) => bridge?.publish(task, event),
    inUse: () => pcInUse(powerMonitor),
    chats: chatSync,
    models: new PcModels({ stayAwake: () => {
      const id = powerSaveBlocker.start('prevent-app-suspension');
      return () => { powerSaveBlocker.stop(id); };
    } }),
    settings: settingsAgent,
    pulls: () => github,
    fleet: {
      tasks: () => requireFleet().snapshot().tasks,
      start: input => startPhoneFleet(input, Boolean(state.browsePages), task => requireFleet().createTask(task)),
      startShared: (input, grant) => requireFleet().createSharedTask(input, grant),
      control: (id, action) => requireFleet().control(id, action),
      steer: (id, text) => requireFleet().steer(id, text),
      answer: (id, text, revision) => requireFleet().answer(id, text, revision),
      decide: (id, approval, approve) => requireFleet().answerAgent(id, approval, approve),
      lead: {
        status: () => requireFleet().lead.status(),
        approve: revision => requireFleet().lead.approve(revision, 'phone'),
        decline: (revision, note) => requireFleet().lead.decline(revision, 'phone', note),
        assign: (revision, task, model) => requireFleet().lead.assign(revision, task, model, 'phone'),
        raiseCap: (task, raise) => requireFleet().lead.raiseCap(task, raise, 'phone'),
        resume: () => requireFleet().lead.resume('phone'),
        stop: () => requireFleet().lead.stop('phone'),
        steer: (note, task) => requireFleet().lead.steer(note, task, 'phone'),
        retry: note => requireFleet().lead.retry(note, 'phone'),
        update: () => requireFleet().lead.update('phone'),
        closing: () => requireFleet().lead.closing(),
        startShared: (input, grant, cleared, picture) => {
          if (trustOf(state.folderTrust, { id: grant.workspaceId, directory: grant.path }) === 'read-only') throw new Error('This folder is read-only in Orbit. Change that on the PC first.');
          return requireFleet().lead.startShared(input, grant, cleared, picture);
        },
        get looks() { return requireFleet().lead.looks; },
        review: () => requireFleet().lead.review(),
        apply: (review, allowed) => requireFleet().lead.apply(review, async () => allowed(), 'phone'),
        sendBack: (task, note, output) => requireFleet().lead.sendBack(task, note, output, 'phone'),
        comment: (file, line, note) => requireFleet().lead.comment(file, line, note, 'phone'),
      },
    },
  });
  bridge = new DeskBridge({
    identity, config, host: phoneHost, save: value => saveBridgeConfig(directory, value),
    reviewFiles: fileReviewDialog(() => window, (owner, options) => dialog.showMessageBox(owner, options)),
    log: entry => { const name = phoneLogEvents[entry.event]; if (name) diagnostics?.record(name); },
    onChange: () => window?.webContents.send('orbit:phone'),
  });
  if (config.enabled) await bridge.start().catch(() => undefined);
}

let linuxBridge: Promise<void> | undefined;
/**
 * On Linux, opening the phone key can bring up the key store's own unlock window. The Orbit window never
 * waits for it, and someone who has not used a phone sees it only after opening the Phone page.
 */
async function startLinuxBridge(asked: boolean) {
  if (!asked) {
    const config = await loadBridgeConfig(app.getPath('userData')).catch(() => undefined);
    if (config && !config.enabled && !config.devices.length) return;
  }
  linuxBridge ??= startBridge().catch(() => undefined).then(() => window?.webContents.send('orbit:phone'));
}

function phoneStatus(): PhoneStatus {
  if (fixtureMode) return { available: true, enabled: true, listening: true, hosts: ['localhost'], port: 18813,
    offer: { qr: 'demo', fingerprint: '42F0 78C5 A123 91DF', expires: Date.now() + 300000 }, qr: qrPath('Demo only') };
  if (!bridge) { const error = bridgeError ?? 'Phone access is starting.'; return { available: false, error, ...setupKey(error) }; }
  const status: BridgeStatus = bridge.status();
  return { available: true, ...status, ...(status.error ? setupKey(status.error) : {}), knocked: lastKnock(), ...(status.offer ? { qr: qrPath(status.offer.qr) } : {}) };
}

function requireBridge() {
  if (!bridge) throw new Error(bridgeError ?? 'Phone access is unavailable.');
  return bridge;
}

function requireMcp(): McpRegistry {
  if (!mcp) throw new Error('MCP servers are still loading. Try again in a moment.');
  return mcp;
}

function requireFleet(): FleetService {
  if (!fleet) throw new Error('Fleet is still starting. Try again in a moment.');
  return fleet;
}

function requireGithub(): GithubWorks {
  if (!github) throw new Error('Orbit is still starting. Try again in a moment.');
  return github;
}

function channel(channelName: string, handle: (...args: unknown[]) => unknown, use: 'main' | 'quick' | 'either' | 'drive' | 'companion' = 'main') {
  ipcMain.handle('orbit:' + channelName, async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<Reply<unknown>> => {
    const trusted = trustedSender(event, origin + '/', contents =>
      (use !== 'quick' && use !== 'companion' && window?.webContents === contents)
      || ((use === 'quick' || use === 'either') && quickWindow.controlled(contents))
      || ((use === 'drive' || use === 'companion') && companion.controlled(contents)));
    if (!trusted) return { ok: false, error: 'Orbit rejected this request.' };
    try { return { ok: true, value: await handle(...args) }; }
    catch (error) {
      const keyedFailure = historyImportFailure(channelName, error) ?? chatExportFailure(channelName, error)
        ?? libraryImportFailure(channelName, error) ?? libraryFileImportFailure(channelName, error)
        ?? setupFailure(channelName, error);
      if (keyedFailure) return keyedFailure;
      if (error instanceof Error && !('code' in error)) return { ok: false, error: error.message };
      return { ok: false, error: reachErrorMessage(error) ?? fileErrorMessage(error) ?? 'Orbit could not complete this operation. Try again.' };
    }
  });
}

/** Anything a restart would cut off. */
const workRunning = () => Boolean(streams.size || commands.size || sending.size || quickActive || retryWaits.size || uploadJobs.size || projectJobs.size
  || dictationSession !== undefined || fleet?.lead.busy || github?.busy
  || fleet?.snapshot().tasks.some(task => task.status === 'running' || task.status === 'queued' || task.approval?.kind === 'agent'));

function handleIpc(leadDrafts: LeadDrafts, manualHistory: ManualFleetHistory, leadProof?: LeadNativeProof) {
  if (fleetLeadNativeProof && leadProof) {
    channel('leadNativeProofCheck', (plan, model, policy) => {
      if (!window?.isFocused()) throw new Error('lead native proof unavailable');
      const owner = requireFleet();
      return leadProof.check(owner.goalReview, () => {
        const { concurrency, totals } = owner.snapshot();
        return Math.max(0, concurrency - totals.running - totals.queued);
      }, () => probeLocalModels('lmstudio'), plan, model, policy);
    });
    channel('leadNativeProofStart', async id => {
      if (!window?.isFocused()) throw new Error('lead native proof unavailable');
      const checked = await leadProof.take(id);
      if (!window?.isFocused()) throw new Error('lead native proof unavailable');
      return leadProof.start(checked);
    });
    channel('leadNativeProofStatus', () => {
      if (!window?.isFocused()) throw new Error('lead native proof unavailable');
      return leadProof.status();
    });
    channel('leadNativeProofApproveCandidate', id => leadProof.approveCandidate(id, () => Boolean(window?.isFocused())));
    channel('leadNativeProofCheckConflict', () => leadProof.checkConflict(() => Boolean(window?.isFocused())));
    channel('leadNativeProofApproveResolution', id => leadProof.approveResolution(id, () => Boolean(window?.isFocused())));
    if (app.commandLine.getSwitchValue('stage') === 'fleet-lead-candidate') {
      type ReviewOwner = Readonly<{ active: () => boolean }>;
      let reviewDocument: Readonly<{ sameDocument: () => boolean; captureOwner: () => ReviewOwner }> | undefined;
      let checkingReview = false;
      let pendingReview: Readonly<{ id: string; owner: ReviewOwner }> | undefined;
      const unavailable = () => new Error('lead native proof unavailable');
      const currentReviewDocument = () => {
        if (reviewDocument) return reviewDocument;
        const owner = window;
        if (!owner || owner.isDestroyed()) throw unavailable();
        const contents = owner.webContents;
        if (contents.isDestroyed() || contents.isLoadingMainFrame()) throw unavailable();
        const frame = contents.mainFrame, url = frame.url;
        if (!url.startsWith(origin + '/')) throw unavailable();
        // The shared IPC gate already checked this exact main sender synchronously. Never rebind after navigation.
        let current = true, focusEpoch = Symbol();
        const invalidate = () => { current = false; };
        owner.on('blur', () => { focusEpoch = Symbol(); });
        contents.on('did-start-navigation', event => { if (event.isMainFrame) invalidate(); });
        contents.once('render-process-gone', invalidate);
        contents.once('destroyed', invalidate);
        owner.once('closed', invalidate);
        const sameDocument = () => current && window === owner && !owner.isDestroyed() && !contents.isDestroyed() &&
          !contents.isLoadingMainFrame() && contents.mainFrame === frame && frame.url === url;
        return reviewDocument = Object.freeze({ sameDocument, captureOwner: () => {
          const reviewedEpoch = focusEpoch;
          return Object.freeze({ active: () => sameDocument() && focusEpoch === reviewedEpoch && owner.isFocused() });
        } });
      };
      channel('leadNativeProofCheckFinalReview', async (...args) => {
        if (args.length || checkingReview || pendingReview) throw unavailable();
        const document = currentReviewDocument();
        const owner = document.captureOwner();
        checkingReview = true;
        try {
          const checked = await leadProof.checkFinalReview(owner);
          pendingReview = { id: checked.id, owner };
          if (!document.sameDocument()) throw unavailable();
          return checked;
        } finally { checkingReview = false; }
      });
      channel('leadNativeProofConfirmFinalReview', (...args) => {
        const pending = pendingReview;
        if (args.length !== 1 || !pending || args[0] !== pending.id || !reviewDocument?.sameDocument()) throw unavailable();
        pendingReview = undefined;
        // The same document submits the stale owner object so the host consumes and rejects after a blur.
        return leadProof.confirmFinalReview(pending.id, pending.owner);
      });
    }
  }
  channel('driveDemo', driveDemo);
  channel('driveEnable', value => {
    if (value !== false && (value !== true || fixtureMode || process.platform !== 'win32' || !window?.isFocused()))
      throw new Error('Drive needs the active Windows Settings page.');
    if (value === true) drive.enable(true);
    else disableDrive();
  });
  channel('driveSetup', check => {
    if (typeof check !== 'boolean' || (check && (!window?.isFocused() || drive.busy || talk.busy))) {
      throw new Error('Finish the current session before checking Drive.');
    }
    const connection = state.connections.find(item => item.id === state.activeConnection);
    return driveSetup(connection, check, !fixtureMode && process.platform === 'win32');
  });
  channel('driveStop', () => { talk.discard(); drive.stop(); }, 'drive');
  channel('driveLauncher', async value => {
    if (fixtureMode || process.platform !== 'win32' || !window?.isFocused() || changingDriveLauncher)
      throw new Error('Open Drive Settings on Windows to change the tray or shortcut.');
    if (!value || typeof value !== 'object' || Object.keys(value).length !== 2
        || !Object.hasOwn(value, 'tray') || !Object.hasOwn(value, 'shortcut')
        || typeof (value as { tray?: unknown }).tray !== 'boolean' || typeof (value as { shortcut?: unknown }).shortcut !== 'boolean')
      throw new Error('Choose on or off for the Drive tray and shortcut.');
    const before = launcherOptions(state.driveLauncher);
    try {
      const result = await applyDriveLauncher(launcherOptions(value));
      await persist();
      return result;
    } catch (error) {
      await applyDriveLauncher(before);
      throw error;
    }
  });
  channel('driveSteps', step => {
    if (step !== undefined && typeof step !== 'string') throw new Error('Choose a step.');
    const record = step === undefined ? drive.lastRecord('settings') : driveRecords.get(step);
    return record?.shots.map(shot => shot ?? null) ?? [];
  });
  channel('driveActions', () => { const record = drive.lastRecord('settings'); return { actions: record?.actions ?? [], instructed: record?.instructed === true }; });
  channel('driveTiming', () => drive.lastTiming());
  channel('drivePresented', id => companion.acknowledge(id), 'companion');
  channel('driveCompanionReady', () => companion.ready(), 'companion');
  channel('driveControl', (action, id) => drive.control(action, id), 'companion');
  channel('driveCompanionHover', (over, pill) => companion.hover(over === true, pill === true), 'companion');
  channel('driveTasks', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    if (value && process.platform !== 'win32') throw new Error('Drive needs Windows.');
    if (!value) drive.stopTask();
    state.driveTasks = value;
    await persist();
  });
  channel('driveApps', async value => {
    const next = driveApps(value);
    if (JSON.stringify(next) !== JSON.stringify(driveApps(state.driveApps))) drive.stop();
    state.driveApps = next;
    await persist();
    return state.driveApps;
  });
  // The apps allowed for two hours. A program file takes that one off the list, and stops Drive in case it is there now.
  channel('driveAllowed', async remove => {
    if (remove !== undefined && typeof remove !== 'string') throw new Error('Choose an allowed app.');
    if (remove !== undefined) {
      drive.stop();
      state.driveGrants = withoutGrant(state.driveGrants, remove);
      await persist();
    }
    return liveGrants(state.driveGrants);
  });
  channel('driveSpeechLanguages', () => {
    if (fixtureMode || process.platform !== 'win32' || !drive.available || !window?.isFocused() || talk.busy)
      throw new Error('Open Drive Settings to check speech languages.');
    return speechLanguages();
  });
  channel('driveAppNotes', async value => {
    if (!window?.isFocused()) throw new Error('Open Drive Settings to edit app notes.');
    const notes = editAppNotes(value), before = state.driveAppNotes;
    drive.stop();
    state.driveAppNotes = notes;
    try { await persist(); } catch (error) { if (state.driveAppNotes === notes) state.driveAppNotes = before; throw error; }
    return notes;
  });
  channel('driveDrafts', async value => {
    if (!window?.isFocused()) throw new Error('Open Drive Settings to change saved dry runs.');
    const drafts = driveDrafts(value), before = state.driveDrafts;
    state.driveDrafts = drafts;
    try { await persist(); } catch (error) { if (state.driveDrafts === drafts) state.driveDrafts = before; throw error; }
    return drafts;
  });
  channel('driveVoice', async (action, options) => {
    if (action === 'discard') { talk.discard(); return ''; }
    const connection = state.connections.find(item => item.id === state.activeConnection);
    if (fixtureMode || !drive.available || !window?.isFocused() || dictationSession !== undefined) {
      talk.discard();
      throw new Error('Turn on Drive with a compatible model and stop voice typing first.');
    }
    if (action === 'hold') { await talk.hold(drive.available, connection, options); return ''; }
    if (action === 'release') return talk.release();
    if (action === 'use') return talk.use();
    if (action === 'send') return talk.send(connection, (id, binding) => storage.key(id, binding));
    talk.discard();
    throw new Error('Unsupported voice request.');
  });
  channel('driveRun', async request => {
    const owner = window;
    const connection = state.connections.find(item => item.id === state.activeConnection);
    if (!owner?.isFocused() || fixtureMode || talk.busy || dictationSession !== undefined)
      throw new Error('Open Drive Settings and stop voice typing before starting Drive.');
    const result = await drive.run(request, connection && { ...connection }, (id, binding) => storage.key(id, binding),
      () => owner.minimize());
    if (result.startsWith('Dry-run') && !owner.isDestroyed() && owner.isMinimized()) owner.restore();
    return result;
  });
  channel('dictationProbe', () => fixtureMode
    ? { type: 'probe', count: 0, culture: 'en-US' } : dictation.probe());
  channel('dictationStart', id => {
    const target = window;
    if (fixtureMode || !target?.isFocused() || typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
      throw new Error('Voice typing is unavailable.');
    }
    if (dictationSession !== undefined || talk.busy) throw new Error('Voice typing is already active.');
    dictationSession = id;
    dictation.start(event => {
      if (event.type === 'done') dictationSession = undefined;
      if (!target.isDestroyed()) target.webContents.send('orbit:dictation', { ...event, session: id });
    });
  });
  channel('dictationStop', (id, cancel) => {
    if (id !== dictationSession || typeof cancel !== 'boolean') return;
    dictation.stop(cancel);
  });
  channel('openMicrophoneSettings', () => {
    if (!fixtureMode && window?.isFocused()) return openMicrophoneSettings();
  });
  channel('initial', async () => {
    // A window that opens or reloads during such work has to hear of it again.
    for (const [id, action] of phoneDriven) window?.webContents.send('orbit:phoneAction', id, action);
    const message = historyNotice(openedHistory?.problem, openedHistory?.sessionOnly);
    return { ...state, version: app.getVersion(), quickAskNotice: quickNotice, chatDrafts: drafts.chatDrafts, updatable: await updatable,
      whatsNew: { show: whatsNewPending, available: !openedHistory?.sessionOnly }, historyNotice: message
      ? { message, canShowFile: Boolean(openedHistory?.keptCopy) } : undefined };
  });
  channel('chatDraft', (slot, text) => drafts.setChat(slot, text));
  channel('quickDraft', text => drafts.setQuick(text), 'quick');
  channel('dismissWhatsNew', async () => {
    if (!whatsNewPending) return;
    await applyWhatsNewDecision(true);
  });
  channel('showHistoryFile', () => {
    if (!fixtureMode && openedHistory?.keptCopy) shell.showItemInFolder(openedHistory.keptCopy);
  });
  channel('quickPreferences', async value => {
    const options = quickOptions(value);
    if (!options) throw new Error('Choose one of the available shortcuts.');
    const result = await applyQuick(options);
    await persist();
    return result;
  });
  channel('quickInfo', () => ({
    theme: state.theme, accent: state.accent, readingFont: state.readingFont, reduceMotion: state.reduceMotion,
    draft: drafts.quickDraft,
    model: state.connections.find(item => item.id === state.activeConnection)?.model,
  }), 'quick');
  channel('quickResize', height => {
    if (typeof height === 'number' && Number.isFinite(height)) quickWindow.resize(height);
  }, 'quick');
  channel('quickHide', () => quickWindow.hide(), 'quick');
  channel('quickStop', () => { if (quickActive) streams.get(quickActive)?.abort(); }, 'quick');
  channel('quickDropSnip', () => dropSnip(), 'quick');
  channel('quickSend', async input => {
    if (quickActive) throw new Error('A response is already in progress.');
    const snipId = input && typeof input === 'object' ? (input as { snip?: unknown }).snip : undefined;
    const text = expectText(input && typeof input === 'object' ? (input as { text?: unknown }).text : input, 64_000).trim();
    if (snipId !== undefined && (!quickSnip || snipId !== quickSnip.id)) throw new Error('That snip is no longer available. Take it again.');
    const connection = state.connections.find(item => item.id === state.activeConnection);
    if (!connection?.model) throw new Error('Choose a model in Settings first.');
    const attachments = snipId !== undefined && quickSnip ? [quickSnip] : [];
    // Once sent, the snip belongs to the chat like any other photo.
    if (attachments.length) quickSnip = undefined;
    const thread = quickThread(randomUUID(), randomUUID(), text, connection, state.activePersona, Date.now(), attachments);
    state.threads.unshift(thread);
    quickActive = thread.id;
    quickLast = thread.id;
    try {
      return await respond(thread, connection, undefined, event => quickWindow.emit('stream', event));
    } finally {
      quickActive = undefined;
      window?.webContents.send('orbit:quickChat', thread, false);
    }
  }, 'quick');
  channel('quickOpen', id => {
    if (!window || id !== quickLast || quickActive) throw new Error('This chat is no longer available.');
    const thread = findThread(id);
    quickWindow.hide();
    if (window.isMinimized()) window.restore();
    if (!offscreen) { window.show(); window.focus(); }
    window.webContents.send('orbit:quickChat', thread, true);
  }, 'quick');
  channel('updateReady', () => Boolean(updates.current?.ready));
  channel('restartToUpdate', async hasDrafts => {
    const owner = window;
    const update = updates.current;
    if (!owner?.isFocused() || !update?.ready || typeof hasDrafts !== 'boolean') throw new Error('No update is ready.');
    if (hasDrafts || (storage.draftsReadOnly && (drafts.chatDrafts.length || drafts.quickDraft))) {
      const result = await dialog.showMessageBox(owner, {
        type: 'question', title: nativeText('Restart Orbit'), message: nativeText('Unsaved text and attachments will be lost.'),
        buttons: [nativeText('Cancel'), nativeText('Restart to update')], defaultId: 0, cancelId: 0,
      });
      if (result.response !== 1) return;
    }
    await drafts.flush();
    await persist();
    await update.restart(() => !owner.isFocused() || workRunning());
  });
  // The window sends only the resolved language enum, never any text.
  channel('interfaceLanguage', (value, choice) => {
    setNativeLanguage(value);
    if (choice === 'system' || choice === 'en' || choice === 'zh-CN') languageChoice = choice;
  }, 'either');
  channel('theme', async value => {
    if (typeof value !== 'string' || !Object.hasOwn(themeNames, value)) throw new Error('Unknown theme.');
    state.theme = value as Theme;
    nativeTheme.themeSource = state.theme === 'midnight' ? 'dark' : state.theme;
    refreshTitle?.();
    await persist();
  });
  channel('accent', async value => {
    if (typeof value !== 'string' || !Object.hasOwn(accentNames, value)) throw new Error('Unknown accent.');
    state.accent = value as Accent;
    await persist();
  });
  channel('readingFont', async value => {
    if (typeof value !== 'string' || !Object.hasOwn(readingFontNames, value)) throw new Error('Unknown reading font.');
    state.readingFont = value as ReadingFont;
    await persist();
  });
  channel('fonts', async value => {
    state.fonts = fontsFor(value);
    await persist();
    return state.fonts;
  });
  channel('sidebarWidth', async width => {
    if (typeof width !== 'number' || !Number.isInteger(width) || width < 220 || width > 420) throw new Error('Choose a sidebar width between 220 and 420 pixels.');
    state.sidebarWidth = width;
    await persist();
  });
  channel('sidebarCollapsed', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    state.sidebarCollapsed = value;
    await persist();
  });
  channel('setModel', async (id, choice, threadId) => {
    const connection = state.connections.find(item => item.id === id);
    if (!connection) throw new Error('Choose a saved model.');
    const model = expectText(choice, 256).trim();
    if (!model) throw new Error('Choose a model.');
    const thread = threadId === undefined ? undefined : findThread(threadId);
    photoReviews.invalidate();
    relayReviews.invalidate();
    if (thread?.mode === 'chat') {
      canChangeChat(thread);
      thread.connectionId = connection.id;
      thread.model = model;
    } else {
      state.activeConnection = connection.id;
      state.relay = afterRelayEdit(state.relay, connection.id, model);
      connection.model = model;
    }
    await persist();
  });
  channel('create', async (mode, input) => {
    if (mode !== 'chat' && mode !== 'plan') throw new Error('Choose Chat or Plan.');
    if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) throw new Error('Invalid chat options.');
    const options = input as { temporary?: unknown; projectId?: unknown } | undefined;
    if (options?.temporary !== undefined && typeof options.temporary !== 'boolean') throw new Error('Choose on or off.');
    const temporary = mode === 'chat' && options?.temporary === true;
    const projectId = mode === 'chat' && !temporary && options?.projectId !== undefined ? findProject(options.projectId).id : undefined;
    if (temporary) {
      await temporaryClosing;
      const previous = state.threads.find(item => item.temporary);
      if (previous) await discardTemporary(previous);
    }
    const thread: Thread = {
      id: randomUUID(), title: mode === 'chat' ? 'New chat' : 'New task', mode, created: Date.now(), updated: Date.now(),
      messages: [], ...(temporary ? { temporary } : {}), ...(projectId ? { projectId } : {}),
    };
    if (mode === 'chat') thread.persona = state.activePersona;
    applyTree(thread, fromLinear([]));
    state.threads.unshift(thread);
    await persist();
    return thread;
  });
  channel('closeTemporary', async id => {
    const thread = state.threads.find(item => item.id === id);
    if (thread) await discardTemporary(thread);
  });
  channel('setMode', async (id, mode) => {
    const thread = findThread(id);
    if (mode !== 'plan' && mode !== 'act') throw new Error('Choose Plan or Act.');
    if (thread.mode === 'chat') throw new Error('Start a new task to plan or act.');
    if (replyBusy(thread) || thread.steps?.some(step => step.status === 'pending' || step.status === 'running'))
      throw new Error('Finish this step before changing the mode.');
    if (mode === 'act' && !thread.workspace) throw new Error('Open a folder to use Act.');
    if (thread.mode === mode) return thread;
    if (mode === 'act') {
      await needTrust(thread);
      if (replyBusy(thread) || !state.threads.includes(thread)) throw new Error('Finish this step before changing the mode.');
    }
    thread.mode = mode;
    // Tools on a server run only in Act.
    if (mode !== 'act') mcp?.endTask(thread.id);
    // Only Start accepts a plan.
    delete thread.plan;
    delete thread.goal;
    await persist();
    taskChanged(thread);
    return thread;
  });
  // Only the main window reaches this. Nothing a phone or a model can ask for leads here.
  channel('setAccess', async (id, level) => {
    const thread = findThread(id);
    if (!accessLevels.some(item => item === level)) throw new Error('Choose what the task may do.');
    if (thread.mode === 'chat' || !thread.workspace || !thread.workspaceId) throw new Error('Open a folder first.');
    if (level !== 'ask') await needTrust(thread);
    if (level === 'full') { fullAccess.add(thread.id); return thread; }
    fullAccess.delete(thread.id);
    thread.options = withAccess(thread.options, level as 'ask' | 'edit');
    state.editFolders = rememberEdit(state.editFolders, thread.workspaceId, thread.workspace, level === 'edit');
    if (level === 'edit') state.editCounts = answerOffer(state.editCounts, thread.workspaceId);
    await persist();
    tellAllowed();
    return thread;
  });
  channel('allowed', () => allowedNow());
  channel('trustFolder', async id => { await askTrust(await taskWorkspace(findThread(id)), 'again'); });
  channel('allowInProject', async (threadId, id, feedback) => {
    const thread = findThread(threadId);
    const step = thread.steps?.find(item => item.id === expectText(id, 128));
    if (step?.status !== 'pending' || step.name !== 'run_command' || !step.standing || thread.mode !== 'act' || !thread.workspaceId
      || !grantScope(step.params.command, step.risks)) throw new Error('Orbit can’t allow this for the project. Choose another answer.');
    return decideTool(thread, step, true, feedback === undefined ? '' : expectText(feedback, 2000, true), false, undefined, undefined, 'project');
  });
  channel('removeGrant', id => grants.remove(expectText(id, 128)));
  channel('dismissEditOffer', async id => {
    const { workspaceId } = findThread(id);
    if (!workspaceId) return;
    state.editCounts = answerOffer(state.editCounts, workspaceId);
    await persist();
    tellAllowed();
  });
  channel('updateChat', async (id, action, value) => {
    const thread = findThread(id);
    if (thread.temporary) throw new Error('This temporary chat will not be saved.');
    if (action !== 'pin' && replyBusy(thread)) throw new Error('Stop the current reply before moving or archiving this chat.');
    if (action === 'pin' || action === 'archive') {
      if (typeof value !== 'boolean') throw new Error('Choose on or off.');
      if (action === 'pin') thread.pinned = value;
      else thread.archived = value;
      if (value) mcp?.endTask(thread.id);
    } else if (action === 'project') {
      thread.projectId = value === null ? undefined : findProject(value).id;
    } else throw new Error('Choose a chat action.');
    await persist();
    return thread;
  });
  channel('setPersonal', async input => {
    if (!input || typeof input !== 'object') throw new Error('Enter your personal settings.');
    const fields = input as { name?: unknown; about?: unknown; reply?: unknown };
    relayReviews.invalidate();
    state.personal = {
      name: expectText(fields.name, 80, true).trim(),
      about: expectText(fields.about, 1500, true).trim(),
      reply: expectText(fields.reply, 1500, true).trim(),
    };
    await persist();
    return state.personal;
  });
  channel('setUseMemory', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    relayReviews.invalidate();
    state.useMemory = value;
    await persist();
  });
  channel('removeMemory', async id => {
    relayReviews.invalidate();
    state.memory = state.memory?.filter(item => item.id !== id);
    await persist();
  });
  channel('saveProject', async input => {
    if (!input || typeof input !== 'object') throw new Error('Enter project details.');
    const fields = input as { id?: unknown; name?: unknown; color?: unknown; instructions?: unknown };
    const project = fields.id === undefined ? undefined : findProject(fields.id);
    const name = expectText(fields.name, 100).trim();
    if (!name) throw new Error('Enter a project name.');
    if (!projectColors.includes(fields.color as ProjectColor)) throw new Error('Choose a project color.');
    const value: Project = {
      id: project?.id ?? randomUUID(), name, color: fields.color as ProjectColor,
      instructions: expectText(fields.instructions, 12_000, true).trim(), files: project?.files ?? [],
      created: project?.created ?? Date.now(), updated: Date.now(),
    };
    if (project) { projectUploadGuard(project); Object.assign(project, value); }
    else (state.projects ??= []).unshift(value);
    await persist();
    return value;
  });
  channel('deleteProject', async id => {
    const project = findProject(id);
    projectUploadGuard(project);
    for (const thread of state.threads) if (thread.projectId === id) delete thread.projectId;
    state.projects = state.projects?.filter(item => item !== project);
    await persist();
    drafts.discard(draftSlot(undefined, project.id));
    await uploads.removeChat(project.files);
    return state;
  });
  channel('addProjectFile', async (id, name, bytes, image) => {
    const project = findProject(id);
    projectUploadGuard(project);
    if (typeof image !== 'boolean') throw new Error('Choose an image or file.');
    if (project.files.length >= 20) throw new Error('You can add up to 20 files to a project.');
    projectJobs.add(project.id);
    try {
      const file = await addTrackedUpload(uploads.add(name, bytes, image, false, false));
      const chars = project.files.reduce((total, item) => total + (item.chars ?? 0), file.chars ?? 0);
      if (chars > 300_000) {
        await uploads.remove(file.id);
        throw new Error('These project files are too long. Remove some, or split them up.');
      }
      project.files.push(file);
      project.updated = Date.now();
      await persist();
      return project;
    } finally { projectJobs.delete(project.id); }
  });
  channel('removeProjectFile', async (id, value) => {
    const project = findProject(id);
    projectUploadGuard(project);
    const file = project.files.find(item => item.id === value);
    if (!file) return project;
    project.files = project.files.filter(item => item !== file);
    project.updated = Date.now();
    await persist();
    await uploads.remove(file.id);
    return project;
  });
  channel('model', async id => {
    if (!state.connections.some(item => item.id === id)) throw new Error('Choose a saved model.');
    photoReviews.invalidate();
    relayReviews.invalidate();
    state.activeConnection = id as string;
    await persist();
  });
  channel('zoom', async value => {
    if (!zoomLevels.includes(value as Zoom)) throw new Error('Choose a supported zoom level.');
    state.zoom = value as Zoom;
    window?.webContents.setZoomFactor(state.zoom);
    await persist();
  });
  channel('setRelay', input => {
    if (input !== null && !window?.isFocused()) throw new Error('Open Settings in the active window to change this order.');
    return relayReviews.save(input, state, persist);
  });
  channel('relayStatus', () => ({ log: state.relayLog ?? [], usedToday: relaySpend.today }));
  channel('relayDecision', (token, approved) => relayReviews.decide(token, approved === true && window?.isFocused()));
  channel('saveConnection', (value, secret) => relayReviews.edit(async () => {
    const connection = validateConnection(value);
    const key = expectText(secret, 4096, true).trim();
    if (connection.kind === 'codex' && key) throw new Error('Use ChatGPT sign-in instead of a key.');
    if (!connection.model) throw new Error('Select or enter a model to save.');
    const previous = matchingConnection(connection);
    if (requiresProviderKey(connection.kind) && !key && !previous?.keyMask) throw new Error('Enter your ' + presets[connection.kind].label + ' API key.');
    connection.id = previous?.id ?? randomUUID();
    photoReviews.invalidate();
    if (key && !fixtureMode) {
      await storage.storeKey(connection.id, key, providerBinding(connection));
      photoReviews.invalidate();
      connection.keyMask = maskKey(key);
    } else if (!key && connection.kind !== 'codex') {
      connection.keyMask = previous?.keyMask;
    }
    state.relay = afterRelayEdit(state.relay, connection.id);
    state.connections = [...state.connections.filter(item => item.id !== connection.id), connection];
    state.activeConnection = connection.id;
    state.firstRun = false;
    await persist();
    return connection;
  }));
  channel('models', async (value, secret) => {
    if (fixtureMode) return ['gemma-orbit', 'local-coder'];
    const connection = validateConnection(value);
    const entered = secret === undefined ? '' : expectText(secret, 4096, true).trim();
    const saved = matchingConnection(connection);
    if (connection.kind === 'codex') return listModels(connection);
    if (connection.kind === 'openrouter' && entered) await checkOpenRouterKey(connection, entered);
    return listModels(connection, entered || (saved?.keyMask ? await storage.key(saved.id, providerBinding(saved)) : undefined));
  });
  channel('codexStatus', () => fixtureMode ? 'signed-out' : codexStatus());
  channel('codexLogin', () => fixtureMode ? 'signed-in' : codexLogin());
  const fixtureLocalModels: string[] = [];
  channel('ollamaStatus', () => fixtureMode ? { state: 'running', models: fixtureLocalModels } : ollamaStatus());
  channel('ollamaStart', () => fixtureMode ? { state: 'running', models: fixtureLocalModels } : startOllama());
  channel('ollamaPull', () => {
    if (fixtureMode) {
      fixtureLocalModels.splice(0, fixtureLocalModels.length, recommendedOllamaModel);
      return { state: 'running', models: fixtureLocalModels };
    }
    return pullOllama(progress => {
      if (window && !window.isDestroyed()) window.webContents.send('orbit:ollamaProgress', progress);
    });
  });
  channel('ollamaCancel', cancelOllamaPull);
  channel('ollamaDownload', () => {
    if (!fixtureMode && window?.isFocused()) return openWebPage(ollamaDownloadUrl(process.platform));
  });
  channel('openLink', askToOpen, 'either');
  channel('openPrivacy', () => {
    if (!fixtureMode && window?.isFocused()) return openPrivacyPage();
  });
  channel('messageMenu', request => new Promise<MessageMenuChoice | undefined>(resolve => {
    if (!window || fixtureMode) { resolve(undefined); return; }
    // The menu closes just before its item is chosen, so an empty close answers a moment later.
    Menu.buildFromTemplate(messageMenu(messageMenuRequest(request), resolve))
      .popup({ window, callback: () => setTimeout(() => resolve(undefined), 200) });
  }));
  channel('openKeyPage', kind => {
    const page = typeof kind === 'string' && Object.hasOwn(keyPages, kind) ? keyPages[kind as ProviderKind] : undefined;
    if (!page) throw new Error('This provider has no key page.');
    if (!fixtureMode && window?.isFocused()) return openWebPage(page);
  });
  channel('probeLocal', kind => {
    if (kind !== 'lmstudio' && kind !== 'ollama') throw new Error('Choose LM Studio or Ollama.');
    if (fixtureMode) return kind === 'lmstudio' ? ['gemma-orbit', 'local-coder'] : fixtureLocalModels;
    return probeLocalModels(kind);
  });
  // Asked when a chat with a local model opens or ends a reply. It goes only to the server that answers the chat.
  channel('localContext', async (id, value) => {
    const saved = state.connections.find(item => item.id === id);
    if (!saved || !isLocalProvider(saved.kind)) return undefined;
    const connection = { ...saved, model: expectText(value, 256) }, key = loadedKey(connection);
    const { loaded, remote } = fixtureMode ? {} as LeadFacts : await localFacts({ provider: saved.kind, model: connection.model }, fetch, new URL(providerUrl(saved.kind, saved.url)).origin).catch(() => ({}) as LeadFacts);
    if (!loaded || remote) loadedContexts.delete(key); else loadedContexts.set(key, loaded);
    return loadedContexts.get(key);
  });
  channel('cloudModel', model => {
    const name = expectText(model, 256);
    return fixtureMode ? isCloudModel('ollama', name) : checkCloud('ollama', name);
  });
  channel('testConnection', async (value, secret) => {
    const connection = validateConnection(value);
    if (fixtureMode) return 'Hello from your local model.';
    const entered = expectText(secret, 4096, true).trim();
    const saved = matchingConnection(connection);
    if (connection.kind === 'codex') return sendSetupTest(connection);
    const key = entered || (saved?.keyMask ? await storage.key(saved.id, providerBinding(saved)) : undefined);
    if (requiresProviderKey(connection.kind) && !key) throw new Error('Enter your ' + presets[connection.kind].label + ' API key.');
    return sendSetupTest(connection, key);
  });
  channel('dismissSetup', async () => {
    state.firstRun = false;
    await persist();
  });
  channel('stop', id => stopTask(expectText(id, 128)));
  // Uncommitted work in a task folder. Reading never runs repository code; Commit runs its hooks.
  channel('gitChanges', async id => fixtureMode ? { repository: false, files: [] } : gitChanges((await taskWorkspace(findThread(id))).directory));
  channel('gitDiff', async (id, path) => {
    if (typeof path !== 'string') throw new Error('Choose a file.');
    return gitDiff((await taskWorkspace(findThread(id))).directory, path);
  });
  channel('gitCommit', async (id, message, paths) => {
    const thread = findThread(id);
    if (streams.has(thread.id) || thread.steps?.some(step => step.status === 'running')) {
      throw new Error('Wait for the task to finish its current step, then commit.');
    }
    await needTrust(thread);
    return gitCommit((await taskWorkspace(thread)).directory, message, paths);
  });
  channel('review', async (id, focus) => {
    const thread = findThread(id);
    if (replyBusy(thread) || thread.steps?.some(step => step.status === 'pending' || step.status === 'running')) {
      throw new Error('Wait for the task to finish its current step, then review.');
    }
    const extra = focus === undefined ? '' : expectText(focus, 2000);
    const directory = (await taskWorkspace(thread)).directory;
    const uncommitted = await gitReviewDiff(directory);
    // With nothing uncommitted, review what the branch adds to its base instead.
    const branch = !uncommitted.text.trim() && !uncommitted.skipped.length ? await gitBranchReviewDiff(directory) : undefined;
    const diff = branch ?? uncommitted;
    if (!diff.text.trim()) {
      throw new Error(diff.skipped.length ? 'Only files Orbit keeps private have changes, so there is nothing to review.'
        : 'There are no uncommitted changes, and this branch has no commits of its own to review.');
    }
    const connection = selectedModel(thread, chatConnection(thread));
    const controller = new AbortController();
    streams.set(thread.id, controller);
    try {
      const key = connection.keyMask ? await storage.key(connection.id, providerBinding(connection)) : undefined;
      const reply = await streamChat(connection, key, [{ id: '', role: 'user', text: reviewPrompt(diff, extra) }],
        AbortSignal.any([controller.signal, AbortSignal.timeout(300_000)]), () => {}, branch ? branchReviewInstructions : reviewInstructions, undefined, undefined, uploads);
      return { text: reply.content, files: diff.files, skipped: diff.skipped, truncated: diff.truncated,
        ...(branch ? { branch: { name: branch.branch, base: branch.base, commits: branch.commits } } : {}) };
    } finally { streams.delete(thread.id); }
  });
  channel('resumeBudget', async id => {
    const thread = findThread(id);
    const last = thread.messages.at(-1);
    if (!last || !canResume(last) || streams.has(thread.id) || sending.has(thread.id) ||
        thread.steps?.some(step => step.status === 'pending' || step.status === 'running')) {
      throw new Error('This run is no longer paused.');
    }
    const saved = budgetConnection(state, thread);
    if (!saved) throw new Error('The original model changed. Send a new message to use the current one.');
    if (thread.mode !== 'chat') {
      await taskWorkspace(thread);
      if (thread.messages.at(-1) !== last || replyBusy(thread) || !budgetConnection(state, thread)) throw new Error('This task changed.');
      delete last.budgetReached;
      delete last.budgetSource;
      last.error = 'The previous run reached its time budget.';
      appendTurn(thread, { id: randomUUID(), role: 'user', status: 'done', text: 'Continue from the last completed step.' });
      return respond(thread, saved);
    }
    const fresh = bookmark(thread, saved, last, 0, 0, deadline(thread.options?.budgetMinutes, Date.now()));
    return respond(thread, saved, undefined, emitStream, undefined, { resume: fresh, asked: true });
  });
  channel('editMessage', async (id, messageId, value, withoutImages) => {
    const thread = findThread(id);
    canChangeChat(thread);
    const previous = chatMessage(thread, messageId, 'user');
    if (previous.photoBatch) throw new Error('Start a new photo review instead of editing this batch.');
    const text = expectText(value, 64_000, true).trim();
    const message = rewritten(previous, randomUUID(), text, withoutImages === true);
    if (!text && !message.attachments?.length) throw new Error('Write a message or add a file.');
    const connection = chatConnection(thread);
    const branch = addChild(treeOf(thread), previous.parentId, message);
    checkUploadBudget(activePath(branch));
    applyTree(thread, branch);
    if (previous.parentId === null) thread.title = (text.split(/\r?\n/)[0] || previous.attachments?.[0]?.name || 'New chat').slice(0, 54);
    thread.updated = Date.now();
    thread.connectionId = connection.id;
    return respond(thread, connection);
  });
  channel('retryMessage', async (id, messageId, style, model) => {
    const thread = findThread(id);
    canChangeChat(thread);
    const previous = chatMessage(thread, messageId, 'assistant');
    if (style !== undefined && style !== 'shorter' && style !== 'longer') throw new Error('Choose a retry option.');
    const selected = model === undefined ? undefined : expectText(model, 256).trim();
    const connection = chatConnection(thread, selected);
    thread.connectionId = connection.id;
    const hint = style === 'shorter' ? 'Rewrite your previous answer to be shorter.'
      : style === 'longer' ? 'Rewrite your previous answer to be longer and more detailed.' : undefined;
    thread.updated = Date.now();
    return respond(thread, connection, { parentId: previous.parentId, previous: previous.text, hint });
  });
  channel('compareMessage', async (id, messageId, model) => {
    const thread = findThread(id);
    canChangeChat(thread);
    const original = chatMessage(thread, messageId, 'assistant');
    const parentId = comparisonParent(treeOf(thread), original.id);
    const choice = expectText(model, 256).trim();
    if (!choice || choice === (original.model ?? chatConnection(thread).model)) throw new Error('Choose a different model.');
    const connection = chatConnection(thread, choice);
    const candidateId = randomUUID();
    thread.updated = Date.now();
    await respond(thread, connection, { parentId, comparison: { originalId: original.id, candidateId } });
    return { thread, candidateId: Object.hasOwn(treeOf(thread).nodes, candidateId) ? candidateId : undefined };
  });
  channel('keepComparedReply', async (id, originalId, chosenId) => {
    const thread = findThread(id);
    canChangeChat(thread);
    const original = chatMessage(thread, originalId, 'assistant');
    const choice = expectText(chosenId, 128);
    applyTree(thread, keepComparedReply(treeOf(thread), original.id, choice));
    thread.usedTokens = [...thread.messages].reverse().find(message => message.usedTokens !== undefined)?.usedTokens;
    await persist();
    return thread;
  });
  channel('switchMessage', async (id, messageId, offset) => {
    const thread = findThread(id);
    canChangeChat(thread);
    if (offset !== -1 && offset !== 1) throw new Error('Choose an adjacent reply.');
    const node = chatMessage(thread, messageId);
    applyTree(thread, switchSibling(treeOf(thread), node.id, offset));
    thread.usedTokens = [...thread.messages].reverse().find(message => message.usedTokens !== undefined)?.usedTokens;
    await persist();
    return thread;
  });
  channel('remember', async value => {
    const text = expectText(value, 300).trim();
    if (!text) throw new Error('Enter something for Orbit to remember.');
    const item = { id: randomUUID(), text, created: Date.now() };
    relayReviews.invalidate();
    state.memory = [item, ...(state.memory ?? [])];
    await persist();
    return item;
  });
  channel('workspace', async id => {
    const thread = findThread(id);
    if (thread.mode !== 'plan' || thread.workspace || thread.messages.length || fixtureMode || !window) throw new Error('Open a new task to choose a different workspace.');
    const selection = await dialog.showOpenDialog(window, { title: nativeText('Choose an Orbit workspace'), properties: ['openDirectory'] });
    if (selection.canceled || !selection.filePaths[0]) return thread;
    const scope = await Workspace.open(selection.filePaths[0]);
    if (!trustOf(state.folderTrust, scope) && !await askTrust(scope, 'first')) return thread;
    if (thread.workspace || thread.messages.length || !state.threads.includes(thread)) throw new Error('Open a new task to choose a different workspace.');
    thread.workspace = scope.directory;
    thread.workspaceId = scope.id;
    if (state.editFolders?.[scope.id] === scope.directory) thread.options = withAccess(thread.options, 'edit');
    try { thread.instructions = await projectNotes(app.getPath('userData'), readsOnly(thread) ? undefined : scope) || undefined; } catch { /* Optional notes are absent or inaccessible. */ }
    await persist();
    return thread;
  });
  channel('commands', async id => {
    const thread = id === undefined ? undefined : findThread(id);
    let scope: Workspace | undefined;
    if (thread && thread.mode !== 'chat') { try { scope = await guidingFolder(thread); } catch { /* Folder unavailable. */ } }
    return customCommands(app.getPath('userData'), scope, (await pluginContent(app.getPath('userData'))).skills);
  });
  // The folder the owner reviewed stays here; the window only names the digest it agreed to.
  let pendingPlugin: { folder: string; digest: string } | undefined;
  const pluginName = (value: unknown) => {
    if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(value)) throw new Error('Choose an installed plugin.');
    return value;
  };
  channel('plugins', () => fixtureMode ? pluginFixtures.list : listPlugins(app.getPath('userData')));
  channel('reviewPlugin', async () => {
    if (fixtureMode) return pluginFixtures.review;
    if (!window) return undefined;
    const selected = await dialog.showOpenDialog(window, { title: nativeText('Choose an Orbit plugin folder'), properties: ['openDirectory'] });
    if (selected.canceled || !selected.filePaths[0]) return undefined;
    const review = await reviewPlugin(app.getPath('userData'), selected.filePaths[0]);
    pendingPlugin = { folder: selected.filePaths[0], digest: review.digest };
    return review;
  });
  channel('installPlugin', async digest => {
    if (fixtureMode) return pluginFixtures.list;
    const pending = pendingPlugin;
    if (typeof digest !== 'string' || !pending || pending.digest !== digest) throw new Error('Review the plugin again before installing.');
    pendingPlugin = undefined;
    await installPlugin(app.getPath('userData'), pending.folder, digest);
    return listPlugins(app.getPath('userData'));
  });
  channel('pluginEnabled', async (name, value) => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    if (fixtureMode) return pluginFixtures.list;
    await setPluginEnabled(app.getPath('userData'), pluginName(name), value);
    return listPlugins(app.getPath('userData'));
  });
  channel('removePlugin', async name => {
    if (fixtureMode) return pluginFixtures.list;
    await removePlugin(app.getPath('userData'), pluginName(name));
    return listPlugins(app.getPath('userData'));
  });
  channel('skillProblem', () => personalSkillProblem(app.getPath('userData')));
  channel('files', async (id, deep) => {
    return (await taskWorkspace(findThread(id))).list('.', deep === true ? 2000 : 120, true);
  });
  channel('preview', async (id, file) => {
    return (await taskWorkspace(findThread(id))).lines(expectText(file, 4096));
  });
  channel('controls', async id => {
    const thread = findThread(id);
    if (fixtureMode && thread.workspaceId === 'fixture') return { rules: [{ id: 'guide', name: 'ORBIT.md', paths: [] }],
      hooks: [], digest: '', agents: ['Reviewer'] };
    const scope = thread.mode === 'chat' ? undefined : await guidingFolder(thread);
    const rules = scope ? await discoverRules(app.getPath('userData'), scope, noteFiles(thread)) : [];
    const { hooks, digest } = scope ? await hookFile(scope) : { hooks: [], digest: '' };
    return { rules: rules.map(({ id, name, paths }) => ({ id, name, paths })), digest,
      hooks: hooks.map(({ event, command, args, timeout }) => ({ event, command: JSON.stringify([command, ...args]), timeout })),
      agents: (await chatSubAgents(thread)).map(agent => agent.name) };
  });
  channel('preferences', async (id, value) => {
    const thread = findThread(id);
    if (replyBusy(thread) || thread.steps?.some(step => step.status === 'pending' || step.status === 'running'))
      throw new Error('Finish this step before changing task controls.');
    readBudget((value as { budgetMinutes?: unknown } | undefined)?.budgetMinutes);
    const options = optionsFor(value);
    if (options.trusted && options.trusted !== (await hookFile(await taskWorkspace(thread))).digest)
      throw new Error('The hooks changed. Review them again.');
    if (thread.mode === 'chat') { photoReviews.invalidate(); relayReviews.invalidate(); }
    thread.options = options;
    await persist();
    return thread;
  });
  channel('externalPolicy', async (key, permission) => {
    const name = expectText(key, 512);
    if (!permissions.some(item => item === permission)) throw new Error('Choose a tool permission.');
    const tools = mcp ? await mcp.discover().catch(() => []) : [];
    const policy = { ...state.externalPolicy };
    if (permission === 'ask') delete policy[name];
    else {
      if (!Object.hasOwn(policy, name) && Object.keys(policy).length >= 256) throw new Error('Reset another tool to Ask first before adding a rule.');
      policy[name] = permission as typeof permissions[number];
    }
    state.externalPolicy = policy;
    state.externalAllowed = rememberTool(state.externalAllowed, name, permission as typeof permissions[number], tools);
    await persist();
  });
  // Only the main window reaches this. Nothing a phone or a model can ask for leads here.
  channel('neverRun', async (action, value, typed) => {
    const previous = state.neverRun;
    const next = editNeverRun(previous ?? { patterns: [], off: [] }, action, value, typed);
    state.neverRun = next;
    setNeverRun(next);
    try { await persist(); } catch (error) {
      if (state.neverRun === next) { state.neverRun = previous; setNeverRun(previous); }
      throw error;
    }
    return next;
  });
  channel('branch', async (id, title) => {
    const source = findThread(id);
    const idle = () => state.threads.includes(source) && !replyBusy(source);
    const copy = await branchSession(source, randomUUID(), expectText(title, 100, true), Date.now(), idle);
    if (!idle()) throw new Error('The session changed. Reopen it before branching.');
    state.threads.unshift(copy);
    try { await persist(); }
    catch (error) { state.threads = state.threads.filter(item => item !== copy); throw error; }
    return copy;
  });
  channel('fork', async id => {
    const source = findThread(id);
    canChangeChat(source);
    const copy = forkChat(source, randomUUID(), Date.now());
    state.threads.unshift(copy);
    await persist();
    return copy;
  });
  channel('aside', async (id, input) => {
    const thread = findThread(id);
    if (replyBusy(thread) || thread.steps?.some(step => step.status === 'pending')) throw new Error('Finish the current step first.');
    const question = expectText(input, 8000);
    const connection = selectedModel(thread, chatConnection(thread));
    const controller = new AbortController();
    streams.set(thread.id, controller);
    try {
      const key = connection.keyMask ? await storage.key(connection.id, providerBinding(connection)) : undefined;
      const messages: Message[] = [...recentTurns(contextTurns(thread.messages, activeSummary(thread.messages, thread.summary)), contextLimit(connection)).turns,
        { id: '', role: 'user', text: question }];
      const reply = await streamChat(connection, key, uploadsForReply(messages, connection), AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]),
        () => {}, 'Answer this question about the conversation. Use plain text. Do not use tools.', undefined, undefined, uploads);
      return reply.content;
    } finally { streams.delete(thread.id); }
  });
  channel('makePicture', async (id, input) => {
    const thread = findThread(id);
    canChangeChat(thread);
    const { prompt, connection, job } = acceptPicture(input, state.connections);
    const replaces = (input as PictureRequest).replaces;
    const controller = new AbortController();
    streams.set(thread.id, controller);
    try {
      const key = await storage.key(connection.id, providerBinding(connection));
      if (!key) throw new Error('Add your API key for this provider first. Nothing was sent.');
      return await addPicture(thread, { prompt, connection, job, ...(replaces === undefined ? {} : { replaces: expectText(replaces, 128) }) }, {
        key, signal: controller.signal, save: persist,
        append: (message, parentId) => appendTurn(thread, message, parentId),
        store: bytes => addTrackedUpload(uploads.add('Picture.png', bytes, true, thread.temporary, false, 4096)),
      });
    } finally { streams.delete(thread.id); }
  });
  channel('commandRequest', async (id, input) => {
    const thread = findThread(id);
    const command = expectText(input, 800).trim();
    if (!commandsRunOn()) throw new Error(noCommandsHere);
    if (thread.mode !== 'act') throw new Error('Start Act before requesting a command.');
    await needTrust(thread);
    if (replyBusy(thread) || thread.steps?.some(step => step.status === 'pending' || step.status === 'running'))
      throw new Error('Finish the current step first.');
    const scope = await taskWorkspace(thread);
    const review = reviewSandboxCommand(command, scope.directory);
    if (review.blocked) throw new Error(review.blocked);
    if (permissionFor(thread.options, 'run_command') === 'deny') throw new Error('Commands are disabled for this task.');
    await runHooks(scope, () => taskHookTrust(thread), 'PreToolUse', { tool: 'run_command', input: { command } }, undefined, () => hookSandbox(scope));
    if (replyBusy(thread) || thread.steps?.some(step => step.status === 'pending' || step.status === 'running'))
      throw new Error('Finish the current step first.');
    (thread.steps ??= []).push({ id: randomUUID(), name: 'run_command', status: 'pending',
      params: { command }, shell: true, network: true, typed: true, risks: review.risks, turn: currentTurn(thread.messages) });
    await persist();
    return thread;
  });
  channel('fleetAnswer', (id, text, revision) => requireFleet().answer(expectText(id, 128), expectText(text, 4000), expectText(revision, 128)));
  channel('fleetSteer', (id, text) => requireFleet().steer(expectText(id, 128), expectText(text, 2000)));
  channel('continuity', async value => {
    const next = continuityOptions(value);
    if (!next) throw new Error('Choose on or off, and a stall limit from the list.');
    state.continuity = next;
    if (!next.autoContinue) stopContinuing();
    await persist();
  });
  channel('changeQueue', async (id, change, value) => {
    const thread = findThread(id);
    if (!queueChanges.includes(change as QueueChange)) throw new Error('Invalid input.');
    await saveQueueChange(thread, change as QueueChange, expectText(value, 64_000), persist, () => {
      if (streams.has(thread.id) || commands.has(thread.id)) stopTask(thread.id);
    });
    return queueOf(thread);
  });
  channel('returnQueued', async (id, value, draft) => {
    const thread = findThread(id);
    await returnFollowUp(thread, expectText(value, 64_000), expectText(draft, 64_000, true), drafts, persist, () => storage.draftsReadOnly);
    return queueOf(thread);
  });
  channel('vimKeys', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    state.vimKeys = value;
    await persist();
  });
  channel('spellcheck', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    state.spellcheck = value;
    session.defaultSession.setSpellCheckerEnabled(value);
    await persist();
  });
  channel('hideFollowUps', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    state.hideFollowUps = value;
    await persist();
  });
  channel('noticeSound', async value => {
    if (!noticeSounds.includes(value as NoticeSound)) throw new Error('Choose when notifications make a sound.');
    state.noticeSound = value as NoticeSound;
    await persist();
  });
  // Only a click or typing in the main window reaches these. No chat, page, file, worker or phone has a route here.
  const agentChannel = (name: string, act: (...args: unknown[]) => unknown, focused = true) => channel(name, async (...args) => {
    if (focused && !fixtureMode && !window?.isFocused()) throw new Error('Do this in Orbit on the PC.');
    await act(...args);
    return settingsAgent.status();
  });
  agentChannel('settingsAgentStatus', () => undefined, false);
  agentChannel('settingsAgentSet', input => settingsAgent.set(input as { on?: unknown; auto?: unknown }));
  agentChannel('settingsAgentAsk', (words, pasted) => settingsAgent.ask(words, pasted));
  agentChannel('settingsAgentStop', () => settingsAgent.stop(), false);
  agentChannel('settingsAgentEdit', (id, values) => settingsAgent.edit(id, values));
  agentChannel('settingsAgentDecide', (id, approved) => settingsAgent.decide(id, approved));
  agentChannel('settingsAgentUndo', id => settingsAgent.undo(id));
  channel('viewing', async place => { notices.viewing(expectText(place, 256, true)); });
  channel('showThinking', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    state.showThinking = value;
    await persist();
  });
  channel('reduceMotion', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    state.reduceMotion = value;
    await persist();
  });
  channel('checkUpdates', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    if (!await updatable) throw new Error('This copy of Orbit does not update itself.');
    await saveUpdateChoice(value);
  });
  channel('approveReads', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    state.approveReads = value;
    await persist();
  });
  channel('browsePages', async value => {
    if (typeof value !== 'boolean') throw new Error('Choose on or off.');
    state.browsePages = value;
    if (!value) { closeAllPages(); fleet?.revokePages(); }
    await persist();
  });
  channel('setGoal', async (id, text) => {
    const thread = findThread(id);
    if (!thread.goal) throw new Error('This task has no goal.');
    if (text === null) delete thread.goal;
    else thread.goal = { ...thread.goal, text: expectText(text, goalLength) };
    await persist();
    return thread.goal;
  });
  channel('startAct', (id, revision, choice) => startAct(findThread(id), revision === undefined ? undefined : expectText(revision, 128), planChoice(choice)));
  channel('restore', async (id, stepId) => {
    const thread = findThread(id);
    const steps = thread.steps ?? [];
    const current = sessionGuard(thread, () => state.threads.includes(thread) && !replyBusy(thread));
    if (thread.mode !== 'act' || !current()) throw new Error('Finish the pending review before restoring.');
    const start = steps.findIndex(step => step.id === stepId && step.checkpoint);
    if (start < 0) throw new Error('This checkpoint is not available.');
    const scope = await taskWorkspace(thread);
    const undone = steps.slice(start).filter(step => step.checkpoint).map(step => step.id);
    const committed = await committedSince(scope.directory, commitsBefore(steps, undone));
    if (committed.length) throw new Error(rewindCommitted(committed));
    const changes = await prepareRestore(scope, app.getPath('userData'), thread.id, undone);
    if (!changes.length) throw new Error('The workspace already matches that checkpoint.');
    const head = await gitHead(scope.directory);
    if (!current()) throw new Error('The task changed. Reopen the restore review.');
    steps.push({ id: randomUUID(), name: 'restore', params: {}, status: 'pending', changes, ...(head ? { head } : {}), turn: currentTurn(thread.messages) });
    await persist();
    return thread;
  });
  channel('undoWork', async (id, value) => {
    const thread = findThread(id), choice = undoChoice(value);
    const current = sessionGuard(thread, () => state.threads.includes(thread) && !replyBusy(thread));
    if (thread.mode !== 'act' || !current()) throw new Error('Wait until the task is done before undoing changes.');
    const turn = currentTurn(thread.messages), changes = undoneChanges(thread.steps ?? [], turn, choice);
    const scope = await taskWorkspace(thread), head = await gitHead(scope.directory);
    for (const change of changes) {
      try { await currentMatches(scope, change); }
      catch { throw new Error('A file was edited after Orbit changed it. Undo it there, or ask Orbit to change it back.'); }
    }
    if (!current()) throw new Error('The task changed. Open the review again.');
    const step: ToolStep = { id: randomUUID(), name: 'restore', params: {}, status: 'running', changes, decision: 'once', ...(head ? { head } : {}), turn };
    sending.add(thread.id);
    try {
      thread.steps!.push(step);
      await persist();
      await applyChanges(scope, app.getPath('userData'), thread.id, step.id, changes);
      Object.assign(step, { status: 'approved', checkpoint: true, output: 'Restored ' + changes.map(change => change.path).join(', ') + '.' });
    } catch (error) {
      Object.assign(step, { status: 'failed', output: error instanceof Error ? error.message : 'The changes could not be undone.' });
      throw error;
    } finally {
      sending.delete(thread.id);
      await persist();
    }
    return thread;
  });
  channel('branchFrom', async (id, messageId) => {
    const thread = findThread(id);
    if (replyBusy(thread)) throw new Error('Finish the current reply before changing this chat.');
    applyTree(thread, treeOf(thread));
    const branch = branchBefore(thread, chatMessage(thread, messageId, 'user').id, randomUUID(), Date.now());
    state.threads.unshift(branch.thread);
    await persist();
    return branch;
  });
  channel('rewind', async (id, messageId, value) => {
    const thread = findThread(id);
    if (!isRewindScope(value)) throw new Error('Choose chat, files, or both.');
    const blocked = () => rewindBlocked({ streaming: streams.has(thread.id) || sending.has(thread.id), steps: thread.steps });
    const reason = blocked();
    if (reason) throw new Error(reason);
    const message = chatMessage(thread, messageId, 'user');
    let changes: WorkspaceChange[] = [], head: string | undefined;
    if (value !== 'chat') {
      const current = sessionGuard(thread, () => state.threads.includes(thread) && !replyBusy(thread));
      const checkpoints = rewindCheckpoints(treeOf(thread), thread.steps ?? [], message.id);
      if (!checkpoints.length) throw new Error('No files were changed after this message.');
      if (thread.mode !== 'act') throw new Error('Files can be restored in Act only.');
      const scope = await taskWorkspace(thread);
      const committed = await committedSince(scope.directory, commitsBefore(thread.steps ?? [], checkpoints));
      if (committed.length) return { thread, refused: { why: 'committed', files: committed } };
      try { changes = await prepareRestore(scope, app.getPath('userData'), thread.id, [...checkpoints].reverse()); }
      catch (error) {
        const reason = rewindErrorMessage(error);
        if (reason === rewindEdited) return { thread, refused: { why: 'edited', files: [] } };
        throw new Error(reason);
      }
      head = await gitHead(scope.directory);
      if (!changes.length && value === 'files') throw new Error('The workspace already matches that point.');
      if (!current()) throw new Error('The task changed. Reopen the rewind review.');
    }
    let text: string | undefined;
    if (value !== 'files') {
      const result = rewindChat(treeOf(thread), message.id);
      applyTree(thread, result.tree);
      text = result.text;
      thread.usedTokens = [...thread.messages].reverse().find(turn => turn.usedTokens !== undefined)?.usedTokens;
    }
    if (changes.length) (thread.steps ??= []).push({ id: randomUUID(), name: 'restore', params: {}, status: 'pending', changes, ...(head ? { head } : {}), turn: currentTurn(thread.messages) });
    thread.updated = Date.now();
    await persist();
    return { thread, text };
  });
  channel('rename', async (id, value) => {
    const thread = findThread(id);
    thread.title = expectText(value, 100).trim();
    await persist();
    return thread;
  });
  channel('remove', id => removeChat(id));
  channel('removeOnClose', id => { leavingChat = id === undefined ? undefined : findThread(id).id; });
  channel('savePrompt', async input => {
    const prompt = validatePrompt(input);
    state.prompts = [prompt, ...state.prompts.filter(previous => previous.text !== prompt.text)].slice(0, 20);
    await persist();
    return state;
  });
  channel('importCode', async (type, value) => {
    const code = expectText(value, 124_000);
    if (type === 'prompts') {
      const incoming = decodePrompts(code);
      const seen = new Set(state.prompts.map(prompt => prompt.text));
      const merged = incoming.filter(prompt => {
        if (seen.has(prompt.text)) return false;
        seen.add(prompt.text);
        return true;
      });
      state.prompts = [...merged, ...state.prompts].slice(0, 20);
    } else if (type === 'persona') {
      const persona = decodePersona(code);
      state.personas = appendImportedPersona(state.personas, persona);
    } else throw new Error('Unknown share code type.');
    await persist();
    return state;
  });
  channel('copyShareCode', (type, name) => {
    if (type === 'prompts') {
      if (!state.prompts.length) throw new Error('Add a prompt before sharing a pack.');
      clipboard.writeText(encodePrompts(state.prompts));
    } else if (type === 'persona') {
      const persona = state.personas.find(item => item.name === name);
      if (!persona) throw new Error('Choose a saved assistant.');
      clipboard.writeText(encodePersona(persona));
    } else throw new Error('Unknown share code type.');
  });
  channel('persona', async name => {
    if (name !== undefined && !state.personas.some(item => item.name === name)) throw new Error('Choose a saved assistant.');
    relayReviews.invalidate();
    state.activePersona = name as string | undefined;
    await persist();
    return state;
  });
  channel('chooseHistory', request => {
    const owner = window;
    if (!owner || fixtureMode || storage.sessionOnly) throw new HistoryImportProblem('historyImport.windowUnavailable');
    return historyReview.choose(expectText(request, 64), state, async (ids, signal) => {
      const selected = await dialog.showOpenDialog(owner, { title: nativeText('Choose a chat export'),
        properties: ['openFile', 'dontAddToRecent'], filters: [{ name: nativeText('Conversation file'), extensions: ['zip', 'json'] }] });
      if (!selected.canceled && selected.filePaths[0] && !signal.aborted) return historyWorker(selected.filePaths[0], ids, signal);
    });
  });
  channel('cancelHistory', request => historyReview.cancel(expectText(request, 64)));
  channel('confirmHistory', token => historyReview.confirm(expectText(token, 64), state, next => storage.write(next)));
  channel('importBackup', async () => {
    if (!window || fixtureMode) return undefined;
    const selected = await dialog.showOpenDialog(window, { title: nativeText('Open an Orbit chat backup'), properties: ['openFile'],
      filters: [{ name: nativeText('Orbit chat backup'), extensions: ['json'] }] });
    if (selected.canceled || !selected.filePaths[0]) return undefined;
    const source = selected.filePaths[0];
    if (isSecret(basename(source))) throw new LibraryFileImportProblem('libraryFileImport.sensitiveFile');
    const info = await lstat(source);
    if (!info.isFile() || info.size > 80_000_000) throw new LibraryFileImportProblem('libraryFileImport.backupFile');
    const imported = decodeChatBackup(await readFile(source, 'utf8'));
    if (historyReview.saving) throw new Error('Finish saving the current import first.');
    const merged = mergeChats(state.threads, imported);
    state.threads = merged.threads;
    await persist();
    return { added: merged.added, skipped: merged.skipped, data: state };
  });
  channel('importSession', async () => {
    if (!window || fixtureMode) return undefined;
    const selected = await dialog.showOpenDialog(window, { title: nativeText('Open a Claude Code or Codex session'), properties: ['openFile'],
      filters: [{ name: nativeText('Agent session'), extensions: ['jsonl'] }] });
    if (selected.canceled || !selected.filePaths[0]) return undefined;
    const source = selected.filePaths[0];
    if (isSecret(basename(source))) throw new LibraryFileImportProblem('libraryFileImport.sensitiveFile');
    const info = await lstat(source);
    if (!info.isFile() || info.size > importLimits.bytes) throw new LibraryFileImportProblem('libraryFileImport.sessionFile');
    const chat = parseAgentSession(await readFile(source, 'utf8'));
    if (historyReview.saving) throw new Error('Finish saving the current import first.');
    const merged = mergeChats(state.threads, [chat]);
    state.threads = merged.threads;
    await persist();
    return { added: merged.added, title: chat.title, id: chat.id, data: state };
  });
  const onPc = () => { if (!window?.isFocused()) throw new Error('Do this in Orbit on the PC.'); };
  channel('phoneStatus', opened => {
    if (opened === true && process.platform === 'linux' && !fixtureMode && !fleetLeadNativeProof) void startLinuxBridge(true);
    return phoneStatus();
  });
  channel('phoneSettings', async value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid phone settings.');
    const input = value as { enabled?: unknown; tailnet?: unknown; fleetAccess?: unknown; approveResults?: unknown; approveSettings?: unknown; approvePulls?: unknown; chatSync?: unknown; models?: unknown; port?: unknown };
    const change: { enabled?: boolean; tailnet?: boolean; fleetAccess?: boolean; approveResults?: boolean; approveSettings?: boolean; approvePulls?: boolean; chatSync?: boolean; models?: boolean; port?: number } = {};
    if (input.enabled !== undefined) { if (typeof input.enabled !== 'boolean') throw new Error('Choose on or off.'); change.enabled = input.enabled; }
    if (input.fleetAccess !== undefined) { if (typeof input.fleetAccess !== 'boolean') throw new Error('Choose on or off.'); change.fleetAccess = input.fleetAccess; }
    if (input.approveResults !== undefined) {
      if (typeof input.approveResults !== 'boolean') throw new Error('Choose on or off.');
      if (input.approveResults) onPc();
      change.approveResults = input.approveResults;
    }
    if (input.approveSettings !== undefined) {
      if (typeof input.approveSettings !== 'boolean') throw new Error('Choose on or off.');
      if (input.approveSettings) onPc();
      change.approveSettings = input.approveSettings;
    }
    if (input.approvePulls !== undefined) {
      if (typeof input.approvePulls !== 'boolean') throw new Error('Choose on or off.');
      if (input.approvePulls) onPc();
      change.approvePulls = input.approvePulls;
    }
    if (input.chatSync !== undefined) {
      if (typeof input.chatSync !== 'boolean') throw new Error('Choose on or off.');
      if (input.chatSync) onPc();
      change.chatSync = input.chatSync;
    }
    if (input.models !== undefined) {
      if (typeof input.models !== 'boolean') throw new Error('Choose on or off.');
      if (input.models) onPc();
      change.models = input.models;
    }
    if (input.tailnet !== undefined) { if (typeof input.tailnet !== 'boolean') throw new Error('Choose on or off.'); change.tailnet = input.tailnet; }
    if (input.port !== undefined) { if (!Number.isInteger(input.port)) throw new Error('Choose a port from 1024 to 65535.'); change.port = input.port as number; }
    try { await requireBridge().update(change); }
    catch (error) { if (!requireBridge().status().error) throw error; }
    return phoneStatus();
  });
  channel('phoneChats', () => chatSync.choices());
  channel('phoneSyncChat', async (id, on) => {
    if (typeof on !== 'boolean') throw new Error('Choose on or off.');
    if (on) onPc();
    await chatSync.choose(expectText(id, 128), on);
    return chatSync.choices();
  });
  channel('phonePair', () => { requireBridge().createOffer(); return phoneStatus(); });
  channel('phoneCheck', () => {
    const status = phoneStatus();
    return fixtureMode || !status.listening ? { answers: false } : checkReach(status.hosts?.[0], status.port!);
  });
  channel('phoneFirewall', () => { if (!fixtureMode && window?.isFocused()) return openFirewallApps(); });
  channel('phoneCancelPair', () => { requireBridge().cancelOffer(); return phoneStatus(); });
  channel('phoneRevoke', async id => { await requireBridge().revoke(expectText(id, 64)); return phoneStatus(); });
  channel('phoneAddFolder', async () => {
    const shared = requireBridge();
    if (!window) throw new Error('Open Orbit first.');
    const selection = await dialog.showOpenDialog(window, { title: nativeText('Choose a folder your phone can work in'), properties: ['openDirectory'] });
    if (selection.canceled || !selection.filePaths[0]) return phoneStatus();
    const scope = await Workspace.open(selection.filePaths[0]);
    if (!trustOf(state.folderTrust, scope) && !await askTrust(scope, 'first')) return phoneStatus();
    await shared.addFolder(scope.directory, basename(scope.directory), scope.id);
    return phoneStatus();
  });
  channel('phoneRemoveFolder', async id => { await requireBridge().removeFolder(expectText(id, 64)); return phoneStatus(); });
  channel('phoneHealth', () => fixtureMode ? { status: 'running', version: '0.4.0' } : phoneHealth());
  channel('fleetSnapshot', () => requireFleet().snapshot());
  channel('fleetAgents', () => requireFleet().agents());
  channel('fleetAddAgent', input => requireFleet().addAgent((input ?? {}) as Parameters<FleetService['addAgent']>[0],
    agentDialog(() => window, (owner, options) => dialog.showMessageBox(owner, options))));
  channel('fleetEnvironment', folder => requireFleet().environment(folder));
  channel('fleetSaveEnvironment', (folder, value) => {
    onPc();
    return requireFleet().saveEnvironment(folder, value, environmentDialog(() => window, (owner, options) => dialog.showMessageBox(owner, options)));
  });
  channel('fleetRemoveAgent', id => requireFleet().removeAgent(id));
  channel('fleetAccess', request => requireFleet().access(request as Parameters<FleetService['access']>[0]));
  channel('fleetAddKeys', input => requireFleet().addKeys(input as Parameters<FleetService['addKeys']>[0]));
  channel('fleetUseSavedKey', connectionId => requireFleet().useSavedKey(connectionId));
  channel('fleetUpdateKey', (id, patch) => requireFleet().updateKey(id, (patch ?? {}) as Parameters<FleetService['updateKey']>[1]));
  channel('fleetRemoveKey', id => requireFleet().removeKey(id));
  channel('fleetCheckServer', (host, path) => { onPc(); return requireFleet().checkServer(host, path); });
  channel('fleetCreateTask', input => requireFleet().createTask((input ?? {}) as Parameters<FleetService['createTask']>[0]));
  channel('fleetDecide', (id, approvalId, approved, note) => {
    const owner = requireFleet();
    if (approved === true && owner.hasPlanReview(id) && !window?.isFocused()) throw new Error('Review this change on the PC first.');
    if (approved === true && owner.hasPageReview(id) && !window?.isFocused()) throw new Error('Review this page on the PC first.');
    if (approved === true && owner.hasAgentRequest(id) && !window?.isFocused()) throw new Error('Review this request on the PC first.');
    return owner.approve(id, approvalId, approved, note === undefined ? '' : expectText(note, 2000, true));
  });
  channel('fleetCheckGoal', (plan, model) => {
    if (!window?.isFocused()) throw new Error('Check this plan on the PC.');
    return requireFleet().goalReview.check(plan, model);
  });
  channel('fleetForgetGoal', () => requireFleet().goalReview.cancel());
  channel('fleetLeadDraft', (action, revision) => {
    requireFleet();
    return leadDrafts.handle(action, revision);
  });
  channel('fleetDraftGoal', (goal, folder, model) => requireFleet().draftGoal(goal, folder, model));
  channel('fleetCombineGoal', id => {
    if (!window?.isFocused()) throw new Error('Combine this plan on the PC.');
    return requireFleet().combineGoal(id);
  });
  channel('fleetStartGoal', (id, keepManualRecord) => {
    const owner = requireFleet();
    return manualHistory.start(() => owner.startGoal(id, () => Boolean(window?.isFocused())), keepManualRecord,
      () => owner.snapshot());
  });
  channel('fleetManualRecord', () => {
    if (!window?.isFocused()) throw new Error('manual-fleet-record-unavailable');
    return manualHistory.latest();
  });
  channel('fleetDeleteManualRecord', () => {
    if (!window?.isFocused()) throw new Error('manual-fleet-record-unavailable');
    return manualHistory.remove();
  });
  channel('fleetStopGoal', id => requireFleet().stopGoal(id));
  channel('fleetGoalEdit', id => {
    if (!window?.isFocused()) throw new Error('Review this edit on the PC.');
    return requireFleet().goalEdit(id);
  });
  channel('fleetPickWorkspace', async purpose => {
    const owner = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const picked = { title: nativeText('Choose a folder for this task'), properties: ['openDirectory' as const] };
    const selection = owner ? await dialog.showOpenDialog(owner, picked) : await dialog.showOpenDialog(picked);
    const chosen = selection.canceled || !selection.filePaths[0] ? undefined : selection.filePaths[0];
    // Fleet tasks are there to change files, so a folder that stays read-only isn't chosen.
    // One that can't be opened is refused when the task starts.
    const scope = chosen ? await Workspace.open(chosen).catch(() => undefined) : undefined;
    if (scope && await askTrust(scope, 'work') !== 'trusted') return;
    if (purpose === 'plan' && chosen) requireFleet().goalReview.picked(chosen);
    if (purpose === 'lead' && chosen) requireFleet().lead.picked(chosen);
    if (purpose === 'lead-more' && chosen) requireFleet().lead.alsoPicked(chosen);
    return chosen;
  });
  channel('fleetLeadStart', input => { onPc(); return requireFleet().lead.start(input as Parameters<FleetService['lead']['start']>[0]); });
  channel('fleetLeadAct', (action, revision, note) => {
    const { lead } = requireFleet();
    if (action === 'stop') return lead.stop('owner');
    onPc();
    if (action === 'approve') return lead.approve(revision, 'owner');
    if (action === 'decline') return lead.decline(revision, 'owner', note);
    if (action === 'continue') return lead.resume('owner', revision === 'may-bill-again');
    if (action === 'dismiss') return lead.dismiss(String(revision));
    throw new Error('Unknown plan action.');
  });
  channel('fleetLeadAssign', (revision, task, model) => { onPc(); return requireFleet().lead.assign(revision, task, model, 'owner'); });
  channel('fleetLeadRaise', (task, raise) => { onPc(); return requireFleet().lead.raiseCap(task, raise, 'owner'); });
  channel('fleetLeadSteer', (note, task) => { onPc(); return requireFleet().lead.steer(note, task ?? undefined, 'owner'); });
  channel('fleetLeadRetry', (note, again) => { onPc(); return requireFleet().lead.retry(note ?? undefined, 'owner', again === 'may-bill-again'); });
  channel('fleetLeadUpdate', () => { onPc(); return requireFleet().lead.update('owner'); });
  channel('fleetLeadNext', input => { onPc(); return requireFleet().lead.next(input as Parameters<FleetService['lead']['next']>[0]); });
  channel('fleetLeadShow', project => { onPc(); return requireFleet().lead.show(project); });
  channel('fleetLeadClosing', project => requireFleet().lead.closing(project));
  channel('fleetLeadReview', () => { onPc(); return requireFleet().lead.review(); });
  channel('fleetLeadCheck', commands => { onPc(); return requireFleet().lead.check(commands); });
  channel('fleetLeadRace', (revision, task, models) => { onPc(); return requireFleet().lead.race(revision, task, models, 'owner'); });
  channel('fleetLeadRaceEntries', task => requireFleet().lead.raceEntries(task));
  channel('fleetLeadRaceCheck', (task, commands) => { onPc(); return requireFleet().lead.checkRace(task, commands); });
  channel('fleetLeadKeep', task => { onPc(); return requireFleet().lead.keep(task, 'owner'); });
  channel('fleetLeadSendBack', (task, note, output) => { onPc(); return requireFleet().lead.sendBack(task, note, output, 'owner'); });
  channel('fleetLeadCheckStop', () => requireFleet().lead.stopCheck());
  channel('fleetLeadAutoCheck', on => { onPc(); return requireFleet().lead.autoCheck(on); });
  channel('fleetLeadComment', (file, line, note) => { onPc(); return requireFleet().lead.comment(file, line ?? undefined, note, 'owner'); });
  // Both the click and the native prompt happen here. A phone has its own route, which the owner turns on in Phone settings.
  channel('fleetLeadApply', id => {
    onPc();
    return requireFleet().lead.apply(id, leadApplyDialog(() => window, (owner, options) => dialog.showMessageBox(owner, options)));
  });
  // The phone has no route to either of these.
  channel('fleetLeadUndoReview', () => { onPc(); return requireFleet().lead.undoReview(); });
  channel('fleetLeadUndo', id => {
    onPc();
    return requireFleet().lead.undo(id, leadUndoDialog(() => window, (owner, options) => dialog.showMessageBox(owner, options)));
  });
  // Asks GitHub through the owner's gh program, and only after a click here. The phone and Full autonomy have no way to push.
  channel('fleetLeadIssues', folder => { onPc(); return requireFleet().lead.issues(folder); });
  channel('fleetLeadIssue', (folder, number) => { onPc(); return requireFleet().lead.issue(folder, number); });
  channel('fleetLeadPullReview', () => { onPc(); return requireFleet().lead.pullReview(); });
  channel('fleetLeadPull', (id, title, body) => {
    onPc();
    return requireFleet().lead.pull(id, title, body, leadPullDialog(() => window, (owner, options) => dialog.showMessageBox(owner, options)));
  });
  channel('githubStatus', () => requireGithub().status());
  channel('githubEnable', async () => {
    onPc();
    if (!window) return;
    const selection = await dialog.showOpenDialog(window, { title: nativeText('Choose a project folder'), properties: ['openDirectory'] });
    const chosen = selection.canceled ? undefined : selection.filePaths[0];
    if (!chosen) return;
    const scope = await Workspace.open(chosen);
    if (await askTrust(scope, 'work') !== 'trusted') return;
    return await requireGithub().enable(scope.directory, enableDialog(() => window, (owner, options) => dialog.showMessageBox(owner, options))) ? scope.directory : undefined;
  });
  channel('githubDisable', folder => { onPc(); return requireGithub().disable(folder); });
  channel('githubPulls', folder => { onPc(); return requireGithub().list(folder); });
  channel('githubMerge', (folder, choice) => {
    onPc();
    return requireGithub().merge(folder, (choice ?? {}) as Parameters<GithubWorks['merge']>[1], mergeDialog(() => window, (owner, options) => dialog.showMessageBox(owner, options)));
  });
  channel('githubMergeList', (folder, choice) => { onPc(); return requireGithub().mergeList(folder, (choice ?? {}) as Parameters<GithubWorks['mergeList']>[1], listDialog(() => window, (owner, options) => dialog.showMessageBox(owner, options))); });
  channel('githubFix', (folder, choice) => { onPc(); return requireGithub().fix(folder, (choice ?? {}) as Parameters<GithubWorks['fix']>[1]); });
  channel('githubReview', id => { onPc(); return requireGithub().review(id); });
  channel('githubAllow', (id, commit) => { onPc(); const show = (owner: BrowserWindow, options: Electron.MessageBoxOptions) => dialog.showMessageBox(owner, options); return requireGithub().allow(id, commit, pushDialog(() => window, show), mergeDialog(() => window, show)); });
  channel('githubSendBack', (id, commit, note) => { onPc(); return requireGithub().sendBack(id, commit, note); });
  channel('githubResume', id => { onPc(); return requireGithub().resume(id); });
  channel('githubCancel', id => { onPc(); return requireGithub().cancel(id); });
  channel('fleetLeadForgetScores', () => { onPc(); return requireFleet().lead.forgetScores(); });
  channel('fleetLeadFull', (on, confirmed) => {
    if (on === true) onPc();
    return requireFleet().lead.setFull(on, confirmed);
  });
  channel('fleetControl', (id, action) => requireFleet().control(id, action));
  channel('fleetCreateSchedule', input => requireFleet().createSchedule((input ?? {}) as Parameters<FleetService['createSchedule']>[0]));
  channel('fleetScheduleControl', (id, action) => requireFleet().controlSchedule(id, action));
  channel('fleetFinishCopy', (id, mode) => requireFleet().finishCopy(id, mode));
  channel('fleetRestoreCopy', id => requireFleet().restoreCopy(id));
  channel('fleetConcurrency', value => requireFleet().setConcurrency(value));
  channel('mcpStatus', () => fixtureMode ? { servers: [{ name: 'Field guide', command: 'guide', tools: ['lookup', 'tides'] },
    { name: 'Team docs', command: 'https://docs.example.com/mcp', transport: 'http', signIn: 'needed', error: 'Team docs needs you to sign in. Choose Sign in in Settings, then approve Orbit in your browser.' }], problems: [] } : requireMcp().status());
  /** A server that was just checked may describe its tools differently than when the owner allowed them. */
  async function recheck(server: McpServerStatus): Promise<McpServerStatus> {
    const tools = (await requireMcp().discover()).filter(tool => tool.server === server.name);
    const next = recheckTools(state.externalPolicy, state.externalAllowed, tools);
    if (JSON.stringify(next.allowed) === JSON.stringify(state.externalAllowed ?? {}) && !next.changed.length) return server;
    state.externalPolicy = next.policy;
    state.externalAllowed = next.allowed;
    await persist();
    return next.changed.length ? { ...server, changed: next.changed } : server;
  }
  channel('mcpCheck', async (name, revision) => recheck(await requireMcp().check(expectText(name, 40), expectText(revision, 64))));
  channel('mcpSignIn', async (name, revision) => recheck(await requireMcp().signIn(expectText(name, 40), expectText(revision, 64))));
  channel('mcpCancelSignIn', name => requireMcp().cancelSignIn(expectText(name, 40)));
  channel('mcpSignOut', name => requireMcp().signOut(expectText(name, 40)));
  channel('compact', (threadId, apart) => summarizeChat(findThread(threadId), apart === true));
  /** Writes the summary into the chat, or into a new one that starts from it and leaves this one alone. */
  async function summarizeChat(thread: Thread, apart: boolean) {
    if (apart && thread.temporary) throw new Error('Choose a saved chat to continue in a new one.');
    if (streams.has(thread.id)) throw new Error('Wait for the current response.');
    const connection = state.connections.find(item => item.id === thread.connectionId);
    if (!connection) throw new Error('Choose a model for this chat first.');
    const controller = new AbortController();
    streams.set(thread.id, controller);
    try {
      const key = connection.keyMask ? await storage.key(connection.id, providerBinding(connection)) : undefined;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]);
      if (apart) {
        const previous = activeSummary(thread.messages, thread.summary);
        const turns = contextTurns(thread.messages, previous).filter(turn => turn.id !== summaryTurnId);
        if (!turns.length) throw new Error('This chat is still short, so there is nothing to summarize yet.');
        const text = await writeSummary(turns, previous, connection, key, signal);
        const next = continuedChat(thread, randomUUID(), Date.now());
        const card = appendTurn(next, { id: randomUUID(), role: 'assistant', status: 'done', displayOnly: true, notice: 'summary', text });
        next.summary = { text, upTo: card.id, created: Date.now(), replaced: turns.length + (previous?.replaced ?? 0) };
        state.threads.unshift(next);
        await persist();
        return next;
      }
      const done = await compactThread(thread, connection, key, signal);
      if (!done) throw new Error('This chat is still short, so there is nothing to summarize yet.');
      await persist();
    } finally { streams.delete(thread.id); }
    return thread;
  }
  channel('previewBrowser', async (threadId, id) => {
    const thread = findThread(threadId);
    const step = thread.steps?.find(item => item.id === id);
    if (!window?.isFocused() || !step || step.status !== 'pending') throw new Error('Open the pending review on the PC.');
    const { page } = browserReview(thread, step);
    const png = await page.capture(String(step.params.view));
    const current = browserReview(thread, step);
    if (step.status !== 'pending' || current.page !== page) throw new Error('This review is no longer available.');
    return page.preview.stage(step.id, page.revision(), current.connection, png);
  });
  channel('decideTool', async (threadId, id, approved, feedback, confirmRisk, selection, pageReceipt) => {
    const thread = findThread(threadId);
    const step = thread.steps?.find(item => item.id === expectText(id, 128));
    if (!step || typeof approved !== 'boolean') throw new Error('Choose a pending operation.');
    if (approved && step.name === 'browser_action' && step.params.action === 'screenshot' && (!window?.isFocused() || !pageReceipt))
      throw new Error('Review the screenshot on the PC first.');
    return decideTool(thread, step, approved, feedback === undefined ? '' : expectText(feedback, 2000, true), confirmRisk === true, selection, pageReceipt);
  });
  channel('copy', text => clipboard.writeText(expectText(text, 1_000_000, true)), 'either');
  channel('proposeSave', async (value, format) => {
    const text = expectText(value, 1_000_000, true);
    if (format !== 'code' && format !== 'markdown' && format !== 'run-record') throw new Error('Unknown export format.');
    if (!window || fixtureMode) return undefined;
    const result = await dialog.showSaveDialog(window, {
      title: nativeText('Choose an export destination'), defaultPath: { code: 'orbit-code.txt', markdown: 'orbit-conversation.md', 'run-record': 'orbit-run-record.md' }[format],
    });
    if (result.canceled || !result.filePath) return undefined;
    const id = randomUUID();
    saveProposals.clear();
    saveProposals.set(id, { path: result.filePath, text });
    return { id, path: result.filePath };
  });
  channel('proposeScreenshotSave', async (threadId, answerId) => {
    const thread = findThread(threadId);
    if (thread.temporary) throw new Error('This temporary chat will not be saved.');
    const index = thread.messages.findIndex(item => item.id === expectText(answerId, 128));
    const result = index > 0 ? screenshotResult(thread.id, thread.messages[index - 1], thread.messages[index]) : undefined;
    if (!result) throw new Error('This reply has no table Orbit can save.');
    if (!window || fixtureMode) return undefined;
    const file = screenshotFile(result);
    const csv = result.kind === 'receipts';
    const choice = await dialog.showSaveDialog(window, { title: nativeText('Choose an export destination'), defaultPath: file.name,
      filters: [csv ? { name: 'CSV', extensions: ['csv'] } : { name: nativeText('Text'), extensions: ['txt'] }] });
    if (choice.canceled || !choice.filePath) return undefined;
    const id = randomUUID();
    saveProposals.clear();
    saveProposals.set(id, { path: choice.filePath, text: file.text });
    return { id, path: choice.filePath };
  });
  /** Starts on the file at once, so it is usually finished when the owner approves it. */
  function proposeFile(path: string, job: Pick<DocumentJob, 'format' | 'title' | 'heading' | 'markdown'>) {
    const file = makeDocument({ ...job, words: { diagram: nativeText('Diagram'), chart: nativeText('Chart'), formula: nativeText('Formula') } })
      .then(made => made.data);
    // Reported when the owner approves. A file that was turned down can fail unseen.
    file.catch(() => undefined);
    const id = randomUUID();
    saveProposals.clear();
    saveProposals.set(id, { path, text: file });
    return { id, path };
  }
  const documentNames = { pdf: 'PDF', docx: 'Word', pptx: 'PowerPoint', xlsx: 'Excel' };
  const documentFilter = (format: DocumentFormat) => [{ name: documentNames[format], extensions: [format] }];
  channel('proposeDocument', async (value, format, name) => {
    const text = expectText(value, 1_000_000), office = (['slides', 'sheets'] as const).find(kind => officeFormats[kind] === format);
    if (format !== 'pdf' && format !== 'docx' && format !== 'pptx' && format !== 'xlsx') throw new Error('Unknown export format.');
    if (office && officeSpec(office, text) instanceof Error) throw new Error('Orbit couldn’t make this file. Try again, or save a shorter part.');
    const markdown = office ? text : withoutTags(text);
    const heading = name === undefined ? undefined : expectText(name, 1000);
    if (!window || fixtureMode) return undefined;
    const title = heading ?? (office ? '' : titleOf(markdown));
    const result = await dialog.showSaveDialog(window, { title: nativeText('Choose an export destination'),
      defaultPath: chatFileName(title, format, 'orbit-document'), filters: documentFilter(format) });
    if (result.canceled || !result.filePath) return undefined;
    return proposeFile(result.filePath, { format, title, heading, markdown });
  });
  channel('decideSave', async (value, approved) => {
    const id = expectText(value, 128);
    if (typeof approved !== 'boolean') throw new Error('Choose Approve or Cancel.');
    const proposal = saveProposals.get(id);
    saveProposals.delete(id);
    if (!proposal) throw new Error('This export is no longer pending.');
    if (!approved) return;
    const data = await proposal.text;
    try { await writeFile(proposal.path, data, { encoding: 'utf8', flag: 'wx' }); }
    catch { throw new Error('Orbit couldn’t save a new file at that destination. Choose an unused name.'); }
  });
  channel('addImage', (name, bytes, threadId) => addTrackedUpload(uploads.add(name, bytes, true,
    threadId !== undefined && Boolean(findThread(threadId).temporary))));
  channel('addFile', (name, bytes, threadId) => addTrackedUpload(uploads.add(name, bytes, false,
    threadId !== undefined && Boolean(findThread(threadId).temporary))));
  channel('removeUpload', id => uploads.remove(expectText(id, 32), true));
  channel('attachmentText', id => uploads.text(expectText(id, 32)));
  channel('proposeChatExport', async (id, requestedFormat = 'markdown') => {
    const { format, thread } = chatExportRequest(requestedFormat, () => findThread(id));
    if (!window || fixtureMode) return undefined;
    const result = await dialog.showSaveDialog(window, {
      title: nativeText('Choose an export destination'),
      defaultPath: chatFileName(thread.title, format),
      filters: format === 'json' ? [{ name: 'JSON', extensions: ['json'] }] : format === 'markdown' ? [{ name: 'Markdown', extensions: ['md'] }] : documentFilter(format),
    });
    if (result.canceled || !result.filePath) return undefined;
    if (format === 'pdf' || format === 'docx') return proposeFile(result.filePath, { format, title: thread.title, markdown: chatMarkdown(thread, withoutTags) });
    const proposal = randomUUID();
    saveProposals.clear();
    saveProposals.set(proposal, { path: result.filePath, text: format === 'json' ? chatJson(thread) : chatMarkdown(thread) });
    return { id: proposal, path: result.filePath };
  });
  channel('profiles', () => profiles.list());
  channel('createProfile', name => profiles.create(name));
  channel('renameProfile', (id, name) => profiles.rename(id, name));
  channel('openProfile', async id => {
    const owner = window;
    if (!owner || fixtureMode) throw new Error('This profile is no longer available.');
    if (id === profiles.current) return false;
    if (workRunning()) {
      const { response } = await dialog.showMessageBox(owner, {
        type: 'question', title: nativeText('Switch profile'), message: nativeText('Replies and tasks that are still running will stop.'),
        buttons: [nativeText('Cancel'), nativeText('Switch profile')], defaultId: 0, cancelId: 0,
      });
      if (response !== 1) return false;
    }
    await profiles.choose(id);
    app.relaunch();
    app.quit();
    return true;
  });
  channel('deleteProfile', async id => {
    const profile = await profiles.removable(id);
    if (!window) throw new Error('This profile is no longer available.');
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning', title: nativeText('Delete profile'), message: nativeText('Delete the profile “{0}”?', profile.name),
      detail: nativeText('Its keys, chats and settings go to the Recycle Bin or Trash.'),
      buttons: [nativeText('Cancel'), nativeText('Delete profile')], defaultId: 0, cancelId: 0,
    });
    if (response === 1) await shell.trashItem(profiles.folder((await profiles.removable(id)).id));
    return profiles.list();
  });
  channel('copyDiagnostics', () => clipboard.writeText(crashes?.diagnostics(diagnostics?.recent() ?? []) ?? ''));
  channel('copyChatCode', id => clipboard.writeText(encodeChatCode(findThread(id))));
  channel('previewCanvas', source => canvasPreviews.add(expectText(source, 1_000_000, true)));
  channel('previewDiagram', async (source, kind) => {
    const script = await drawingScript(kind === 'chart' ? 'chart' : 'diagram');
    const { body, csp } = diagramPage(expectText(source, diagramLimit, true), script, state.reduceMotion);
    return canvasPreviews.add(body, csp);
  });
  channel('previewVisual', async (html, libraries) => {
    if (!Array.isArray(libraries) || !libraries.every(isVisualLibrary)) throw new Error('This visual asks for an unknown library.');
    const { body, csp } = await visualPage(expectText(html, visualLimit, true), libraries);
    return canvasPreviews.add(body, csp);
  });
  channel('releaseCanvas', id => canvasPreviews.delete(expectText(id, 32)));
  channel('artifactEdit', async (threadId, key, source) => {
    const thread = findThread(threadId);
    // Each edit is an owner-managed local copy; it cannot modify a model answer or workspace file.
    const updated = updateArtifactEdits(thread.artifactEdits, key, source);
    thread.artifactEdits = updated;
    await persist();
    return updated[String(key)];
  });
  channel('canvasWidth', async value => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 380 || value > 2400) {
      throw new Error('Choose a supported Canvas width.');
    }
    state.canvasWidth = value;
    await persist();
  });
  channel('proposeImageSave', async id => {
    if (!window || fixtureMode) return undefined;
    const { file, data } = await uploads.image(expectText(id, 32));
    const extension = file.mime === 'image/png' ? '.png' : '.jpg';
    const name = file.name.replace(/\.[^.]+$/, '') + extension;
    const result = await dialog.showSaveDialog(window, { title: nativeText('Choose an export destination'), defaultPath: name });
    if (result.canceled || !result.filePath) return undefined;
    const proposal = randomUUID();
    saveProposals.clear();
    saveProposals.set(proposal, { path: result.filePath, text: data });
    return { id: proposal, path: result.filePath };
  });
  channel('cancelPhotoReview', token => photoReviews.cancel(token));
  channel('reviewPhotos', (id, input, ids, connectionId) => {
    const thread = id === undefined ? undefined : findThread(id);
    if (thread) canChangeChat(thread);
    const connection = thread ? selectedModel(thread, chatConnection(thread))
      : state.connections.find(item => item.id === state.activeConnection);
    if (!connection || connection.id !== connectionId) throw new Error('Check the photo model again.');
    return photoReviews.prepare({ chat: thread?.id ?? '', connection, question: expectText(input, 64_000).trim(),
      files: draftPhotos(ids, thread?.temporary) });
  });
  channel('send', (id, input, value) => sendMessage(findThread(id), input, value, 'desktop'));
}

async function describeWindow(thread: Thread, message: Message, connection: Connection) {
  const owner = window;
  if (fixtureMode || process.platform !== 'win32' || !owner?.isFocused() || talk.busy || drive.busy || dictationSession !== undefined)
    throw new Error('Ask from the active Windows chat after stopping voice typing and Drive.');
  const controller = new AbortController();
  streams.set(thread.id, controller);
  try {
    // So the question names where the picture really goes.
    await checkCloud(connection.kind, connection.model);
    const answer = await drive.answer(connection, (id, binding) => storage.key(id, binding), controller.signal, {
      async consent(recipient) {
        const choice = await dialog.showMessageBox(owner, {
          type: 'question', title: nativeText('Ask about this window'), message: nativeText('Share the window behind Orbit once?'),
          detail: nativeText('This sends a masked screenshot and short control labels to {0}. No typing or clicking. Only the question and answer are saved in this chat.', recipient),
          buttons: [nativeText('Cancel'), nativeText('Share once')], defaultId: 0, cancelId: 0,
        });
        return choice.response === 1;
      },
      hide() {
        if (owner.isDestroyed() || !owner.isFocused() || talk.busy || dictationSession !== undefined) throw new Error();
        owner.minimize();
        return () => { if (!owner.isDestroyed() && owner.isMinimized()) owner.restore(); };
      },
    });
    if (!thread.messages.length) thread.title = message.text;
    for (const turn of screenMessages(message, answer, connection.model, controller.signal.aborted)) appendTurn(thread, turn);
    thread.updated = Date.now();
    thread.connectionId = connection.id;
    await persist();
    return thread;
  } finally { streams.delete(thread.id); }
}

// Searched replies are visible in the transcript but never become task instructions or a plan.
async function searchOnce(thread: Thread, text: string, connection: Connection) {
  const controller = new AbortController();
  const messageId = randomUUID();
  streams.set(thread.id, controller);
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
    const key = connection.keyMask ? await storage.key(connection.id, providerBinding(connection)) : undefined;
    const asked = performance.now();
    const answer = await searchQuestion(connection, text, key, signal, delta => {
      emitStream({ threadId: thread.id, messageId, delta });
    });
    const replyMs = performance.now() - asked;
    signal.throwIfAborted();
    if (!thread.messages.length) thread.title = text.split(/\r?\n/)[0].slice(0, 54);
    appendTurn(thread, { id: randomUUID(), role: 'user', text, status: 'done', displayOnly: true });
    appendTurn(thread, { id: messageId, role: 'assistant', model: connection.model, provider: connection.name, ...answer, replyMs, status: 'done', displayOnly: true });
    thread.updated = Date.now();
    thread.connectionId = connection.id;
    await persist();
    return thread;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Search stopped.');
    throw error;
  } finally {
    streams.delete(thread.id);
    emitStream({ threadId: thread.id, messageId, done: true });
  }
}

function draftPhotos(ids: unknown, temporary = false) {
  if (!Array.isArray(ids) || ids.length > maxDraftPhotos) throw new Error('Review up to 500 photos.');
  // Resolve only owner-prepared drafts. Ordinary message validation still rejects more than ten.
  return ids.map(id => uploads.drafts([id], temporary)[0]);
}

async function sendPhotos(thread: Thread, question: string, connection: Connection,
  review: NonNullable<SendOptions['photoReview']>, ids: unknown, offerNotes: boolean) {
  const files = draftPhotos(ids, thread.temporary);
  const approved = photoReviews.take(review.token, { chat: review.chat ?? '', connection, question, files });
  const controller = new AbortController();
  const budget = runBudget(deadline(thread.options?.budgetMinutes, Date.now()), () => {}, controller.signal);
  const messageId = randomUUID();
  const turn = randomUUID();
  streams.set(thread.id, controller);
  try {
    const key = connection.keyMask ? await storage.key(connection.id, providerBinding(connection)) : undefined;
    let answer: Message | undefined;
    const relay = offerNotes && state.relay ? relayReviews.access(thread.id, (id, binding) => storage.key(id, binding)) : undefined;
    const transfer = relay ? transferNotes(state, thread, connection, relay, async receipt => {
      budget.throwIfAborted();
      if (!answer || thread.messages.at(-1) !== answer) throw new Error('The photo thread changed.');
      (answer.relay ??= []).push(receipt);
      answer.model = receipt.model;
      answer.provider = receipt.to;
      await persist();
    }) : undefined;
    const result = await approved.run({ key, reader: uploads, signal: budget.signal, transfer, checkpoint: async progress => {
      budget.throwIfAborted();
      if (!answer) {
        // No bytes leave before the first non-replayable checkpoint. Never restore a sent draft on later failure.
        draftPhotos(ids, thread.temporary);
        uploads.commit(files);
        if (!thread.messages.length) thread.title = question.split(/\r?\n/)[0].slice(0, 54);
        thread.connectionId = connection.id;
        delete thread.resume;
        appendTurn(thread, { id: turn, role: 'user', text: question, status: 'done', displayOnly: true, photoBatch: true,
          firstPhoto: 1, attachments: files, uploadReceipt: approved.receipt });
        answer = appendTurn(thread, { id: messageId, role: 'assistant', model: connection.model, provider: connection.name, status: 'done',
          displayOnly: true, photoBatch: true, text: '' });
      }
      thread.updated = Date.now();
      const { completed, total, last } = progress;
      answer.text = 'Interrupted. Confirmed notes for ' + completed + ' of ' + total + ' photos. '
        + (last ? 'Photos ' + (completed + 1) + ' to ' + last : 'The final text request')
        + ' may have been received and billed. Nothing will restart automatically.';
      await persist();
      budget.throwIfAborted();
      emitStream({ threadId: thread.id, messageId, photoProgress: progress });
    } });
    if (!answer) throw new Error('No request was sent. Review the photos again.');
    answer.text = result.text;
    answer.usage = result.usage;
    if (result.complete) {
      answer.photoSources = mentionedPhotos({ chat: thread.id, model: answer.model ?? connection.model,
        groups: [{ turn, receipt: approved.receipt, first: 1, ids: files.map(file => file.id) }] }, answer.text);
    }
    thread.updated = Date.now();
    try { await persist(); } catch {
      answer.text += '\n\nOrbit could not save this result. Copy it before closing the chat.';
    }
    return thread;
  } finally {
    budget.dispose();
    streams.delete(thread.id);
    emitStream({ threadId: thread.id, messageId, done: true });
  }
}

/** Files and folders written as @path are attached for the model, within a shared size budget. */
async function mentionedText(scope: Workspace, text: string, attached: readonly string[] = []) {
  const additions: string[] = [];
  let budget = 96_000;
  for (const name of mentionedPaths(text).filter(item => !attached.includes(item))) {
    try {
      const target = await scope.resolve(name);
      const folder = Boolean(target.stat?.isDirectory());
      const body = folder
        ? (await scope.list(name, 200)).map(entry => entry.path + (entry.kind === 'folder' ? '/' : '')).join('\n') || '(Empty folder)'
        : await scope.text(name, Math.min(24_000, budget));
      if (body.length > budget) break;
      budget -= body.length;
      additions.push((folder ? 'Mentioned folder ' : 'Mentioned file ') + JSON.stringify(target.local || '.') + ':\n' + body);
    } catch (error) {
      if (/[./\\]/.test(name)) additions.push('Mentioned path ' + JSON.stringify(name) + ' could not be read: '
        + (error instanceof Error && !('code' in error) ? error.message : 'it does not exist in this folder.'));
    }
    if (budget < 500) break;
  }
  return additions;
}

async function sendMessage(thread: Thread, input: unknown, value?: unknown, source: 'desktop' | 'phone' = 'phone') {
  const text = expectText(input, 64_000, true).trim();
  if (replyBusy(thread)
      || thread.steps?.some(step => step.status === 'pending' || step.status === 'running')) {
    throw new Error(stillClosing);
  }
  if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) throw new Error('Invalid message options.');
  if (thread.mode === 'act') {
    await needTrust(thread);
    if (replyBusy(thread)) throw new Error(stillClosing);
  }
  const options = value as SendOptions | undefined;
  const connection = chatConnection(thread);
  sending.add(thread.id);
  try {
    const selected = selectedModel(thread, connection);
    if (options?.photoReview !== undefined) {
      if (source !== 'desktop' || thread.mode !== 'chat' || options.fromQueue || options.searchConfirmation !== undefined
        || options.uploadConfirmation !== undefined || options.workspaceFiles?.length || !options.photoReview
        || (options.photoReview.chat === undefined ? thread.messages.length || thread.temporary || thread.model
          : options.photoReview.chat !== thread.id)) throw new Error('Review the photos directly in this chat.');
      return await sendPhotos(thread, text, selected, options.photoReview, options.uploads, options.reviewRelay === true);
    }
    if (selected.webSearch || options?.searchConfirmation !== undefined) {
      checkSearch(selected, text, source === 'desktop', options);
      if (isScreenQuestion(text)) throw new Error('Turn off web search before asking about the screen.');
      return await searchOnce(thread, text, selected);
    }
    const scope = thread.mode === 'chat' ? undefined : await taskWorkspace(thread);
    const files = options?.workspaceFiles ?? [];
    if (!Array.isArray(files) || files.length > 4 || (files.length && !scope)) throw new Error('Attach up to four workspace files.');
    const additions: string[] = [];
    for (const entry of files) {
      const name = expectText(entry, 4096);
      additions.push('Attachment ' + JSON.stringify(name) + ':\n' + await scope!.text(name, 24_000));
    }
    if (scope) additions.push(...await mentionedText(scope, text, files));
    const attachments = uploads.drafts(options?.uploads, Boolean(thread.temporary));
    if (!text && !attachments.length) throw new Error('Write a message or add a file.');
    const message: Message = { id: randomUUID(), role: 'user', text: [text, ...additions].filter(Boolean).join('\n\n'),
      status: 'done', ...confirmUploads(attachments, selected,
        source === 'desktop' && !options?.fromQueue, options?.uploadConfirmation, thread.messages) };
    if (isScreenQuestion(text)) {
      if (!questionAllowed(source, thread.mode, options?.fromQueue, attachments.length + files.length))
        throw new Error('Ask about the screen directly in Windows Chat, without attachments.');
      return await describeWindow(thread, message, connection);
    }
    checkUploadBudget(uploadsForReply([...thread.messages, message], selected));
    if (!thread.messages.length) thread.title = (text.split(/\r?\n/)[0] || attachments[0]?.name || 'New chat').slice(0, 54);
    uploads.commit(attachments);
    if (options?.fromQueue === true) takeQueued(thread, text); else sentByHand(thread, text);
    appendTurn(thread, message);
    thread.updated = Date.now();
    thread.finished = false;
    thread.connectionId = connection.id;
    const relay = source === 'desktop' && state.relay && thread.mode === 'chat' &&
      // A question before each switch needs the owner at the window. The owner's own automatic order also covers a waiting message.
      (state.relay.auto || options?.reviewRelay === true && options.fromQueue === undefined) && options?.uploadConfirmation === undefined && !attachments.length && !files.length
      ? relayAccess(thread) : undefined;
    return await respond(thread, connection, undefined, emitStream, undefined, { relay });
  } finally { sending.delete(thread.id); phoneWords.delete(thread.id); }
}

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
};
function serveAssets() {
  const browserSession = session.defaultSession;
  browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  browserSession.setPermissionCheckHandler(() => false);
  browserSession.on('will-download', event => event.preventDefault());
  browserSession.setSpellCheckerEnabled(false);
  browserSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = details.resourceType === 'subFrame' ? canvasPreviews.has(details.url)
      : details.url.startsWith(origin + '/') || Boolean(attachmentImageUrl(details.url));
    callback({ cancel: !allowed });
  });
  protocol.handle('orbit-preview', request => canvasPreviews.handle(request.url, request.method));
  protocol.handle('orbit-file', async request => {
    const match = attachmentImageUrl(request.url);
    if (!match || request.method !== 'GET') return new Response(null, { status: 404 });
    try {
      const { data } = await uploads.image(match.id, match.thumbnail, match.extension);
      return new Response(new Uint8Array(data), { headers: {
        'Content-Type': match.extension === 'png' ? 'image/png' : 'image/jpeg',
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      } });
    } catch { return new Response(null, { status: 404 }); }
  });
  protocol.handle('orbit', async request => {
    const url = new URL(request.url);
    if (url.hostname !== 'app' || request.method !== 'GET') return new Response(null, { status: 403 });
    const base = resolve(__dirname, '..', 'ui');
    const asset = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const location = resolve(base, asset);
    const difference = relative(base, location);
    const type = contentTypes[extname(location)];
    if (!type || difference.startsWith('..') || isAbsolute(difference)) return new Response(null, { status: 404 });
    try {
      return new Response(new Uint8Array(await readFile(location)), { headers: {
        'Content-Type': type,
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: orbit-file:; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; frame-src orbit-preview:",
        'X-Content-Type-Options': 'nosniff',
      } });
    } catch { return new Response(null, { status: 404 }); }
  });
}

/** Shows the real address in a native dialog before the browser opens it. */
async function askToOpen(value: unknown) {
  const address = answerLink(value);
  // The quick panel shows answers too, so the dialog belongs to whichever of the two windows asked.
  const owner = BrowserWindow.getFocusedWindow();
  if (!address) throw new Error('Only https links can be opened.');
  if (fixtureMode || !owner || (owner !== window && !quickWindow.controlled(owner.webContents))) return;
  const result = await dialog.showMessageBox(owner, {
    type: 'question', title: nativeText('Open link'), message: nativeText('Open this address in your browser?'),
    detail: new URL(address).hostname + '\n\n' + address, buttons: [nativeText('Cancel'), nativeText('Open')], defaultId: 0, cancelId: 0, noLink: true,
  });
  if (result.response === 1) await openWebPage(address);
}

/** Saves the picture under the pointer: an attachment as it was added, or a drawing held in the page. */
async function savePictureAt(owner: BrowserWindow, address: string, x: number, y: number) {
  const attachment = attachmentImageUrl(address);
  const stored = attachment && await uploads.image(attachment.id);
  // The menu leaves out a long address, so the page is asked for the picture's own.
  const zoom = owner.webContents.getZoomFactor();
  const shown = stored ? undefined : pictureInAddress(address || String(await owner.webContents.executeJavaScriptInIsolatedWorld(998, [{
    code: `document.elementFromPoint(${x / zoom}, ${y / zoom})?.closest('img')?.src ?? ''`,
  }])));
  const bytes = stored?.data ?? shown?.bytes;
  if (!bytes) throw new Error('This picture cannot be saved.');
  const result = await dialog.showSaveDialog(owner, { title: nativeText('Choose an export destination'),
    defaultPath: stored?.file.name ?? 'orbit-picture.' + shown!.extension });
  if (!result.canceled && result.filePath) await writeFile(result.filePath, bytes);
}

function makeWindow() {
  const { target: result, refresh } = createShellWindow({
    ...savedBounds, useContentSize: true, minWidth: 800, minHeight: 600,
    show: false,
    icon: join(__dirname, '..', 'ui', process.platform === 'linux' ? 'orbit.png' : 'orbit.ico'),
    webPreferences: {
      preload: join(__dirname, '..', 'preload', 'index.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      spellcheck: true, navigateOnDragDrop: false, devTools: !packaged,
      offscreen, backgroundThrottling: !offscreen,
    },
  }, () => state.theme);
  if (!fixtureMode) {
    refreshTitle = refresh;
    result.once('closed', () => { refreshTitle = undefined; });
  }
  // The page would put its own name back each time it loads.
  result.on('page-title-updated', event => { event.preventDefault(); result.setTitle(waiting.title); });
  result.webContents.on('context-menu', (_event, params) => {
    const problem = () => {
      if (!result.isDestroyed()) void dialog.showMessageBox(result, { type: 'warning', title: 'Orbit', message: nativeText('Orbit could not save this picture.') });
    };
    const template = contextMenu(params, state?.spellcheck === true, {
      replace: word => result.webContents.replaceMisspelling(word),
      learn: word => { result.webContents.session.addWordToSpellCheckerDictionary(word); },
      copyLink: address => clipboard.writeText(address),
      openLink: address => void askToOpen(address),
      copyImage: () => result.webContents.copyImageAt(params.x, params.y),
      saveImage: () => void savePictureAt(result, params.srcURL, params.x, params.y).catch(problem),
    });
    if (template.length) Menu.buildFromTemplate(template).popup({ window: result });
  });
  result.webContents.on('render-process-gone', (_event, details) => {
    disableDrive();
    dictation.close();
    dictationSession = undefined;
    diagnostics?.record('renderer-exited');
    if (details.reason !== 'clean-exit' && !closingUploads) crashes?.record('renderer-' + details.reason);
    if (details.reason !== 'clean-exit' && !closingUploads) offerReload(result, rendererGoneMessage(details.reason), 'Reload', 'Close');
  });
  result.webContents.on('console-message', details => {
    if (details.level === 'error' && details.message.startsWith(screenErrorMarker)) diagnostics?.record('renderer-error');
  });
  result.on('unresponsive', () => {
    disableDrive();
    diagnostics?.record('renderer-unresponsive');
    offerReload(result, rendererUnresponsiveMessage, 'Reload', 'Wait');
  });
  result.on('close', () => { dictation.close(); dictationSession = undefined; });
  result.on('close', disableDrive);
  result.once('closed', () => void finishRemoval());
  result.webContents.on('did-start-loading', () => void finishRemoval());
  result.webContents.on('did-start-loading', disableDrive);
  // A reloaded window shows no Full access, so none is left.
  result.webContents.on('did-start-loading', () => fullAccess.clear());
  result.webContents.on('did-start-loading', () => historyReview.cancel());
  result.webContents.on('render-process-gone', () => historyReview.cancel());
  result.once('closed', () => historyReview.cancel());
  result.webContents.on('did-start-loading', () => relayReviews.invalidate());
  result.webContents.on('render-process-gone', () => relayReviews.invalidate());
  result.once('closed', () => relayReviews.invalidate());
  result.on('blur', () => talk.discard());
  result.on('focus', () => notices.seen());
  result.webContents.on('before-input-event', (_event, input) => {
    if (input.key === 'Escape' || talk.sending) talk.discard();
  });
  result.webContents.on('preload-error', () => diagnostics?.record('preload-failed'));
  result.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  result.webContents.on('will-navigate', event => event.preventDefault());
  result.webContents.on('will-frame-navigate', event => {
    if (event.isMainFrame || !canvasPreviews.has(event.url)) event.preventDefault();
  });
  result.webContents.on('will-redirect', event => event.preventDefault());
  result.webContents.on('will-attach-webview', event => event.preventDefault());
  if (!fixtureMode) {
    if (!hiddenRun) result.once('ready-to-show', () => result.show());
    result.on('resize', () => {
      clearTimeout(saveWindow);
      saveWindow = setTimeout(() => {
        if (result.isDestroyed() || result.isMaximized() || result.isMinimized()) return;
        const [width, height] = result.getContentSize();
        savedBounds = { width, height };
        void mkdir(app.getPath('userData'), { recursive: true }).then(() => writeFile(
          join(app.getPath('userData'), 'window.json'), JSON.stringify(savedBounds),
        )).catch(() => undefined);
      }, 350);
    });
  }
  return result;
}

async function zoomFixture() {
  state = fixtureData('dark', 'a11y-review');
  nativeTheme.themeSource = 'dark';
  window = makeWindow();
  await window.loadURL(origin + '/?fixture=a11y-review');
  window.webContents.setZoomFactor(2);
  window.webContents.debugger.attach();
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  const result = await window.webContents.executeJavaScript(String.raw`(async () => {
    const wait = () => new Promise(resolve => setTimeout(resolve, 25));
    let review;
    for (let attempt = 0; attempt < 80 && !review; attempt++) {
      await wait();
      review = document.querySelector('[aria-label="Review decision"]');
    }
    if (!review || innerWidth !== 640 || innerHeight !== 400) return 'review or zoom';
    review.scrollIntoView({ block:'end' });
    const composer = document.querySelector('.composer');
    const controls = [...review.querySelectorAll('button')];
    const fits = element => {
      const rect = element.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 &&
        rect.top >= 0 && element.scrollWidth <= element.clientWidth + 1;
    };
    if (!composer || !fits(composer) || controls.length !== 3 || controls.some(button => !fits(button) || button.type !== 'button')) {
      return 'clipped composer or approval controls';
    }
    const zone = composer.closest('.composer-zone');
    if (!zone) return 'composer zone';
    const shade = getComputedStyle(zone, '::before');
    const fade = shade.content === 'none' ? 0 : parseFloat(shade.height) || 0;
    if (review.getBoundingClientRect().bottom > zone.getBoundingClientRect().top - Math.max(fade, 4) + 1) {
      return 'approval controls or focus outline behind composer';
    }
    const reject = controls[0];
    reject.focus();
    const style = getComputedStyle(reject);
    if (document.activeElement !== reject) return 'approval focus target';
    if (style.outlineStyle !== 'solid') return 'approval focus ring';
    return 'ok';
  })()`) as string;
  if (result !== 'ok') {
    process.stderr.write('Zoom fixture failed: ' + result + '.\n');
    throw new Error('Zoom verification failed.');
  }
  await window.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const image = await captureFixture(window);
  const output = resolve(app.getAppPath(), '.cache', 'tests');
  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'orbit-zoom2-review.png'), image);
  window.destroy();
  process.stdout.write('Approval and composer remained visible and focusable at zoom 2.0.\n');
  app.quit();
}

const captureVariants = [
  { theme: 'dark', name: 'night', zoom: 1 },
  { theme: 'light', name: 'paper', zoom: 1 },
  { theme: 'midnight', name: 'midnight', zoom: 1 },
  { theme: 'dark', name: 'zoom', zoom: 1.5 },
] as const;

function variants() {
  return process.argv.includes('--orbit-review') ? captureVariants : captureVariants.slice(0, 2);
}

async function captureQuick(destination: string) {
  for (const { theme, name, zoom } of variants()) {
    state = fixtureData(theme, 'empty');
    state.connections = state.connections.map(connection => connection.id === state.activeConnection
      ? { ...connection, name: 'Local model', model: 'Local model' } : connection);
    nativeTheme.themeSource = theme === 'midnight' ? 'dark' : theme;
    window = makeWindow();
    try {
      await window.loadURL(origin + '/?fixture=empty');
      const panel = await quickWindow.show(origin, true);
      if (!panel) throw new Error('Quick ask did not open.');
      const contents = panel.webContents;
      contents.setZoomFactor(zoom);
      const waitFor = async (expression: string) => {
        for (let attempt = 0; attempt < 180; attempt++) {
          if (await contents.executeJavaScript(expression)) return;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        throw new Error('Quick ask did not reach the expected state.');
      };
      await waitFor("document.querySelector('.quick-model')?.textContent.includes('Local model')");
      const guarded = await contents.executeJavaScript("window.orbit.create('plan').then(result => result.ok)");
      if (guarded) throw new Error('Quick ask reached an agent tool channel.');
      await contents.executeJavaScript("document.querySelector('textarea').focus()");
      await contents.insertText('What should I bring to a tide pool visit?');
      await waitFor("!!document.querySelector('.send-button:not(:disabled)')");
      await contents.executeJavaScript("document.querySelector('.send-button').click()");
      await waitFor("!!document.querySelector('.quick-panel .orbit-indicator')");
      await waitFor("!!document.querySelector('.quick-actions') && document.querySelector('.quick-content')?.textContent.includes('tide table')");
      await settleFixture(contents);
      await namedButtons(contents, 'Quick ask');
      const [width, height] = panel.getContentSize();
      if (width !== 640 || height < 72 || height > 480) throw new Error('Quick ask window did not fit its content.');
      const image = await captureFixture(panel, width, height);
      await writeFile(join(destination, 'quick-ask-' + name + '.png'), image);
      await contents.executeJavaScript("Array.from(document.querySelectorAll('.quick-actions button')).find(button => button.textContent === 'Open in Orbit').click()");
      const attempts = 80;
      for (let attempt = 0; attempt < attempts; attempt++) {
        if (await window.webContents.executeJavaScript("document.querySelector('.user-bubble')?.textContent.includes('tide pool visit')")) break;
        if (attempt === attempts - 1) throw new Error('Open in Orbit did not focus the saved chat.');
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    } finally { quickWindow.close(); window.destroy(); window = undefined; }
  }
  process.stdout.write('Quick ask streamed, saved and opened a tool-free reply in all requested views.\n');
}

/** Snip to ask as it opens after a region is picked: the snip, a typed question, nothing sent. Night theme only. */
async function captureSnip(destination: string) {
  const files = await attachmentFixtures(uploads);
  state = fixtureData('dark', 'empty');
  nativeTheme.themeSource = 'dark';
  window = makeWindow();
  try {
    await window.loadURL(origin + '/?fixture=empty');
    const panel = await quickWindow.show(origin, true);
    if (!panel) throw new Error('Quick ask did not open.');
    const contents = panel.webContents;
    const waitFor = async (expression: string) => {
      for (let attempt = 0; attempt < 180; attempt++) {
        if (await contents.executeJavaScript(expression)) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error('Snip to ask did not reach the expected state.');
    };
    quickSnip = await uploads.add('Snip from Photos.png', Buffer.from(files.pngBytes, 'base64'), true, false, false);
    await waitFor("!!document.querySelector('textarea')");
    quickWindow.emit('quickSnip', quickSnip);
    await waitFor("!!document.querySelector('.quick-snip img')?.naturalWidth");
    await contents.executeJavaScript("document.querySelector('textarea').focus()");
    await contents.insertText('Where could this be, and what time of day is it?');
    await waitFor("!!document.querySelector('.send-button:not(:disabled)')");
    await settleFixture(contents);
    const [width, height] = panel.getContentSize();
    await writeFile(join(destination, 'quick-snip-night.png'), await captureFixture(panel, width, height));
    process.stdout.write('quick-snip-night.png\n');
  } finally {
    await dropSnip();
    quickWindow.close(); window.destroy(); window = undefined;
    await uploads.removeChat([files.image, files.pdf]);
  }
}

async function screenshots() {
  globalThis.fetch = fixtureFetch;
  const qaFolder = resolve(app.getAppPath(), '.cache', 'qa-screenshots');
  await mkdir(qaFolder, { recursive: true });
  if (process.argv.includes('--orbit-d2-search-qa')) {
    state = fixtureData('dark', 'empty');
    state.threads.unshift(largeChat());
    nativeTheme.themeSource = 'dark';
    window = makeWindow();
    try {
      window.setContentSize(1000, 650);
      await window.loadURL(origin + '/?fixture=empty');
      const search = await verifyD2Search(window.webContents);
      process.stdout.write('D2 deep search: ' + JSON.stringify(search) + '\n');
    } finally { window.destroy(); window = undefined; }
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-d2-qa')) {
    for (const theme of ['dark', 'light'] as const) {
      state = fixtureData(theme, 'canvas-code');
      nativeTheme.themeSource = theme;
      window = makeWindow();
      try {
        window.setContentSize(1280, 800);
        await window.loadURL(origin + '/?fixture=canvas-code');
        const sidebar = await verifyD2Sidebar(window.webContents);
        const canvas = await verifyD2Canvas(window.webContents);
        await namedButtons(window.webContents, 'D2 artifact editor ' + theme);
        await settleFixture(window.webContents);
        const name = 'd2-artifact-' + (theme === 'dark' ? 'night' : 'paper') + '.png';
        await writeFile(join(qaFolder, name), await captureFixture(window));
        process.stdout.write(JSON.stringify({ theme, sidebar, canvas, screenshot: name }) + '\n');
      } finally { window.destroy(); window = undefined; canvasPreviews.clear(); }

      state = fixtureData(theme, 'plan-act');
      nativeTheme.themeSource = theme;
      window = makeWindow();
      try {
        window.setContentSize(1000, 650);
        await window.loadURL(origin + '/?fixture=plan-act');
        const work = await verifyD2Work(window.webContents);
        await namedButtons(window.webContents, 'D2 Work timeline ' + theme);
        await settleFixture(window.webContents);
        const name = 'd2-work-' + (theme === 'dark' ? 'night' : 'paper') + '.png';
        await writeFile(join(qaFolder, name), await captureFixture(window, 1000, 650));
        process.stdout.write(JSON.stringify({ theme, work, screenshot: name }) + '\n');
      } finally { window.destroy(); window = undefined; }

      state = fixtureData(theme, 'empty');
      state.threads.unshift(largeChat());
      nativeTheme.themeSource = theme;
      window = makeWindow();
      try {
        window.setContentSize(1000, 650);
        await window.loadURL(origin + '/?fixture=empty');
        const search = await verifyD2Search(window.webContents);
        await namedButtons(window.webContents, 'D2 deep search ' + theme);
        await settleFixture(window.webContents);
        const name = 'd2-search-' + (theme === 'dark' ? 'night' : 'paper') + '.png';
        await writeFile(join(qaFolder, name), await captureFixture(window, 1000, 650));
        process.stdout.write(JSON.stringify({ theme, search, screenshot: name }) + '\n');
      } finally { window.destroy(); window = undefined; }
    }
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-draft-qa')) {
    state = fixtureData('dark', 'chat');
    nativeTheme.themeSource = 'dark';
    window = makeWindow();
    try {
      await window.loadURL(origin + '/?fixture=chat');
      process.stdout.write('Draft QA: ' + await verifyDraftRetention(window.webContents) + '\n');
    } finally { window.destroy(); window = undefined; }
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-scroll-qa')) {
    for (const theme of ['dark', 'light'] as const) {
      state = fixtureData(theme, 'empty');
      state.threads.unshift(largeChat());
      nativeTheme.themeSource = theme;
      window = makeWindow();
      try {
        window.setContentSize(1000, 650);
        await window.loadURL(origin + '/?fixture=long-chat');
        const result = await verifyJumpToLatest(window.webContents);
        await window.webContents.executeJavaScript("document.querySelector('.thread').scrollTop = 0");
        await waitFor(window.webContents, "Boolean(document.querySelector('[aria-label=\\\"Jump to latest message\\\"]'))");
        await settleFixture(window.webContents);
        const image = await captureFixture(window, 1000, 650);
        const name = 'jump-latest-' + (theme === 'dark' ? 'night' : 'paper') + '.png';
        await writeFile(join(qaFolder, name), image);
        process.stdout.write(JSON.stringify({ theme, ...result, screenshot: name }) + '\\n');
      } finally { window.destroy(); window = undefined; }
    }
    app.quit();
    return;
  }
  if (upgradeFixture) {
    window = makeWindow();
    try {
      const contents = window.webContents;
      await window.loadURL(origin + '/?fixture=whats-new');
      const dialog = "document.querySelector('.whats-new')";
      const ready = dialog + "?.querySelector('.primary') === document.activeElement";
      await waitFor(contents, ready);
      if (process.argv.includes('--orbit-damaged-upgrade')) {
        await waitFor(contents, "Boolean(document.querySelector('.history-notice')) && !" + dialog + "?.querySelector('.whats-new-intro')");
      } else {
        await waitFor(contents, dialog + "?.querySelector('.whats-new-intro')?.textContent === 'Your chats and settings came with you.'");
        await settleFixture(contents);
        const image = await captureFixture(window);
        const folder = resolve(app.getAppPath(), '.cache', 'qa-screenshots');
        await writeFile(join(folder, 'whats-new-' + (state.theme === 'light' ? 'paper' : 'night') + '.png'), image);
      }
      window.setContentSize(1000, 620);
      await waitFor(contents, `(() => {
        const list = document.querySelector('.whats-new ul');
        const button = document.querySelector('.whats-new .primary');
        return innerHeight === 620 && list.scrollHeight > list.clientHeight &&
          button.getBoundingClientRect().bottom < innerHeight;
      })()`);
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      const focused = "!" + dialog + " && document.activeElement === document.querySelector('.composer textarea')";
      await waitFor(contents, focused);
      await contents.executeJavaScript("document.querySelector('.profile-row > button').click()");
      await waitFor(contents, "Boolean(document.querySelector('.whats-new-reopen'))");
      await contents.executeJavaScript("document.querySelector('.whats-new-reopen').click()");
      await waitFor(contents, ready);
      await contents.executeJavaScript(dialog + ".querySelector('.primary').click()");
      await waitFor(contents, focused);
    } finally { window.destroy(); window = undefined; }
    process.stdout.write("What's new focused its button, closed with Esc, reopened in Settings and returned to the composer.\n");
    app.quit();
    return;
  }
  if (historyFixture) {
    window = makeWindow();
    try {
      await window.loadURL(origin + '/?fixture=damaged-history');
      await waitFor(window.webContents, "document.querySelector('.history-notice')?.textContent.includes(\"1 saved chat couldn’t be read\")");
      await waitFor(window.webContents, "['First recovered chat', 'Second recovered chat'].every(title => [...document.querySelectorAll('.chat-history-title')].some(item => item.textContent.includes(title)))");
      if (!openedHistory?.keptCopy) throw new Error('The history copy is missing.');
      await settleFixture(window.webContents);
      const image = await captureFixture(window);
      const folder = resolve(app.getAppPath(), '.cache', 'qa-screenshots');
      await writeFile(join(folder, 'damaged-history-' + (state.theme === 'light' ? 'paper' : 'night') + '.png'), image);
    } finally { window.destroy(); window = undefined; }
    process.stdout.write('Damaged history kept both readable chats and a copy of the old file.\n');
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-polish-access')) {
    const files = await attachmentFixtures(uploads);
    let buttonCount = 0;
    try {
      const audited = captureScreens;
      for (const screen of audited) {
        const isCapture = (captureScreens as readonly string[]).includes(screen);
        state = fixtureData('dark', isCapture ? screen as FixtureScreen : 'empty', files);
        nativeTheme.themeSource = 'dark';
        window = makeWindow();
        try {
          await window.loadURL(origin + '/?fixture=' + screen);
          if (isCapture) await prepareCapture(window.webContents, screen as FixtureScreen, files);
          else await window.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 250))');
          buttonCount += await namedButtons(window.webContents, screen);
          if (screen === 'empty') await checkKeyboard(window.webContents);
          if (screen === 'chat') await checkConversation(window.webContents);
        } finally { window.destroy(); window = undefined; await uploads.close(); }
      }
      state = fixtureData('dark', 'plan-act');
      window = makeWindow();
      try {
        window.setContentSize(800, 600);
        await window.loadURL(origin + '/?fixture=plan-act');
        window.webContents.setZoomFactor(2);
        await checkNarrowApproval(window.webContents);
      } finally { window.destroy(); window = undefined; }
    } finally { await uploads.removeChat([files.image, files.pdf]); }
    process.stdout.write('Named ' + buttonCount + ' rendered buttons across the app. Keyboard focus and 800×600 high contrast at 200% passed.\n');
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-polish-size')) {
    state = fixtureData('dark', 'empty');
    state.threads.unshift(largeChat());
    window = makeWindow();
    try {
      await window.loadURL(origin + '/?fixture=empty');
      process.stdout.write(JSON.stringify(await measureLargeChat(window.webContents)) + '\n');
    } finally { window.destroy(); window = undefined; await uploads.close(); }
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-dictation-probe')) {
    const probe = await dictation.probe();
    process.stdout.write(JSON.stringify(probe) + '\n');
    app.quit();
    return;
  }
  if (process.argv.includes('--orbit-a11y-0.2')) return zoomFixture();
  const destination = resolve(app.getAppPath(), '.cache', 'qa-screenshots');
  await mkdir(destination, { recursive: true });
  const selection = process.argv.find(arg => arg.startsWith('--orbit-capture='))?.slice('--orbit-capture='.length);
  if (selection === 'quick-ask') { await captureQuick(destination); app.quit(); return; }
  if (selection === 'quick-snip') { await captureSnip(destination); app.quit(); return; }
  const available = [...captureScreens, 'chat-zoom150', ...reviewScreens] as const;
  const screens: readonly FixtureScreen[] = selection === 'extended' ? reviewScreens :
    selection ? available.filter(screen => selection.split(',').includes(screen)) :
      process.argv.includes('--orbit-review') ? available : [...captureScreens, 'chat-zoom150'];
  if (!screens.length) throw new Error('Unknown screenshot screen.');
  const files = await attachmentFixtures(uploads);
  try {
    for (const { theme, name: variant, zoom } of variants()) {
      for (const screen of screens) {
        if (screen === 'chat-zoom150' && variant !== 'night') continue;
        const route = captureRoute(screen);
        state = fixtureData(theme, route, files);
        state.zoom = screen === 'continuity-zoom' ? 2 : screen === 'chat-zoom150' ? 1.5 : zoom;
        if (screen === 'budget-paused' || screen === 'resumed') {
          const reply = state.threads[0].messages.at(-1)!;
          if (screen === 'resumed') reply.resumed = true;
          else markBudgetReached(reply, state.threads[0], state.connections[0]);
        }
        // Off also drops the card of the screen before.
        await settingsAgent.set({ on: false });
        if (screen === 'settings-agent-high' || screen === 'settings-agent-auto') state.connections.push({ id: 'fixture-openrouter', kind: 'openrouter', name: 'OpenRouter', url: presets.openrouter.url, model: 'qwen/qwen3-coder', keyMask: '••••' });
        nativeTheme.themeSource = theme === 'midnight' ? 'dark' : theme;
        window = makeWindow();
        try {
          await window.loadURL(origin + '/?fixture=' + route);
          const small = screen === 'continuity-small' || screen === 'continuity-zoom';
          // Offscreen windows can inherit a virtual display's 1024 x 768 fallback on Windows.
          window.setContentSize(small ? 800 : 1280, small ? 600 : 800);
          window.webContents.setZoomFactor(state.zoom);
          await prepareCapture(window.webContents, screen, files);
          if (small) {
            await settleFixture(window.webContents);
            await window.webContents.executeJavaScript("document.querySelector('.continuity').scrollIntoView({block:'center',behavior:'instant'})");
            await settleFixture(window.webContents);
          }
          const image = small ? await captureFixture(window, 800, 600) : await captureFixture(window);
          if (screen === 'compare' && zoom === 1) await verifyComparison(window.webContents, files);
          const name = screen + '-' + variant + '.png';
          await writeFile(join(destination, name), image);
          process.stdout.write(name + '\n');
        } catch (error) {
          process.stderr.write('Screenshot fixture ' + screen + ' failed: '
            + (error instanceof Error ? error.message : 'Unknown fixture error') + '\n');
          throw error;
        } finally {
          window.destroy();
          canvasPreviews.clear();
          await uploads.close();
        }
      }
    }
  } finally {
    await uploads.removeChat([files.image, files.pdf]);
  }
  if (!selection && process.argv.includes('--orbit-review')) await captureQuick(destination);
  app.quit();
}

async function settleFixture(contents: BrowserWindow['webContents']) {
  await contents.executeJavaScript('document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))');
  await new Promise(resolve => setTimeout(resolve, 350));
}

async function captureFixture(browser: BrowserWindow, width = 1280, height = 800) {
  const contents = browser.webContents;
  // Captures are published. Refuse one that shows this PC's home folder, which names the account.
  const page = String(await contents.executeJavaScript('document.documentElement.outerHTML')).toLowerCase();
  if ([homedir(), homedir().replaceAll('\\', '/')].some(value => value.length > 3 && page.includes(value.toLowerCase()))) {
    throw new Error('The fixture shows this PC\'s account, so it was not captured.');
  }
  const png = captureScale === 2
    ? await captureHiDpiFixture(contents, width, height)
    : (await new Promise<import('electron').NativeImage>((accept, reject) => {
      const timeout = setTimeout(() => reject(new Error('Orbit could not paint the fixture.')), 5000);
      contents.once('paint', (_event, _area, frame) => { clearTimeout(timeout); accept(frame); });
      contents.invalidate();
    })).toPNG();
  if (png.length < 24 || png.readUInt32BE(16) !== width * captureScale || png.readUInt32BE(20) !== height * captureScale) {
    const viewport: number[] = await contents.executeJavaScript('[innerWidth, innerHeight, devicePixelRatio]');
    throw new Error('Screenshot pixels ' + png.readUInt32BE(16) + ' by ' + png.readUInt32BE(20) +
      ' did not match ' + width + ' by ' + height + ' at scale ' + captureScale + '. Viewport: ' + viewport.join(', ') + '.');
  }
  return png;
}

async function captureHiDpiFixture(contents: BrowserWindow['webContents'], width: number, height: number) {
  const protocol = contents.debugger;
  const attached = protocol.isAttached();
  if (!attached) protocol.attach();
  try {
    await protocol.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
    await settleFixture(contents);
    const scale: number = await contents.executeJavaScript('devicePixelRatio');
    if (scale !== 2) throw new Error('The fixture did not render at device scale factor 2.');
    const result: { data: string } = await protocol.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true });
    return Buffer.from(result.data, 'base64');
  } finally {
    await protocol.sendCommand('Emulation.clearDeviceMetricsOverride');
    if (!attached) protocol.detach();
  }
}

async function applyWhatsNewDecision(closed = false) {
  if (!openedHistory) return;
  const decision = whatsNewDecision(state.lastSeenVersion, app.getVersion(),
    openedHistory.hadSavedData, openedHistory.sessionOnly, closed);
  whatsNewPending = decision.show;
  if (decision.record) {
    state.lastSeenVersion = decision.record;
    await persist();
  }
}

async function ready() {
  // macOS gives Cmd+C, Cmd+V and Cmd+Q to an app only through its menu.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
  app.setAppUserModelId('io.orcaonmars.orbit.desktop');
  serveAssets();
  await closeSession(app, session.defaultSession);
  if (!fixtureMode) useSystemProxy(session);
  if (!fixtureMode) {
    diagnostics = new DesktopDiagnostics(join(app.getPath('userData'), 'orbit.log'));
    crashes = new CrashReports(join(app.getPath('userData'), 'crash-report.txt'),
      'Orbit ' + app.getVersion() + ', ' + process.platform + ' ' + process.getSystemVersion() + ' ' + process.arch);
    // A dump with no closing line in the log means Orbit itself went down, with no chance to write a report.
    const closed = diagnostics.recent(1).every(line => line.endsWith(' desktop-closed'));
    if (takeDumps(app.getPath('crashDumps')) && !closed && !crashes.pending) crashes.record('main-crashed');
    diagnostics.record('desktop-started');
  }
  const dataPath = app.getPath('userData');
  if ((historyFixture || upgradeFixture) && (!isolatedProfile || !dataPath.startsWith(resolve(app.getAppPath(), '.cache') + '\\'))) {
    throw new Error('The profile fixtures require a disposable profile.');
  }
  const uploadTemp = isolatedProfile ? join(dataPath, 'temporary-uploads') : undefined;
  storage = new Storage(dataPath);
  uploads = new AttachmentStore(dataPath, bytes => {
    const dimensions = uploadImageDimensions(bytes);
    if (!dimensions || Math.max(dimensions.width, dimensions.height) > 4096) throw new Error('Invalid image.');
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) throw new Error('Invalid image.');
    const { width, height } = image.getSize();
    const longest = Math.max(width, height);
    const thumbnail = image.resize(width >= height ? { width: Math.min(240, longest) } : { height: Math.min(240, longest) });
    return { width, height, thumbnail: thumbnail.toJPEG(80) };
  }, uploadTemp);
  openedHistory = !fixtureMode || historyFixture || upgradeFixture ? await storage.loadProfile() : undefined;
  state = openedHistory?.data ?? defaultData();
  setNeverRun(state.neverRun);
  drafts = new ComposerDrafts(state, snapshot => fixtureMode ? Promise.resolve() : storage.writeDrafts(snapshot), error => {
    diagnostics?.record('save-failed');
    if (window && !closingUploads && error instanceof SaveError) offerReload(window, error.message, undefined, 'Close');
  });
  if (!fixtureMode) {
    drafts.restore(await storage.readDrafts());
    await restoreFollowUps(state.threads, drafts, persist, () => storage.draftsReadOnly).catch(() => undefined);
    phoneQueue.watch();
  }
  session.defaultSession.setSpellCheckerEnabled(Boolean(state.spellcheck));
  await applyWhatsNewDecision().catch(() => undefined);
  for (const thread of state.threads) uploads.register(allTurns(thread).flatMap(message => message.attachments ?? []));
  for (const project of state.projects ?? []) uploads.register(project.files);
  if (!fixtureMode) await cleanTemporaryUploads(uploadTemp).catch(() => undefined);
  if (!fixtureMode) {
    try {
      const bounds = JSON.parse(await readFile(join(app.getPath('userData'), 'window.json'), 'utf8')) as { width: number; height: number };
      if (Number.isInteger(bounds.width) && Number.isInteger(bounds.height) && bounds.width >= 800 && bounds.width <= 16384 && bounds.height >= 600 && bounds.height <= 16384) savedBounds = bounds;
    } catch { /* Use default size for a new window. */ }
  }
  nativeTheme.themeSource = state.theme === 'midnight' ? 'dark' : state.theme;
  const manualHistory = new ManualFleetHistory(new ManualFleetHistoryFile(dataPath));
  handleIpc(new LeadDrafts(dataPath, () => Boolean(window?.isFocused()), () => requireFleet().goalReview), manualHistory, nativeLeadProof);
  fleet = new FleetService({
    version: app.getVersion(),
    onNotice: notice => notices.show(notice),
    onAnswered: target => notices.answered(target),
    onChange: () => {
      waiting.show(requireFleet().waiting);
      manualHistory.observe(() => requireFleet().snapshot());
    },
    directory: app.getPath('userData'),
    userData: app.getPath('userData'),
    // Fleet tasks share the chat browser and its guards, and only while web pages are on in Settings.
    pageReader: () => state.browsePages ? readPublicPage : undefined,
    browser: () => state.browsePages ? { open: openPage, act: actOnPage, page: openedPage, close: closePages } : undefined,
    secrets: {
      store: (id, secret, binding) => storage.storeKey(id, secret, binding),
      read: (id, binding) => storage.key(id, binding),
      forget: id => storage.forgetKey(id),
    },
    // The fleet reads a Settings key at the start of each turn, so a key changed or removed in Settings applies at once.
    savedKeys: settingsKeys(() => state.connections, (id, binding) => storage.key(id, binding)),
    onError: () => diagnostics?.record('fleet-failed'),
    picture: bytes => {
      const unreadable = 'Orbit can’t read this screenshot. Send a PNG or JPEG.';
      const size = uploadImageDimensions(bytes);
      if (!size || Math.max(size.width, size.height) > 8192 || size.width * size.height > 40_000_000) throw new Error(unreadable);
      const image = nativeImage.createFromBuffer(bytes);
      if (image.isEmpty()) throw new Error(unreadable);
      const { width, height } = image.getSize();
      // Drawn again, so a location or other hidden detail in the file stays here.
      return (Math.max(width, height) > 1568 ? image.resize(width >= height ? { width: 1568 } : { height: 1568 }) : image).toJPEG(85);
    },
  });
  mcp = new McpRegistry(app.getPath('userData'), createMcpClient, new McpOAuth({
    store: storage,
    openBrowser: async url => {
      if (!safeEndpoint(url)) throw new Error('The sign-in address is not safe to open.');
      await openWebPage(url);
    },
  }));
  const tasks = fleet;
  github = new GithubWorks({ directory: app.getPath('userData'),
    workers: { start: async input => (await tasks.createPullTask(input)).id, task: id => tasks.snapshot().tasks.find(task => task.id === id),
      resume: id => tasks.control(id, 'resume'), stop: id => tasks.control(id, 'stop'), end: id => tasks.finishCopy(id, 'discard') },
    onError: () => diagnostics?.record('fleet-failed'),
    allowed: scope => { if (trustOf(state.folderTrust, scope) === 'read-only') throw new Error('This folder is read-only in Orbit. Change that on the PC first.'); } });
  if (!fixtureMode) await github.load();
  if (fixtureMode) fleet.useFixture(fleetFixture(Date.now()));
  if (!fixtureMode) await fleet.start().catch(() => diagnostics?.record('fleet-failed'));
  waiting.show(fleet.waiting);
  if (!fixtureMode && !fleetLeadNativeProof) {
    if (process.platform === 'linux') void startLinuxBridge(false);
    else await startBridge().catch(() => undefined);
  }
  if (fixtureMode) await screenshots();
  else {
    window = makeWindow();
    window.once('closed', () => { window = undefined; quickWindow.close(); companion.close(); app.quit(); });
    if (process.platform === 'win32') state.driveLauncher = (await driveLauncher.apply(launcherOptions(state.driveLauncher))).options;
    const options = state.quickAsk ?? quickDefault;
    if (!quickHotkey.apply(options)) {
      state.quickAsk = { ...options, enabled: false };
      quickNotice = quickConflict;
      await persist().catch(() => undefined);
    }
    const snip = snipOptions(state.quickAsk ?? quickDefault);
    if (!snipHotkey.apply(snip)) {
      state.quickAsk = { ...(state.quickAsk ?? quickDefault), snip: false };
      quickNotice = snipConflict(snip.key);
      await persist().catch(() => undefined);
    }
    updatable = isolatedProfile ? Promise.resolve(false)
      : installedBuild(packaged, process.platform, process.execPath, process.env.LOCALAPPDATA);
    void updatable.then(known => { updatesItself = known; });
    // The saved accent, so the opening screen never shows another one first.
    await window.loadURL(origin + '/?accent=' + state.accent);
    if (storage.draftsReadOnly && !storage.sessionOnly) {
      offerReload(window, 'Orbit couldn’t open saved drafts. Copy any new drafts before closing Orbit, then try again.', undefined, 'Close');
    }
    if (state.zoom && zoomLevels.includes(state.zoom)) window.webContents.setZoomFactor(state.zoom);
    void recoverChats().catch(() => undefined);
    if (!isolatedProfile) await offerCrashReport().catch(() => undefined);
    if (await updatable) {
      if (state.checkUpdates) await updates.set(true);
      else await askAboutUpdates(state, !storage.sessionOnly, askUpdateQuestion, saveUpdateChoice).catch(() => undefined);
    }
  }
}

/** Saved before it takes effect: a yes that could not be saved starts nothing. A no stops the checks either way. */
async function saveUpdateChoice(value: boolean) {
  const before = state.checkUpdates;
  state.checkUpdates = value;
  if (!value) await updates.set(false);
  try { await persist(); }
  catch (error) { state.checkUpdates = before; throw error; }
  if (value) await updates.set(true);
  if (window && !window.isDestroyed()) window.webContents.send('orbit:checkUpdatesChanged', value);
}

/** Shows the whole report. Both ways of sending open another app, where the owner can still change or drop it. */
async function offerCrashReport() {
  const report = crashes?.pending;
  if (!report || !window || window.isDestroyed()) return;
  const { response } = await dialog.showMessageBox(window, {
    type: 'question', title: 'Orbit', message: nativeText('Orbit had a problem last time. Send a report?'),
    detail: nativeText('It says what failed and where in the app, and nothing from your chats, files or keys. You can read and change it before it is sent. GitHub issues are public.') + '\n\n' + report.slice(0, 900),
    buttons: [nativeText('Don’t send'), nativeText('Report on GitHub'), nativeText('Send by email')], defaultId: 0, cancelId: 0, noLink: true,
  });
  if (response === 1) await openWebPage(crashIssueAddress(report));
  else if (response === 2) await openCrashMail(report);
  crashes?.clear();
}

async function askUpdateQuestion() {
  if (!window || window.isDestroyed()) return -1;
  // The first button is the one Enter presses, so it is the one that contacts nobody.
  const { response } = await dialog.showMessageBox(window, {
    type: 'question', title: 'Orbit', message: nativeText('Should Orbit check for updates?'),
    detail: nativeText('Orbit would ask GitHub for a newer release at each start and every four hours, and download it. GitHub sees your IP address. Nothing is installed until you choose to restart. You can change this in Settings.'),
    buttons: [nativeText('Don’t check'), nativeText('Check for updates')], defaultId: 0, cancelId: 2, noLink: true,
  });
  return response;
}

const shownProblems = new Map<string, number>();

/** Shows a calm message with a reload offer instead of leaving a blank or frozen window. Each message shows at most once a minute. */
function offerReload(target: BrowserWindow, message: string, reload: string | undefined, dismiss: string) {
  if (fixtureMode || target.isDestroyed()) return;
  const now = Date.now();
  if (now - (shownProblems.get(message) ?? 0) < 60_000) return;
  shownProblems.set(message, now);
  const buttons = (reload ? [reload, dismiss] : [dismiss]).map(label => nativeText(label));
  void dialog.showMessageBox(target, { type: 'warning', title: 'Orbit', message: nativeText(message), buttons, defaultId: dismiss === 'Wait' ? 1 : 0,
    cancelId: buttons.length - 1, noLink: true })
    .then(({ response }) => {
      if (target.isDestroyed()) return;
      if (reload && response === 0) target.webContents.reload();
      else if (dismiss === 'Close') target.close();
    }).catch(() => undefined);
}

function mainFailure(event: DiagnosticEvent, reason?: unknown) {
  // persist() already counted a failed save.
  if (!(reason instanceof SaveError)) { diagnostics?.record(event); crashes?.record(event, reason); }
  // Once the window is up, a stray error should not close Orbit and lose what is on screen.
  if (event !== 'startup-failed' && window && !window.isDestroyed() && !fixtureMode) {
    if (reason instanceof SaveError) offerReload(window, reason.message, undefined, 'Close');
    else offerReload(window, mainProblemMessage, 'Reload', 'Keep working');
    return;
  }
  if (fixtureMode) process.stderr.write('Orbit could not complete the screenshot fixture.\n');
  else process.stderr.write('Orbit could not start. Details are in ' + join(app.getPath('userData'), 'orbit.log') + '.\n');
  app.exit(1);
}

const headless = fixtureMode ? undefined : parseHeadlessArgs(process.argv);
if (headless) {
  // A headless run opens no window and takes no single-instance lock, so it works while Orbit is open.
  if ('error' in headless) {
    process.stderr.write(headless.error + '\n');
    app.exit(1);
  } else {
    void app.whenReady().then(async () => {
      useSystemProxy(session);
      const keys = new Storage(app.getPath('userData'));
      // Read-only: a headless run never rewrites the profile, even while the window has it open.
      const connections = await keys.savedConnections();
      setNeverRun(await keys.savedNeverRun());
      const pageReader = headless.readPage && await keys.savedBrowsing() ? readPublicPage : undefined;
      return runHeadless(headless, {
        userData: app.getPath('userData'),
        makeFleet: directory => new FleetService({ directory, userData: app.getPath('userData'), pageReader: () => pageReader, secrets: {
          store: async () => { throw new Error('Add keys in the Orbit window.'); },
          read: (id, binding) => keys.key(id, binding),
          forget: async () => undefined,
        }, savedKeys: settingsKeys(() => connections, (id, binding) => keys.key(id, binding)) }),
        write: text => { process.stdout.write(text); },
        error: text => { process.stderr.write(text); },
      });
    }).then(code => app.exit(code), () => app.exit(1));
  }
} else if (!fixtureMode && !app.requestSingleInstanceLock()) {
  process.stderr.write('Orbit is already open for this profile. Close that window, or start again with --user-data-dir=<an absolute folder> for a separate profile.\n');
  app.exit(1);
} else {
  // Dumps stay on this PC and are deleted at the next start.
  if (!fixtureMode) crashReporter.start({ uploadToServer: false });
  app.on('will-quit', () => diagnostics?.record('desktop-closed'));
  process.on('uncaughtException', error => mainFailure('main-uncaught', error));
  process.on('unhandledRejection', reason => mainFailure('main-rejected', reason));
  app.on('child-process-gone', () => diagnostics?.record('child-process-exited'));
  app.on('second-instance', () => { if (window?.isMinimized()) window.restore(); window?.focus(); });
  app.on('window-all-closed', () => { if (!fixtureMode) app.quit(); });
  let readyToQuit = false;
  app.on('before-quit', event => {
    // The main window's closed event and window-all-closed can both request
    // quit. Only the quit after the last atomic writes may pass through.
    if (readyToQuit) return;
    if (closingUploads) { event.preventDefault(); return; }
    closingUploads = true;
    disableDrive();
    closeAllPages();
    dictation.close();
    stopCli();
    cancelOllamaPull();
    updates.dispose();
    mcp?.dispose();
    for (const command of commands.values()) command.abort();
    void bridge?.close().catch(() => undefined);
    quickHotkey.close();
    driveLauncher.close();
    quickWindow.close();
    companion.close();
    // Startup never reached storage, so there is nothing to flush. A cancelled quit must not block the next one.
    if (!uploads) { readyToQuit = true; return; }
    event.preventDefault();
    canvasPreviews.clear();
    for (const stream of streams.values()) stream.abort(closingReply);
    // A snip that was never sent is not part of any chat, so its image must not stay behind.
    snipping?.abort();
    void Promise.allSettled([dropSnip(), Promise.resolve(finishRemoval()).then(() => drafts?.flush()), openedHistory && Promise.allSettled([persist(), storage.flush()]), ...uploadJobs, temporaryClosing, github?.dispose() ?? Promise.resolve(), fleet?.dispose() ?? Promise.resolve()]).then(() => uploads.close())
      .catch(() => undefined).finally(() => { readyToQuit = true; app.quit(); });
  });
  void app.whenReady().then(ready).catch(error => {
    if (fixtureMode && error instanceof Error) process.stderr.write('Fixture check: ' + error.message + '\n');
    mainFailure('startup-failed', error);
  });
}
