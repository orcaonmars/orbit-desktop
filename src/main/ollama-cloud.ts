import { isCloudModel } from '../cloud-model';
import type { ProviderKind } from '../shared';

const freshMs = 5 * 60_000;
const seen = new Map<string, { at: number; remote: boolean }>();

/** Ollama's own answer about one of its models. Either field means requests are passed on to its servers. */
export const passedOn = (about: unknown) => {
  const { remote_host, remote_model } = (about && typeof about === 'object' ? about : {}) as { remote_host?: unknown; remote_model?: unknown };
  return Boolean(remote_host || remote_model);
};

export function noteOllama(model: string, about: unknown) {
  if (seen.size >= 500) seen.clear();
  seen.set(model, { at: Date.now(), remote: passedOn(about) });
}

/** Whether a model listed by Ollama is known to run on Ollama's servers: neither private to this PC nor free. */
export const runsElsewhere = (kind: string, model: string) => isCloudModel(kind, model) || (kind === 'ollama' && Boolean(seen.get(model)?.remote));

/** What is known without asking. Undefined until Ollama has said where this model runs. */
export const knownElsewhere = (model: string): boolean | undefined => isCloudModel('ollama', model) || seen.get(model)?.remote;

/** Asks Ollama each time and counts only a clear answer: 'gone' when it has no such model, undefined when it didn't say. */
export async function runsHere(model: string, fetcher: typeof fetch = fetch): Promise<boolean | 'gone' | undefined> {
  if (isCloudModel('ollama', model)) return false;
  try {
    const response = await fetcher('http://127.0.0.1:11434/api/show', { method: 'POST', body: JSON.stringify({ model }), signal: AbortSignal.timeout(3000), redirect: 'error' });
    if (response.status === 404) return 'gone';
    const about: unknown = response.ok ? await response.json() : undefined;
    if (!about || typeof about !== 'object') return undefined;
    noteOllama(model, about);
    return !passedOn(about);
  } catch { return undefined; }
}

/** The same, after asking Ollama on this PC when its name doesn't say. No answer leaves what was known. */
export async function checkCloud(kind: ProviderKind, model: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  const known = seen.get(model);
  if (kind === 'ollama' && model && !isCloudModel(kind, model) && !(known && Date.now() - known.at < freshMs)) try {
    const response = await fetcher('http://127.0.0.1:11434/api/show', { method: 'POST', body: JSON.stringify({ model }), signal: AbortSignal.timeout(3000), redirect: 'error' });
    if (response.ok) noteOllama(model, await response.json());
  } catch { /* Sending is never held up by this. */ }
  return runsElsewhere(kind, model);
}
