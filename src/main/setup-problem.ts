import { fileErrorMessage, reachErrorMessage } from '../friendly-error';
import type { SetupErrorKey, SetupFailure } from '../shared';

/** What setup, model tests, Ollama and phone pairing can answer, with {0} for a name, an address or a number. */
export const setupEnglish = {
  'setup.invalidInput': 'Invalid input.',
  'setup.failed': 'Pagoda could not complete this operation. Try again.',
  'setup.chooseServer': 'Choose LM Studio or Ollama.',
  'setup.addressNotSecure': 'Use HTTPS for remote providers or a local loopback address.',
  'setup.keyNeeded': 'Enter your {0} API key.',
  'setup.planNeedsNoKey': 'Use ChatGPT sign-in instead of a key.',
  'setup.modelToSave': 'Select or enter a model to save.',
  'setup.modelToTest': 'Choose a model before running the test.',
  'setup.serverSilent': 'Nothing is listening at {0}. Is your model server running?',
  'setup.serverUnavailable': 'The model server is unavailable ({0}).',
  'setup.serverRejected': 'The server rejected the request ({0}).',
  'setup.notAModelList': 'The server did not return an OpenAI-compatible model list.',
  'setup.localListUnreadable': 'The local server returned an unreadable model list. Check that the selected server is running.',
  'setup.noText': 'The model returned no text. Choose a chat model and try again.',
  'setup.streamInvalid': 'The server sent an invalid streaming response.',
  'setup.streamError': 'The server reported an error during streaming.',
  'setup.streamEnded': 'The stream ended before the model finished.',
  'setup.replyUnreadable': 'The model sent a reply Pagoda couldn’t read. Check the server and try again.',
  // With the address in {0}, when a model list was asked for.
  'setup.reachTimeout': '{0} took too long to respond. Try again in a moment.',
  'setup.reachOffline': 'Pagoda couldn’t reach {0}. Check your connection and try again.',
  'setup.reachRefused': 'Nothing answered at {0}. If it runs on this PC, start it, then try again.',
  'setup.reachDropped': 'The connection to {0} dropped. Try again.',
  'setup.reachName': 'Pagoda couldn’t find {0}. Check your connection and the address in Settings > Models.',
  'setup.reachProxy': 'A proxy on your network blocked the connection to {0}. Check your proxy settings, then try again.',
  'setup.reachExpired': 'Pagoda couldn’t make a secure connection to {0} because its certificate has expired. Check the address in Settings > Models.',
  'setup.reachUntrusted': 'Pagoda couldn’t make a secure connection to {0} because its certificate isn’t trusted. Check the address in Settings > Models, or your network’s certificate.',
  'setup.stopped': 'Stopped.',
  'setup.credentialUnreadable': 'Pagoda could not open this saved credential.',
  'setup.credentialLocked': 'Your system could not unlock this saved credential.',
  'setup.credentialUnprotected': 'Your system could not protect this credential. Unlock the system key store or choose a model that needs no key.',
  'setup.saveFailed': 'Your latest changes weren’t saved. Keep Pagoda open. It saves again with your next change.',
  'setup.saveDiskFull': 'Your latest changes weren’t saved because the disk is full. Free up some space. Keep Pagoda open. It saves again with your next change.',
  'setup.saveNotAllowed': 'Your latest changes weren’t saved because Pagoda can’t write to its data folder. Check its permissions. Keep Pagoda open. It saves again with your next change.',
  'setup.saveInUse': 'Your latest changes weren’t saved because another app, such as a backup tool, is using Pagoda’s files. Keep Pagoda open. It saves again with your next change.',
  'setup.fileDiskFull': 'There isn’t enough free disk space. Free up some space, then try again.',
  'setup.fileNotAllowed': 'Pagoda doesn’t have permission to open the file. Check its permissions or choose another location.',
  'setup.fileInUse': 'The file is in use by another app. Close it there, then try again.',
  'setup.ollamaNotStarted': 'Pagoda couldn’t start Ollama. Open Ollama yourself, then try again.',
  'setup.ollamaBusy': 'An Ollama download is already in progress.',
  'setup.ollamaFailed': 'Ollama couldn’t download the model. Check your connection and free disk space, then try again.',
  'setup.ollamaIncomplete': 'Ollama didn’t finish the download. Try again to resume.',
  'setup.ollamaCanceled': 'Download canceled.',
  'setup.cliMissing': 'Install the Codex CLI and restart Pagoda, then sign in from Settings.',
  'setup.cliSignIn': 'Sign in with ChatGPT in Settings before using this model.',
  'setup.cliSignInUnfinished': 'Sign-in did not finish. Try again, or run codex login in a terminal.',
  'setup.cliModel': 'Enter a valid model ID, or use default.',
  'setup.cliFailed': 'The Codex CLI could not finish this reply. Check your sign-in, model and plan limits.',
  'setup.cliUnreadable': 'The Codex CLI sent an unreadable reply. Update the CLI and try again.',
  'setup.cliTools': 'The CLI tried to use its own tools. Only Pagoda tool proposals are supported.',
  'setup.cliEnded': 'The CLI stream ended before the reply finished.',
  'setup.phoneOff': 'Turn on phone access first.',
  'setup.phoneOnPc': 'Do this in Pagoda on the PC.',
  'setup.phonePort': 'Choose a port from 1024 to 65535.',
  'setup.phonePortUsed': 'Another app is using port {0}, which Pagoda uses for phones. Close that app, then turn phone access off and on again.',
  'setup.phonePortBlocked': 'Pagoda isn’t allowed to use port {0}. Check your firewall or security software, then turn phone access off and on again.',
  'setup.phoneNoNetwork': 'This PC has no network connection. Connect to Wi-Fi or Ethernet, then turn phone access off and on again.',
  'setup.phonePortFailed': 'Pagoda could not open the phone port. Turn phone access off and on again.',
  'setup.phoneSettingsUnreadable': 'Pagoda could not read the phone settings, so it left them alone. Restart Pagoda to try again.',
  'setup.phoneKeyUnreadable': 'Pagoda could not open the phone key, so it left your paired phones alone. Restart Pagoda to try again. If this keeps happening, delete credential-phone-identity.bin from the Pagoda data folder and pair again.',
  'setup.folderAllowed': 'This folder is already allowed.',
  'setup.folderLimit': 'Allow at most 20 folders.',
  'setup.folderNotLocal': 'Choose a local workspace folder.',
  'setup.folderFailed': 'Pagoda could not open the workspace folder.',
} satisfies Record<SetupErrorKey, string>;

