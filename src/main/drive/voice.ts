import { helperPath } from '../helper-path';
import { execFile, spawn } from 'node:child_process';
import type { DriveVoiceOptions } from '../../drive-types';
import type { Connection } from '../../shared';
import { checkGoal, privateText, type KeyReader } from './planner';
import { providerBinding, providerUrl } from '../provider';

const unavailable = () => new Error('Voice stopped. Check microphone access and the Windows speech language, then try one short phrase.');
const helper = () => helperPath('OrbitDrive.exe');
const culture = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8}){0,3}$/;
type Clip = { text: string; wav?: Buffer };

export function decodeLanguages(output: string): string[] {
  const list: unknown = JSON.parse(output.trim())?.languages;
  if (!Array.isArray(list) || list.length > 80 || list.some(v => typeof v !== 'string' || v.length > 24 || !culture.test(v)))
    throw unavailable();
  return [...new Set(list as string[])].sort();
}

export function speechLanguages() {
  return new Promise<string[]>((resolve, reject) => {
    execFile(helper(), ['--speech-languages'], {
      windowsHide: true, encoding: 'utf8', maxBuffer: 8192, timeout: 4000, env: { SystemRoot: process.env.SystemRoot },
    }, (error, lines) => {
      try {
        if (error) throw unavailable();
        resolve(decodeLanguages(lines));
      } catch { reject(unavailable()); }
    });
  });
}

function voiceOptions(value: unknown): DriveVoiceOptions {
  if (value && typeof value === 'object' && Object.keys(value).length === 2) {
    const options = value as DriveVoiceOptions;
    if (options.source === 'pc' && typeof options.language === 'string'
      && (options.language === '' || (options.language.length <= 24 && culture.test(options.language))))
      return { source: 'pc', language: options.language };
    if (options.source === 'service' && typeof options.model === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(options.model))
      return { source: 'service', model: options.model };
  }
  throw unavailable();
}

function record(signal: AbortSignal, options: DriveVoiceOptions) {
  const local = options.source === 'pc';
  const child = spawn(helper(), options.source === 'pc' ? ['--talk-local', options.language] : ['--talk'], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { SystemRoot: process.env.SystemRoot },
  });
  let started!: () => void;
  const readySignal = new Promise<void>(resolve => { started = resolve; });
  let buffer = '';
  let listening = false;
  let released = false;
  let ready = false;
  let fail: () => void;
  const result = new Promise<Clip>((resolve, reject) => {
    let ended = false;
    const finish = (clip?: Clip) => {
      if (ended) return;
      ended = true;
      buffer = '';
      signal.removeEventListener('abort', fail);
      child.kill();
      if (clip) resolve(clip);
      else reject(unavailable());
    };
    fail = () => finish();
    signal.addEventListener('abort', fail, { once: true });
    child.once('error', fail).once('close', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail).setEncoding('utf8').on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 1_050_000 || signal.aborted) return fail();
      while (!ended && buffer.includes('\n')) {
        const end = buffer.indexOf('\n');
        try {
          const message = JSON.parse(buffer.slice(0, end));
          buffer = buffer.slice(end + 1);
          if (message.ready === true && !ready && !released) {
            ready = true;
            child.stdin.write('hold\n');
          } else if (message.listening === true && ready && !listening && !released) {
            listening = true;
            started();
          } else {
            if (!listening || !released) return fail();
            const text = checkGoal(message.text);
            if (local) {
              if (Object.keys(message).length !== 1) return fail();
              finish({ text });
              continue;
            }
            // A recording that names a password or a code never leaves this PC.
            if (typeof message.wav !== 'string' || privateText.test(text)) return fail();
            const wav = Buffer.from(message.wav, 'base64');
            if (wav.length <= 44 || wav.length > 768000 || wav.toString('ascii', 0, 4) !== 'RIFF'
                || wav.toString('ascii', 8, 12) !== 'WAVE') { wav.fill(0); return fail(); }
            finish({ text, wav });
          }
        } catch { fail(); }
      }
    });
  });
  return { result, readySignal, release() {
    if (released || !listening) { fail(); return; }
    released = true;
    child.stdin.end('release\n');
  } };
}

