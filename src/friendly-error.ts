/** Where people fix a model connection. Matches the heading in the Settings view. */
export const connectionSettings = 'Settings > Model connection';

/** A model that only takes text was sent an image. */
export const noImagesMessage = 'This model can’t read images.';
export const cantReadImages = (error: string) => /^This model can['’]t read images\./.test(error);

export type FriendlyError = {
  /** A short, calm sentence that says what happened and what to do next. */
  message: string;
  /** The original text, kept for a tooltip when the friendly message replaced it. */
  detail?: string;
};

const networkCodes: Record<string, (name: string, title: string) => string> = {
  ECONNREFUSED: name => `Nothing answered at ${name}. If it runs on this PC, start it, then try again.`,
  ECONNRESET: name => `The connection to ${name} dropped. Try again.`,
  EPIPE: name => `The connection to ${name} dropped. Try again.`,
  ETIMEDOUT: (_name, title) => `${title} took too long to respond. Try again in a moment.`,
  UND_ERR_CONNECT_TIMEOUT: (_name, title) => `${title} took too long to respond. Try again in a moment.`,
  UND_ERR_HEADERS_TIMEOUT: (_name, title) => `${title} took too long to respond. Try again in a moment.`,
  ENOTFOUND: name => `Orbit couldn’t find ${name}. Check your connection and the address in ${connectionSettings}.`,
  EAI_AGAIN: name => `Orbit couldn’t reach ${name}. Check your connection and try again.`,
  ENETUNREACH: name => `Orbit couldn’t reach ${name}. Check your connection and try again.`,
  EHOSTUNREACH: name => `Orbit couldn’t reach ${name}. Check your connection and try again.`,
  CERT_HAS_EXPIRED: name => `Orbit couldn’t make a secure connection to ${name} because its certificate has expired. Check the address in ${connectionSettings}.`,
};

const certificateCodes = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'CERT_NOT_YET_VALID', 'CERT_UNTRUSTED', 'CERT_REJECTED',
  'CERT_SIGNATURE_FAILURE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_SSL_WRONG_VERSION_NUMBER', 'EPROTO']);

/** Chromium's net error names, as Electron's net module reports them, mapped to Node's codes. */
const chromiumCodes: Record<string, string> = {
  CONNECTION_REFUSED: 'ECONNREFUSED', CONNECTION_RESET: 'ECONNRESET', CONNECTION_CLOSED: 'ECONNRESET',
  NAME_NOT_RESOLVED: 'ENOTFOUND', NAME_RESOLUTION_FAILED: 'ENOTFOUND', INTERNET_DISCONNECTED: 'ENETUNREACH',
  ADDRESS_UNREACHABLE: 'EHOSTUNREACH', CONNECTION_TIMED_OUT: 'ETIMEDOUT', TIMED_OUT: 'ETIMEDOUT',
  CERT_DATE_INVALID: 'CERT_HAS_EXPIRED', CERT_AUTHORITY_INVALID: 'CERT_UNTRUSTED', CERT_COMMON_NAME_INVALID: 'CERT_UNTRUSTED',
};

/** The low-level code behind a failed request, read from the error, its causes or a net:: name in its text. */
function reachCode(error: unknown): string | undefined {
  const code = codeOf(error);
  if (code) return code;
  for (let current = error, depth = 0; current && depth < 4; depth += 1) {
    const net = textOf(current).match(/\bnet::ERR_([A-Z_]+)/)?.[1];
    if (net) return chromiumCodes[net] ?? 'ERR_' + net;
    const named = textOf(current).match(/\b(ECONN[A-Z]+|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|CERT_[A-Z_]+|UNABLE_TO_[A-Z_]+|[A-Z_]*SELF_SIGNED[A-Z_]*)\b/)?.[1];
    if (named) return named;
    current = current && typeof current === 'object' ? (current as { cause?: unknown }).cause : undefined;
  }
  return undefined;
}

