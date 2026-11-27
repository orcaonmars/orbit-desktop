import { spawn } from 'node:child_process';
import { win32 } from 'node:path';
import type { DictationError, SpeechEvent, SpeechProbe } from '../dictation-types';

const recognizerSource = String.raw`using System;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Speech.Recognition;
using System.Threading;
using System.Web.Script.Serialization;

public static class OrbitDictation {
  static readonly object Gate = new object();
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

  static void Emit(object value) {
    lock (Gate) {
      Console.WriteLine(Json.Serialize(value));
      Console.Out.Flush();
    }
  }

  public static void Run(string mode) {
    try {
      var installed = SpeechRecognitionEngine.InstalledRecognizers();
      var culture = CultureInfo.CurrentUICulture.Name;
      var choice = installed.FirstOrDefault(item => item.Culture.Name == culture) ?? installed.FirstOrDefault();
      if (mode == "probe") {
        Emit(new { type = "probe", count = installed.Count, culture = choice == null ? culture : choice.Culture.Name });
        return;
      }
      if (mode != "listen") return;
      if (choice == null) { Emit(new { type = "error", code = "no_recognizer" }); return; }
      using (var recognizer = new SpeechRecognitionEngine(choice))
      using (var completed = new ManualResetEventSlim()) {
        recognizer.LoadGrammar(new DictationGrammar());
        try { recognizer.SetInputToDefaultAudioDevice(); }
        catch { Emit(new { type = "error", code = "no_microphone" }); return; }
        var clock = Stopwatch.StartNew();
        long lastLevel = -50;
        recognizer.AudioLevelUpdated += (sender, eventArgs) => {
          lock (Gate) {
            long now = clock.ElapsedMilliseconds;
            if (now - lastLevel < 50) return;
            lastLevel = now;
            Emit(new { type = "level", value = eventArgs.AudioLevel });
          }
        };
        recognizer.SpeechHypothesized += (sender, eventArgs) =>
          Emit(new { type = "partial", text = eventArgs.Result.Text });
        recognizer.SpeechRecognized += (sender, eventArgs) =>
          Emit(new { type = "final", text = eventArgs.Result.Text });
        recognizer.RecognizeCompleted += (sender, eventArgs) => {
          if (eventArgs.Error != null) Emit(new { type = "error", code = "failed" });
          completed.Set();
        };
        recognizer.RecognizeAsync(RecognizeMode.Multiple);
        Emit(new { type = "ready", culture = choice.Culture.Name });
        string action = Console.ReadLine();
        if (action == "stop") recognizer.RecognizeAsyncStop();
        else recognizer.RecognizeAsyncCancel();
        completed.Wait(2500);
        Emit(new { type = "done" });
      }
    } catch { Emit(new { type = "error", code = "failed" }); }
  }
}`;

// PowerShell receives one complete statement. The second line is a fixed mode, followed by a fixed stop command.
export const dictationScript = '& { try { $ErrorActionPreference = "Stop"; [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); '
  + 'Add-Type -AssemblyName System.Speech,System.Web.Extensions; Add-Type -ReferencedAssemblies System.Speech,System.Web.Extensions,System.Core -TypeDefinition '
  + "'" + recognizerSource.replaceAll("'", "''").replace(/\r?\n/g, ' ') + "'; "
  + '[Console]::Error.WriteLine("orbit-speech-input"); [OrbitDictation]::Run([Console]::ReadLine()) } catch { [Console]::WriteLine('
  + "'{\"type\":\"error\",\"code\":\"failed\"}')" + ' }; exit }' + '\n';

export function speechCommand(systemRoot = process.env.SystemRoot ?? 'C:\\Windows') {
  if (!win32.isAbsolute(systemRoot) || systemRoot.startsWith('\\\\')) throw new Error('Windows directory is unavailable.');
  return {
    exe: win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoProfile', '-NonInteractive', '-Command', '-'], hide: true,
  };
}

function culture(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9-]{0,40}$/.test(value);
}
export function parseSpeechLine(line: Buffer): SpeechEvent | SpeechProbe | undefined {
  if (line.length > 8192) return;
  try {
    const raw: unknown = JSON.parse(line.toString('utf8'));
    if (!raw || typeof raw !== 'object' || !('type' in raw)) return;
    switch (raw.type) {
      case 'done': return { type: 'done' };
      case 'ready':
        if ('culture' in raw && culture(raw.culture)) return { type: 'ready', culture: raw.culture };
        break;
      case 'probe':
        if ('culture' in raw && culture(raw.culture) && 'count' in raw &&
          typeof raw.count === 'number' && Number.isSafeInteger(raw.count) && raw.count >= 0 && raw.count <= 1_000) {
          return { type: 'probe', count: raw.count, culture: raw.culture };
        }
        break;
      case 'level':
        if ('value' in raw && typeof raw.value === 'number' && Number.isInteger(raw.value) && raw.value >= 0 && raw.value <= 100) {
          return { type: 'level', value: raw.value };
        }
        break;
      case 'partial':
      case 'final':
        if ('text' in raw && typeof raw.text === 'string') return { type: raw.type, text: raw.text };
        break;
      case 'error':
        if ('code' in raw && (raw.code === 'no_recognizer' || raw.code === 'no_microphone' || raw.code === 'failed')) {
          return { type: 'error', code: raw.code };
        }
    }
  } catch { /* Ignore startup chatter or malformed output. */ }
}

export class SpeechLines {
  private line = Buffer.alloc(0);
  private discard = false;