const plain = (text: string) => text.replace(/[‘’]/g, "'");
const patterns = Object.entries(setupEnglish).map(([key, english]) => ({
  errorKey: key as SetupErrorKey,
  match: new RegExp('^' + plain(english).split('{0}').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.{1,200})') + '$'),
}));

/** The key of a sentence above, or nothing for what a model server said itself, which stays as it is. */
export function setupKey(error: string): Omit<SetupFailure, 'ok' | 'error'> {
  for (const { errorKey, match } of patterns) {
    const found = plain(error).match(match);
    if (found) return { errorKey, ...(found.length > 1 ? { errorArgs: found.slice(1) } : {}) };
  }
  return {};
}

const channels = new Set(['saveConnection', 'models', 'codexStatus', 'codexLogin', 'ollamaStatus', 'ollamaStart', 'ollamaPull', 'probeLocal',
  'testConnection', 'dismissSetup', 'phoneStatus', 'phoneSettings', 'phonePair', 'phoneCheck', 'phoneCancelPair', 'phoneRevoke',
  'phoneAddFolder', 'phoneRemoveFolder']);

/** Only setup, model tests and the Phone page receive these keys; other IPC failures keep their existing shape. */
export function setupFailure(channel: string, error: unknown): SetupFailure | undefined {
  if (!channels.has(channel)) return;
  const message = error instanceof Error && !('code' in error) ? error.message
    : reachErrorMessage(error) ?? fileErrorMessage(error) ?? setupEnglish['setup.failed'];
  return { ok: false, error: message, ...setupKey(message) };
}