/** A connection that was never made, so no service can have received or counted the request. */
export function neverReached(error: unknown): boolean {
  const code = reachCode(error);
  return proxyFailure(error, code) || certificateFailure(code)
    || /^(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT|CERT_HAS_EXPIRED)$/.test(code ?? '');
}

/** Untrusted certificates. An expired one has its own message. */
const certificateFailure = (code?: string) => Boolean(code && (certificateCodes.has(code)
  || /^(?:ERR_)?CERT_|SELF_SIGNED|^UNABLE_TO_VERIFY|^ERR_SSL|^ERR_TLS/.test(code)) && code !== 'CERT_HAS_EXPIRED');

function proxyFailure(error: unknown, code: string | undefined): boolean {
  if (code && /PROXY|TUNNEL/.test(code)) return true;
  for (let current = error, depth = 0; current && depth < 4; depth += 1) {
    if (/\bproxy\b|\b407\b|\btunnel(?:ing)?\b/i.test(textOf(current))) return true;
    const status = current && typeof current === 'object' ? (current as { statusCode?: unknown }).statusCode : undefined;
    if (status === 407) return true;
    current = current && typeof current === 'object' ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}

/**
 * A specific message for a request that never got an answer: a proxy, a certificate, a refused
 * connection, a name that didn't resolve, a timeout or a dropped connection. Undefined when the
 * error says nothing about why, so the caller can fall back to its general line.
 */
export function reachErrorMessage(error: unknown, name = 'the model server'): string | undefined {
  const title = name.charAt(0).toUpperCase() + name.slice(1);
  const code = reachCode(error);
  if (proxyFailure(error, code)) {
    return `A proxy on your network blocked the connection to ${name}. Check your proxy settings, then try again.`;
  }
  if (certificateFailure(code)) {
    return `Orbit couldn’t make a secure connection to ${name} because its certificate isn’t trusted. Check the address in ${connectionSettings}, and if your network inspects traffic, its certificate.`;
  }
  return code ? networkCodes[code]?.(name, title) : undefined;
}

/** A calm line for a reply whose connection ended before it finished. The words that arrived stay above it. */
export const replyCutOffMessage = 'The reply was cut off before it finished. Choose Try again for a full reply.';

const fileCodes: Record<string, (thing: string, title: string) => string> = {
  ENOENT: thing => `Orbit can’t find ${thing}. It may have been moved, renamed or deleted. Choose it again.`,
  ENOTDIR: thing => `Orbit can’t find ${thing}. It may have been moved, renamed or deleted. Choose it again.`,
  EACCES: thing => `Orbit doesn’t have permission to open ${thing}. Check its permissions or choose another location.`,
  EPERM: thing => `Orbit doesn’t have permission to open ${thing}. Check its permissions or choose another location.`,
  EBUSY: (_thing, title) => `${title} is in use by another app. Close it there, then try again.`,
  ELOCKED: (_thing, title) => `${title} is in use by another app. Close it there, then try again.`,
  EISDIR: (_thing, title) => `${title} is a folder. Choose a file instead.`,
  EROFS: (_thing, title) => `${title} is on a read-only drive. Choose another location.`,
  ENOSPC: () => "There isn’t enough free disk space. Free up some space, then try again.",
  EMFILE: () => 'Too many files are open right now. Close some apps, then try again.',
  ENFILE: () => 'Too many files are open right now. Close some apps, then try again.',
};

/** Capitalizes "the file" for the start of a sentence but leaves a file name such as report.pdf alone. */
const capitalize = (text: string) => /^(?:the|this)\s/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;

/**
 * A calm message for a file system error such as ENOENT or EACCES, or undefined for any other error.
 * It names the thing, never the path, so no part of the user's folders lands in the headline.
 */
export function fileErrorMessage(error: unknown, thing = 'the file'): string | undefined {
  const code = codeOf(error) ?? textOf(error).match(/\b(E[A-Z]{3,})\b/)?.[1];
  return code ? fileCodes[code]?.(thing, capitalize(thing)) : undefined;
}

/**
 * A calm message when the renderer cannot read a file someone picked or dropped.
 * Browsers report a moved file as NotFoundError and a locked or forbidden one as NotReadableError.
 */
export function pickedFileMessage(error: unknown, file: string): string | undefined {
  const kind = error && typeof error === 'object' ? (error as { name?: unknown }).name : undefined;
  if (kind === 'NotFoundError') return `${file} was moved or deleted before Orbit could read it. Find it and add it again.`;
  if (kind === 'NotReadableError' || kind === 'SecurityError') {
    return `Orbit can’t open ${file}. It may be open in another app or need permission. Close it there, then add it again.`;
  }
  return fileErrorMessage(error, file);
}

/** A calm message when the phone port cannot open. */
export function portErrorMessage(error: unknown, port: number): string {
  const code = codeOf(error);
  if (code === 'EADDRINUSE') return `Another app is using port ${port}, which Orbit uses for phones. Close that app, then turn phone access off and on again.`;
  if (code === 'EACCES' || code === 'EPERM') return `Orbit isn’t allowed to use port ${port}. Check your firewall or security software, then turn phone access off and on again.`;
  if (code === 'EADDRNOTAVAIL' || code === 'ENETDOWN' || code === 'ENETUNREACH') {
    return 'This PC has no network connection. Connect to Wi-Fi or Ethernet, then turn phone access off and on again.';
  }
  return 'Orbit could not open the phone port. Turn phone access off and on again.';
}

export type McpFailure = 'missing' | 'denied' | 'start' | 'stopped' | 'input' | 'timeout' | 'unreadable' | 'too-much' | 'tool'
  | 'http-refused' | 'http-not-found' | 'http-status' | 'http-session' | 'http-timeout' | 'http-unreachable' | 'http-unreadable'
  | 'http-sign-in' | 'http-signed-out';

/** A calm message for an MCP server that failed, naming the server and what to check. */
export function mcpErrorMessage(server: string, failure: McpFailure): string {
  switch (failure) {
    case 'missing': return `${server} couldn’t start because its program wasn’t found. Check the command in mcp.json, and that the program is installed.`;
    case 'denied': return `${server} couldn’t start because Orbit isn’t allowed to run its program. Check the command in mcp.json and its permissions.`;
    case 'start': return `${server} couldn’t start. Check its command and arguments in mcp.json, then choose Check again.`;
    case 'stopped': return `${server} stopped unexpectedly. Check its command and settings in mcp.json, then choose Check again.`;
    case 'input': return `${server} stopped accepting requests. Choose Check in Settings to start it again.`;
    case 'timeout': return `${server} did not answer in time. Make sure it starts on its own without asking for input, then try again.`;
    case 'unreadable': return `${server} sent replies Orbit could not read. Check that the command starts an MCP server that speaks JSON on standard output.`;
    case 'too-much': return `${server} sent too much data at once. Check the server’s settings, then try again.`;
    case 'tool': return `${server} could not complete this request. Check the tool’s input or the server’s own settings, then try again.`;
    case 'http-refused': return `${server} turned down the request. Check its headers in mcp.json, such as the API key or token.`;
    case 'http-sign-in': return `${server} needs you to sign in. Choose Sign in in Settings, then approve Orbit in your browser.`;
    case 'http-signed-out': return `${server} no longer accepts Orbit’s sign-in. Choose Sign in in Settings to sign in again.`;
    case 'http-not-found': return `${server} has no MCP server at that address. Check its URL in mcp.json.`;
    case 'http-status': return `${server} could not answer right now. Try again later, or check that the server is running.`;
    case 'http-session': return `${server} ended the session. Choose Check in Settings to start a new one.`;
    case 'http-timeout': return `${server} did not answer in time. Check that the server is running and its URL in mcp.json is right, then try again.`;
    case 'http-unreachable': return `Orbit couldn’t reach ${server}. Check your connection and its URL in mcp.json.`;
    case 'http-unreadable': return `${server} sent a response Orbit could not read. Check that its URL in mcp.json points to an MCP server that uses Streamable HTTP.`;
  }
}

/** A friendly sentence for an HTTP status from a model provider. */
export function statusMessage(status: number, name = 'The model server'): string {
  if (status === 401 || status === 403) return `${name} turned down the API key. Check it in ${connectionSettings}.`;
  if (status === 402) return `${name} says this key is out of credit. Add credit with the provider or use another key.`;
  if (status === 404) return `Couldn’t find the model server at that address. Check the address and model in ${connectionSettings}.`;
  if (status === 408 || status === 504) return `${name} took too long to respond. Try again in a moment.`;
  if (status === 429) return `${name} says you’ve hit a limit. Wait a minute, then try again.`;
  if (status >= 500) return `${name} is unavailable right now. Try again later.`;
  return `${name} rejected the request. Check the model in ${connectionSettings}.`;
}

function codeOf(error: unknown): string | undefined {
  for (let current = error, depth = 0; current && typeof current === 'object' && depth < 4; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && code) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

function statusOf(error: unknown): number | undefined {
  const status = error && typeof error === 'object' ? (error as { status?: unknown }).status : undefined;
  return typeof status === 'number' && status >= 400 && status < 600 ? status : undefined;
}

function textOf(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  const message = error && typeof error === 'object' ? (error as { message?: unknown }).message : undefined;
  return typeof message === 'string' ? message : '';
}

/** A friendly message for a low-level network failure such as ECONNREFUSED, or undefined for any other error. */
export function networkErrorMessage(error: unknown, name = 'the model server'): string | undefined {
  const code = codeOf(error);
  const byCode = code ? networkCodes[code] : undefined;
  return byCode?.(name, name.charAt(0).toUpperCase() + name.slice(1));
}

/**
 * Turns a raw error, status code or message into a short message people can act on.
 * Messages Orbit already wrote for people pass through unchanged.
 */
export function friendlyError(error: unknown, name = 'the model server'): FriendlyError {
  const title = name.charAt(0).toUpperCase() + name.slice(1);
  const raw = textOf(error).trim();
  const detail = raw || undefined;
  const status = typeof error === 'number' ? error : statusOf(error);
  // A status with a bare or technical message gets a written one; a message Orbit already wrote stays.
  if (status !== undefined && (!raw || raw.includes(String(status)))) return { message: statusMessage(status, title), detail };
  const code = codeOf(error) ?? raw.match(/\b(E[A-Z]{3,}|UND_ERR_[A-Z_]+|CERT_HAS_EXPIRED)\b/)?.[1];
  const byCode = code ? networkCodes[code] : undefined;
  if (byCode) return { message: byCode(name, title), detail };
  const reach = typeof error === 'object' && error !== null && reachCode(error) ? reachErrorMessage(error, name) : undefined;
  if (reach) return { message: reach, detail };
  const byFile = code ? fileCodes[code] : undefined;
  if (byFile) return { message: byFile('the file', 'The file'), detail };
  if (code === 'EADDRINUSE') return { message: 'Another app is using the port Orbit needs. Close that app, then try again.', detail };
  if (/\b(?:AbortError|TimeoutError)\b|timed? ?out\b/i.test(raw)) {
    return { message: `${title} took too long to respond. Try again in a moment.`, detail };
  }
  if (/^(?:fetch failed|failed to fetch|network ?error|load failed|socket hang up)\.?$/i.test(raw)) {
    return { message: `Orbit couldn’t reach ${name}. Check your connection and try again.`, detail };
  }
  if (/\b(?:insufficient_quota|quota exceeded|exceeded your current quota|credit balance is too low|out of credits?|payment required)\b/i.test(raw)) {
    return { message: statusMessage(402, title), detail };
  }
  if (/\b(?:rate[ _-]?limit(?:ed)?|too many requests)\b/i.test(raw)) return { message: statusMessage(429, title), detail };
  const httpStatus = raw.match(/\b(?:status|HTTP)\s*:?\s*(4\d\d|5\d\d)\b/i)?.[1];
  if (httpStatus) return { message: statusMessage(Number(httpStatus), title), detail };
  if (!raw || /^\s*at\s|\n\s+at\s/.test(raw) || raw.length > 400) {
    return { message: 'Something went wrong. Try again, and if it keeps happening, check the details.', detail };
  }
  return { message: raw };
}

/**
 * A calm message when Orbit cannot get the files ready for a rewind. Nothing has changed at that
 * point, so it says so. It never names a path.
 */
export function rewindErrorMessage(error: unknown): string {
  const code = codeOf(error) ?? textOf(error).match(/\b(E[A-Z]{3,})\b/)?.[1];
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return "Orbit couldn’t rewind the files because it isn’t allowed to change some of them. Nothing was changed. Check the task folder’s permissions, then try again.";
  }
  if (code === 'EBUSY' || code === 'ELOCKED') return "Orbit couldn’t rewind the files because one is open in another app. Nothing was changed. Close it there, then try again.";
  if (code === 'ENOSPC') return "Orbit couldn’t rewind the files because the disk is full. Nothing was changed. Free up some space, then try again.";
  if (/^A file changed since review\./.test(textOf(error))) return rewindEdited;
  return "Orbit couldn’t rewind the files. Nothing was changed. Try again.";
}

/** Older files would replace work that isn't Orbit's, so it leaves them and the window offers a branch. */
export const rewindEdited = 'A file was changed after Orbit’s last edit, so the files were left as they are. Nothing was changed.';
export function rewindCommitted(files: readonly string[]): string {
  const [first] = files;
  return files.length === 1 ? `${first} is in a newer commit, so the files were left as they are. Nothing was changed.`
    : `${files.length} files are in newer commits, so the files were left as they are. Nothing was changed.`;
}

export type HookFailure = 'timeout' | 'exit' | 'missing' | 'output';

/** A calm message for a project hook that failed, saying the step was stopped and where to look. */
export function hookErrorMessage(failure: HookFailure, timeoutMs?: number): string {
  switch (failure) {
    case 'timeout': {
      const seconds = timeoutMs ? Math.max(1, Math.round(timeoutMs / 1000)) : undefined;
      return `A project hook took longer than ${seconds ? `${seconds} s` : 'its timeout'}, so Orbit stopped this step. Raise the timeout in Task controls or make the hook faster.`;
    }
    case 'exit': return 'A project hook failed, so Orbit stopped this step. Check its command in Task controls, then try again.';
    case 'missing': return 'A project hook could not start because its program was not found. Check its command in Task controls.';
    case 'output': return 'A project hook sent a reply Orbit could not read. It must print JSON or nothing. Check its command in Task controls.';
  }
}

/** A calm message for a sub-agent that could not finish, naming it and saying what to do next. */
export function subagentErrorMessage(name: string, error: unknown): FriendlyError {
  const { message, detail } = friendlyError(error, name);
  const raw = textOf(error).trim();
  const title = name.charAt(0).toUpperCase() + name.slice(1);
  if (message === raw) return { message: `${title} could not finish. ${raw.replace(/([^.?])$/, '$1.')}` };
  return { message, detail };
}

/**
 * A calm message when Orbit cannot save chats and settings to disk. The changes are still in the open
 * window, so it says so, and it never names a path.
 */
export function saveErrorMessage(error: unknown): string {
  const code = codeOf(error) ?? textOf(error).match(/\b(E[A-Z]{3,})\b/)?.[1];
  const keep = 'Keep Orbit open. It saves again with your next change.';
  if (code === 'ENOSPC') return `Your latest changes weren’t saved because the disk is full. Free up some space. ${keep}`;
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return `Your latest changes weren’t saved because Orbit can’t write to its data folder. Check its permissions. ${keep}`;
  }
  if (code === 'EBUSY' || code === 'ELOCKED') {
    return `Your latest changes weren’t saved because another app, such as a backup tool, is using Orbit’s files. ${keep}`;
  }
  return `Your latest changes weren’t saved. ${keep}`;
}

