import type { Message, ToolStep } from '../shared';
import * as en from './locales/en';
import { dateLocale, message as uiText } from './locale';

const looks = new Set<string>(['read_file', 'list_files', 'search_files']);
/** A turn that only asked for tools draws nothing, so it doesn't part the steps around it. */
const silent = (message: Message) => message.role === 'assistant' && !message.text && !message.thinking && !message.picture && !message.search
  && (message.status === undefined || message.status === 'done');

export interface StepRun { kind: 'looked' | 'edited'; messages: Message[]; steps: ToolStep[] }

/**
 * Steps in a row that only looked at the project or only edited files, by the first message of each run. The later
 * ones are there with nothing of their own, since the first draws them all. One look on its own keeps its own row.
 */
export function stepRuns(messages: readonly Message[], stepOf: (id: string | undefined) => ToolStep | undefined): Map<string, StepRun> {
  const found = new Map<string, StepRun>();
  let run: StepRun = { kind: 'looked', messages: [], steps: [] };
  const end = (kind: StepRun['kind'] = 'looked') => {
    if (run.messages.length > (run.kind === 'edited' ? 0 : 1)) for (const [index, message] of run.messages.entries()) found.set(message.id, index ? { ...run, messages: [], steps: [] } : run);
    run = { kind, messages: [], steps: [] };
  };
  for (const message of messages) {
    const step = message.role === 'tool' ? stepOf(message.toolId) : undefined;
    const kind = step?.status !== 'approved' ? undefined : looks.has(step.name) ? 'looked' : (step.name === 'edit_file' || step.name === 'write_file') && step.changes?.length ? 'edited' : undefined;
    if (step && kind) {
      if (kind !== run.kind) end(kind);
      run.messages.push(message); run.steps.push(step);
    } else if (!silent(message)) end();
  }
  end();
  return found;
}

/** "Explored 6 files, 2 searches". A file that was read twice is one file. */
export function exploredText(steps: readonly ToolStep[]) {
  const places = (name: string) => new Set(steps.filter(step => step.name === name).map(step => String(step.params.path ?? ''))).size;
  const files = places('read_file'), folders = places('list_files'), searches = steps.filter(step => step.name === 'search_files').length;
  const parts = [
    files > 0 && (files === 1 ? uiText(en.explored_file) : uiText(en.explored_files, files)),
    folders > 0 && (folders === 1 ? uiText(en.explored_folder) : uiText(en.explored_folders, folders)),
    searches > 0 && (searches === 1 ? uiText(en.explored_search) : uiText(en.explored_searches, searches)),
  ].filter((part): part is string => Boolean(part));
  return uiText(en.explored, new Intl.ListFormat(dateLocale(), { type: 'conjunction' }).format(parts));
}

const key = 'orbit-step-details';
/** Kept for this window's profile, like the language. */
export const readDetailed = () => { try { return localStorage.getItem(key) === 'shown'; } catch { return false; } };
export const saveDetailed = (shown: boolean) => { try { localStorage.setItem(key, shown ? 'shown' : 'hidden'); } catch { /* It lasts until the window closes. */ } };
