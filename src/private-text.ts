const credentialShape = String.raw`(?:sk-|gsk_|AIza|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{12,}`;
const boundedCredential = new RegExp('(?<![a-zA-Z0-9])' + credentialShape, 'g');
const embeddedCredential = new RegExp(credentialShape, 'g');

/** Credentials with a known form, and values that a label names as one. The phone refuses files and text this changes, so stricter rules belong in shareText. */
export function hideSecrets(value: string, embedded = false) {
  return value
    .replace(embedded ? embeddedCredential : boundedCredential, '[hidden]')
    .replace(/\b(bearer\s+|(?:api[_-]?key|auth[_-]?token|access[_-]?token|password|client[_-]?secret)["']?\s*[:=]\s*["']?)[^\s"',;]+/gi, '$1[hidden]')
    .replace(/orbit-desk:1:[a-zA-Z0-9_-]+/g, '[pairing code]');
}

// A folder name can hold spaces and most punctuation, so an unquoted path has no reliable end. The rest of its line goes too.
const rest = String.raw`[^\n"<>|]*`;
// A compiler flag can stand right before a path, as in -I/home/name.
const flag = String.raw`(?<=(?:^|[\s"'=,;(])[-/][a-z]{1,12})`;
const places = new RegExp([
  String.raw`\[path\]${rest}`,
  String.raw`file:/${rest}`,
  // C:\, C:/ and the same inside an encoded link.
  String.raw`(?:(?<![a-z0-9])|${flag})[a-z](?::|%3a)(?:[\\/](?!/)|%5c|%2f)${rest}`,
  // \\server\share, and //wsl$/ or //server/share outside a web address.
  String.raw`\\\\[^\s\\]${rest}`,
  String.raw`(?<![:\w/])//[\w.$-]+/${rest}`,
  // \Users\name on the current drive.
  String.raw`(?<!\w)\\(?:users|documents and settings)\\${rest}`,
  // Unix, macOS, WSL and Git Bash.
  String.raw`(?:(?<![\w.~/-])|${flag})(?:~|/(?:[a-z]/users|[c-h]|users|home|root|mnt|media|volumes|private|tmp|var|opt|srv|workspaces?|run/(?:media|user)))/${rest}`,
].join('|'), 'gim');

const sign = String.raw`\\?["'\`”’」]?\s*[:=：＝]{1,3}>?\s*`;
const quoted = String.raw`(?:\\"[^\n]*?(?:\\"|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|\`[^\`\n]*\`?|“[^”\n]*”?|‘[^’\n]*’?|「[^」\n]*」?)[^\s"',;)\]}]*`;
const labels: [names: string, flags: string][] = [
  [String.raw`(?:secret|token(?!i[sz])(?!s\s*[:=：]\s*~?\d)|passw(?:or)?d|passphrase|passcode|pwd|credential|[a-z0-9]_pass(?![a-z])`
    + String.raw`|(?:api|access|account|admin|app|auth|client|crypt|decryption|deploy|encryption|hmac|jwt|license|master|private|service|session|shared|signing|ssh|storage|webhook)[ _-]?key)[\w-]{0,40}`, 'gim'],
  [String.raw`(?:[A-Z0-9]_(?:KEY|PASS|AUTH|PAT)[A-Z0-9_]{0,20}|\bPASS(?==))`, 'gm'],
  ['(?:密码|密碼|口令|密钥|密鑰|秘钥|金鑰|私钥|私鑰|令牌|凭据|凭证|憑證)', 'gm'],
];
// What a label names can hold spaces and commas. Without quotes it ends with the sentence, or with the word after a bare = as in a command.
const named = labels.flatMap(([names, flags]) => [
  new RegExp(String.raw`(${names}(?:${sign}|\s+(?=["'“‘「])))${quoted}`, flags),
  new RegExp(String.raw`(${names}\\?["'\`]?[=＝])(?!\[hidden\])(?:[^\n;"]+(?=;[\w ]+=)|(?:\\ |[^\s])+)`, flags),
  new RegExp(String.raw`(${names}${sign})(?!\s|\[hidden\])[^\n]+?(?=\s•\s|[.!?]\s|[。！？；]|$)`, flags),
]);

/** Every spelling of one folder: either slash, any case, and a drive letter as Windows, WSL or Git Bash write it. */
function folderPattern(folder: string) {
  const drive = /^[a-z]:/i.exec(folder)?.[0][0];
  const parts = folder.slice(drive ? 2 : 0).split(/[\\/]+/).filter(Boolean).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!parts.length) return;
  return new RegExp((drive ? `(?:${drive}:|/mnt/${drive}|/${drive})` : String.raw`(?<![\w.~])`) + String.raw`[\\/]+` + parts.join(String.raw`[\\/]+`), 'gi');
}

/** Normalize invisible characters before checking text for private values. */
export function normalizePrivateText(value: string) {
  return value.replace(/\r\n?|[\u0085\u2028\u2029]/g, '\n').replace(/[\t\v\f]/g, ' ').replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}]|[^\P{Cc}\n]/gu, '');
}

/**
 * Text for a file the owner may send to someone. It hides credentials, email addresses and places on this PC, `folder` among them,
 * and would rather hide too much than too little. It can't recognize every secret, so the file still asks to be read first.
 */
export function shareText(value: string, folder = '') {
  const place = folderPattern(folder);
  // Invisible characters could split a key so that no pattern sees it.
  let text = normalizePrivateText(value);
  if (place) text = text.replace(place, '[path]');
  text = text
    .replace(/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g, '[hidden]')
    .replace(/(:\/\/)[^\s/?#]*@/g, '$1[hidden]@')
    .replace(/([?&][\w.-]{0,40}(?:key|token|secret|sig|signature|password|code|auth)=)[^&\s#]+/gi, '$1[hidden]')
    .replace(/((?:authorization|cookie)["']?\s*[:=：]\s*)[^\n]+/gi, '$1[hidden]');
  for (const pattern of named) text = text.replace(pattern, '$1[hidden]');
  return hideSecrets(text)
    // Another kind of key counts only when its value looks like one.
    .replace(/(key["'`]?\s*[:=：＝]\s*["'`“]?)(?=[\w+=-]*\d)(?=[\w+=-]*[a-z])[\w+=-]{12,}/gi, '$1[hidden]')
    .replace(/((?:passw(?:or)?d|passphrase|密码|密碼|口令)\s*(?:\b(?:is|was)\b|是|为|為)\s*)(?=[^\s。，]*\d)[^\s。，]{6,}/gi, '$1[hidden]')
    .replace(new RegExp(String.raw`((?<![\w-])--?(?:[a-z][\w-]{0,40}-)?(?:token|password|passphrase|secret|(?:api-?)?key)\s+)(?!\[hidden\])(?:${quoted}|\S+)`, 'gim'), '$1[hidden]')
    .replace(/(?<![a-zA-Z0-9])(?:(?:AKIA|ASIA)[A-Z0-9]{16}|(?:glpat-|npm_|hf_|xai-|pypi-|[rs]k_(?:live|test)_|whsec_)[\w-]{10,}|eyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?)/g, '[hidden]')
    // A long run of mixed letters and digits is more likely a key than a name. Commits are lowercase and stay.
    .replace(/(?<![\w-])(?=[\w-]*[a-z])(?=[\w-]*[A-Z])(?=[\w-]*\d)[\w-]{32,}/g, '[hidden]')
    .replace(/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/g, '[email]')
    .replace(places, '[path]');
}