/** A calm message when something in Orbit's main process failed after it started. */
export const mainProblemMessage = 'Orbit ran into a problem. If something looks wrong, reload the window. Your saved chats are not affected.';

/** A calm message when the window's page crashed or stopped. */
export function rendererGoneMessage(reason?: string): string {
  if (reason === 'oom') return 'This window ran out of memory and stopped. Your chats are saved. Reload to keep working.';
  return 'This window stopped working. Your chats are saved. Reload to keep working.';
}

/** A calm message when the window stopped responding. */
export const rendererUnresponsiveMessage = "Orbit isn’t responding right now. You can wait, or reload the window. Your chats are saved.";

/**
 * The renderer logs a screen that crashed with this text first, so the main process can count it in
 * diagnostics without reading the rest of the message.
 */
export const screenErrorMarker = 'Orbit screen error';

/** The calm headline shown in place of a screen that crashed. */
export const screenErrorMessage = 'Something went wrong on this screen. Your chats are saved.';

const localProviders = new Set(['LM Studio', 'Ollama']);

/**
 * A short message for a failed Settings > Test connection, naming the provider and the field to check.
 * It takes the text the main process sent back and leaves messages it cannot place to friendlyError.
 */
export function connectionTestMessage(error: unknown, provider: string, model = '', keyField = true): string {
  const raw = textOf(error).trim();
  const code = codeOf(error) ?? raw.match(/\b([A-Z][A-Z_]{3,})\b/)?.[1] ?? '';
  const local = localProviders.has(provider);
  const status = statusOf(error) ?? Number(raw.match(/\b(?:status|HTTP)\s*:?\s*([45]\d\d)\b/i)?.[1] ?? 0);
  const address = local ? `Check that ${provider} is running and its server is on` : 'Check the Base URL field';
  if (/^Enter your .*API key/i.test(raw)) return `Enter your ${provider} API key in the API key field, then test again.`;
  if (/\bproxy\b/i.test(raw) || status === 407 || /PROXY/.test(code)) {
    return `A proxy on your network blocked the connection to ${provider}. Check your proxy settings, then test again.`;
  }
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/.test(code) || /\b(?:certificate|ssl|tls)\b/i.test(raw)) {
    return `Orbit couldn’t make a secure connection to ${provider}. Check the Base URL, and your network’s certificate.`;
  }
  if (/\bmodel[_ ](?:not[_ ]found|does not exist)|\bno such model\b|\bunknown model\b|\bmodel .{1,80} (?:not found|does not exist)/i.test(raw)) {
    return `${provider} doesn’t have ${model ? `the model ${model}` : 'that model'}. Check the Model field, or pick one from the list.`;
  }
  if (status === 401 || status === 403 || /\b(?:API key|unauthori[sz]ed|invalid[_ ]api[_ ]key)\b/i.test(raw)) {
    // A keyless connection, such as Ollama, has no API key field to check.
    if (!keyField) return `${provider} refused access. Check that ${provider} is running on this PC and has ${model ? `the model ${model}` : 'that model'}, then test again.`;
    return `${provider} turned down the API key. Check the API key field, then test again.`;
  }
  if (status === 404 || code === 'ENOTFOUND' || /couldn['’]t find the model server|^Orbit couldn['’]t find |did not return an OpenAI-compatible model list/i.test(raw)) {
    return `${provider} didn’t answer at that address. ${local ? `${address} the default port` : 'Check the Base URL field'}, then test again.`;
  }
  if (code === 'ETIMEDOUT' || /UND_ERR_.*TIMEOUT/.test(code) || /\btook too long\b|\btimed? ?out\b|\bTimeoutError\b/i.test(raw)) {
    return `${provider} took too long to answer. ${local ? `Check that ${provider} is running` : 'Check your connection and the Base URL field'}, then test again.`;
  }
  if (code === 'ECONNREFUSED' || /\bnothing (?:answered|is listening)\b|\bcan['’]t reach\b|\bcouldn['’]t reach\b|^fetch failed\.?$/i.test(raw)) {
    return local ? `${provider} isn’t running, or nothing answered at the Base URL. Start ${provider}, then test again.`
      : `Orbit couldn’t reach ${provider}. Check your connection and the Base URL field, then test again.`;
  }
  return friendlyError(error, provider).message;
}