async function transcribe(connection: Connection, model: string, wav: Buffer, readKey: KeyReader, signal: AbortSignal) {
  const key = connection.keyMask ? await readKey(connection.id, providerBinding(connection)) : undefined;
  signal.throwIfAborted();
  if (!key && connection.kind === 'openai') throw unavailable();
  const body = new FormData();
  body.set('model', model);
  body.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'phrase.wav');
  const response = await fetch(providerUrl(connection.kind, connection.url) + '/audio/transcriptions', {
    method: 'POST', redirect: 'error', signal, body, headers: key ? { Authorization: 'Bearer ' + key } : {},
  });
  if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('application/json')) {
    await response.body?.cancel();
    throw unavailable();
  }
  const reader = response.body.getReader();
  let bytes = Buffer.alloc(0);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.length + bytes.length > 8192) throw unavailable();
      bytes = Buffer.concat([bytes, value]);
    }
    signal.throwIfAborted();
    return checkGoal(JSON.parse(bytes.toString('utf8')).text);
  } finally { await reader.cancel().catch(() => {}); }
}

type Voice = {
  controller: AbortController;
  choice: DriveVoiceOptions;
  connection?: Connection;
  child: ReturnType<typeof record>;
  phase: 'holding' | 'checking' | 'review' | 'sending';
  clip?: Clip;
  timer?: NodeJS.Timeout;
};

export class PushToTalk {
  private active?: Voice;
  constructor(private readonly capture = record) {}
  get busy() { return !!this.active; }
  get sending() { return this.active?.phase === 'sending'; }

  discard() {
    const voice = this.active;
    if (!voice) return;
    this.active = undefined;
    clearTimeout(voice.timer);
    voice.controller.abort();
    voice.clip?.wav?.fill(0);
  }

  private expire(voice: Voice, ms: number) {
    clearTimeout(voice.timer);
    voice.timer = setTimeout(() => { if (this.active === voice) this.discard(); }, ms);
  }

  hold(enabled: boolean, connection: Connection | undefined, options: unknown) {
    if (!enabled || this.active) throw unavailable();
    const choice = voiceOptions(options);
    if (choice.source === 'service') {
      if (!connection || !['openai', 'custom'].includes(connection.kind)) throw unavailable();
      providerBinding(connection);
    }
    const controller = new AbortController();
    const child = this.capture(controller.signal, choice);
    const voice: Voice = { choice, connection: choice.source === 'service' && connection ? { ...connection } : undefined,
      controller, child, phase: 'holding' };
    this.active = voice;
    this.expire(voice, 12_000);
    void child.result.catch(() => { if (this.active === voice) this.discard(); });
    return Promise.race([child.readySignal, child.result.then(() => {})]);
  }

  async release() {
    const voice = this.active;
    if (!voice || voice.phase !== 'holding') throw unavailable();
    voice.phase = 'checking';
    voice.child.release();
    this.expire(voice, 6000);
    const clip = await voice.child.result;
    if (this.active !== voice) { clip.wav?.fill(0); throw unavailable(); }
    voice.clip = clip;
    voice.phase = 'review';
    this.expire(voice, 30_000);
    return clip.text;
  }

  use() {
    const voice = this.active;
    if (!voice || voice.phase !== 'review' || voice.choice.source !== 'pc' || !voice.clip || voice.clip.wav) throw unavailable();
    const text = voice.clip.text;
    this.discard();
    return text;
  }

  async send(current: Connection | undefined, readKey: KeyReader) {
    const voice = this.active;
    if (!voice || voice.phase !== 'review' || voice.choice.source !== 'service' || !voice.clip?.wav
        || !voice.connection || !current) throw unavailable();
    voice.phase = 'sending';
    try {
      if (voice.connection.id !== current.id || providerBinding(voice.connection) !== providerBinding(current))
        throw unavailable();
      if (privateText.test(checkGoal(voice.clip.text))) throw unavailable();
      this.expire(voice, 20_000);
      return await transcribe(voice.connection, voice.choice.model, voice.clip.wav, readKey, voice.controller.signal);
    } catch { throw new Error('Voice stopped. Check that the provider supports the selected transcription model.'); }
    finally { if (this.active === voice) this.discard(); }
  }
}