  push(chunk: Buffer, receive: (event: SpeechEvent | SpeechProbe) => void) {
    let at = 0;
    while (at < chunk.length) {
      const next = chunk.indexOf(10, at);
      const end = next < 0 ? chunk.length : next;
      if (!this.discard) {
        this.discard = this.line.length + end - at > 8192;
        if (!this.discard) this.line = Buffer.concat([this.line, chunk.subarray(at, end)]);
      }
      if (next < 0) break;
      const event = this.discard ? undefined : parseSpeechLine(this.line);
      this.line = Buffer.alloc(0);
      this.discard = false;
      if (event) receive(event);
      at = end + 1;
    }
  }
}

type Mode = 'probe' | 'listen';
interface Child {
  write(command: 'stop' | 'cancel'): void;
  kill(): void;
}
type Open = (mode: Mode, receive: (event: SpeechEvent | SpeechProbe) => void, end: () => void) => Child;

function openSpeech(mode: Mode, receive: Parameters<Open>[1], end: () => void): Child {
  const { exe, args, hide } = speechCommand();
  const child = spawn(exe, args, { windowsHide: hide, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = new SpeechLines();
  child.stdout.on('data', (data: Buffer) => lines.push(data, receive));
  child.stdin.on('error', () => undefined);
  child.once('error', end);
  child.once('close', end);
  // Send the mode only after PowerShell has handed stdin to the fixed script.
  let modeSent = false;
  let status = '';
  let pending: 'stop' | 'cancel' | undefined;
  child.stderr.on('data', (data: Buffer) => {
    if (modeSent) return;
    status = (status + data.toString('ascii')).slice(-256);
    if (!status.includes('orbit-speech-input')) return;
    modeSent = true;
    child.stdin.write(mode + '\n');
    if (pending) child.stdin.write(pending + '\n');
  });
  child.stdin.write(dictationScript, 'utf8');
  return {
    write(command) { if (modeSent) child.stdin.write(command + '\n'); else pending = command; },
    kill() { child.kill(); },
  };
}

type Active = {
  phase: 'starting' | 'listening' | 'stopping';
  child?: Child;
  timer?: NodeJS.Timeout;
  silence?: NodeJS.Timeout;
  seenWords: boolean;
  guess?: string;
  cancel: boolean;
  emit: (event: SpeechEvent) => void;
};

export class Dictation {
  private active?: Active;
  private probeAnswer?: Promise<SpeechProbe>;
  private probeChild?: Child;

  constructor(private readonly open: Open = openSpeech) {}

  probe(): Promise<SpeechProbe> {
    return this.probeAnswer ??= new Promise(resolve => {
      const absent: SpeechProbe = { type: 'probe', count: 0, culture: '' };
      let answer = absent;
      let timer: NodeJS.Timeout;
      const finish = () => {
        clearTimeout(timer);
        this.probeChild = undefined;
        resolve(answer);
      };
      timer = setTimeout(() => { this.probeChild?.kill(); finish(); }, 12_000);
      try {
        this.probeChild = this.open('probe', event => { if (event.type === 'probe') answer = event; }, finish);
      } catch { finish(); }
    });
  }

  start(emit: Active['emit']) {
    if (this.active) return false;
    const active: Active = { phase: 'starting', seenWords: false, cancel: false, emit };
    this.active = active;
    active.timer = setTimeout(() => this.fail(active, 'failed'), 12_000);
    try {
      active.child = this.open('listen', event => this.receive(active, event), () => {
        if (this.active !== active) return;
        if (active.phase === 'stopping') this.finish(active);
        else this.fail(active, 'failed');
      });
    } catch { this.fail(active, 'failed'); }
    return true;
  }

  private receive(active: Active, event: SpeechEvent | SpeechProbe) {
    if (this.active !== active || event.type === 'probe') return;
    if (event.type === 'error') {
      if (active.cancel) this.finish(active);
      else this.fail(active, event.code);
      return;
    }
    if (event.type === 'done') {
      this.finish(active);
      return;
    }
    if (event.type === 'ready') {
      if (active.phase !== 'starting') return;
      active.phase = 'listening';
      clearTimeout(active.timer);
      active.timer = setTimeout(() => {
        if (active.guess?.trim()) active.emit({ type: 'final', text: active.guess });
        this.finish(active);
      }, 120_000);
      active.silence = setTimeout(() => {
        if (!active.seenWords) this.fail(active, 'silence');
      }, 8_000);
    }
    if (event.type === 'partial' || event.type === 'final') {
      if (event.text.trim()) active.seenWords = true;
      active.guess = event.type === 'partial' ? event.text : undefined;
    }
    if (!active.cancel) active.emit(event);
  }

  stop(cancel = false) {
    const active = this.active;
    if (!active || active.phase === 'stopping') return;
    active.cancel = cancel;
    active.phase = 'stopping';
    clearTimeout(active.timer);
    clearTimeout(active.silence);
    active.timer = setTimeout(() => this.finish(active), 3_000);
    try { active.child?.write(cancel ? 'cancel' : 'stop'); }
    catch { this.finish(active); }
  }

  close() {
    this.probeChild?.kill();
    if (this.active) this.finish(this.active, false);
  }

  private fail(active: Active, code: DictationError) {
    if (this.active !== active) return;
    active.emit({ type: 'error', code });
    this.finish(active);
  }

  private finish(active: Active, notify = true) {
    if (this.active !== active) return;
    clearTimeout(active.timer);
    clearTimeout(active.silence);
    this.active = undefined;
    active.child?.kill();
    if (notify) active.emit({ type: 'done' });
  }
}