/** A short success line for Test connection that says which model answered. */
export function connectionTestSuccess(provider: string, model: string | undefined, count: number): string {
  if (model) return `Connected to ${provider}. ${model} answered.`;
  return count ? `Connected to ${provider}. Choose a model from the list.` : `Connected to ${provider}, but it didn’t list any models. Type a model ID in the Model field.`;
}

export type ShortcutFailure = 'taken' | 'invalid';

/** A calm message when the Quick ask shortcut can't be set up, with what to try next. */
export function shortcutMessage(failure: ShortcutFailure, key?: string): string {
  const which = key ? key : 'that shortcut';
  if (failure === 'invalid') return `Orbit can’t use ${which} as a shortcut. Pick one from the Quick ask shortcut list.`;
  return `Another app may already be using ${which}, so Quick ask is off. Pick a different shortcut, or close the other app and turn Quick ask on again.`;
}

export type CodeKind = 'prompt pack' | 'assistant' | 'chat backup';
export type CodeFailure = 'damaged' | 'wrong-kind' | 'newer' | 'too-large' | 'empty' | 'missing';

/** A calm message for an imported code or backup that Orbit can't use. */
export function importCodeMessage(kind: CodeKind, failure: CodeFailure, found?: CodeKind): string {
  const article = kind === 'assistant' ? 'This assistant code' : kind === 'prompt pack' ? 'This prompt pack code' : 'This chat backup';
  const one = (item: CodeKind) => (item === 'assistant' ? 'an ' : 'a ') + item;
  // Chat backups only arrive through the file picker, so their recovery points back to it.
  if (kind === 'chat backup' && failure === 'damaged') return 'This chat backup file is damaged or incomplete. Export a new backup, then choose that file.';
  if (kind === 'chat backup' && failure === 'empty') return 'This chat backup file is empty. Export a new backup, then choose that file.';
  switch (failure) {
    case 'damaged': return `${article} is damaged or incomplete. Copy the whole code again, then paste it.`;
    case 'wrong-kind': return `This looks like ${found ? one(found) : 'a different'} code, not ${one(kind)}. Paste it where Orbit imports ${found ? one(found) : 'a code of that kind'}.`;
    case 'newer': return `${article} comes from a newer version of Orbit. Update Orbit, then try again.`;
    case 'too-large': return `${article} is too large to import. Share fewer items, then try again.`;
    case 'empty': return `${article} is empty. Copy it again, then paste it.`;
    case 'missing': return `No supported Orbit ${kind} code was found. Copy the whole code, including the part before the colon, then paste it.`;
  }
}

/** Files too big or of an unsupported type use uploadTooLarge and unreadableFile in shared.ts. */
export type AttachRejection = 'folder' | 'too-many' | 'empty';

/** One calm line for a file that can't be attached, so the other files can still go through. */
export function attachRejectionMessage(file: string, reason: AttachRejection, limit?: number): string {
  switch (reason) {
    case 'folder': return `${file} is a folder. Add the files inside it instead.`;
    case 'too-many': return `${file} wasn’t added because one message can take ${limit ?? 'only so many'} files. Send these first, then add the rest.`;
    case 'empty': return `${file} is empty, so there’s nothing to attach.`;
  }
}

/** A quiet status when a copy button couldn't write to the clipboard. */
export const copyFailedMessage = "Couldn’t copy. Try again, or select the text and copy it yourself.";

/** A calm message when the canvas preview can't load or draw. */
export function previewErrorMessage(canRetry: boolean): string {
  return canRetry ? "The preview couldn’t load. Choose Retry, or check the code for mistakes."
    : "The preview couldn’t load. Check the code for mistakes, then open it again.";
}
