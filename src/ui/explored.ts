import type { Message, ToolStep } from '../shared';
import * as en from './locales/en';
import { dateLocale, message as uiText } from './locale';

const looks = new Set<string>(['read_file', 'list_files', 'search_files']);
/** A turn that only asked for tools draws nothing, so it doesn't part the steps around it. */
const silent = (message: Message) => message.role === 'assistant' && !message.text && !message.thinking && !message.picture && !message.search
  && (message.status === undefined || message.status === 'done');

/**
 * Steps in a row that only looked at the project, by the first message of each run. The later ones are there with
 * no steps of their own, since the first draws them all. A step on its own keeps its own row.
 */
export function exploredRuns(messages: readonly Message[], stepOf: (id: string | undefined) => ToolStep | undefined): Map<string, Message[]> {
  const found = new Map<string, Message[]>();
  let run: Message[] = [];
  const end = () => {
    if (run.length > 1) for (const [index, message] of run.entries()) found.set(message.id, index ? [] : run);
    run = [];
  };
  for (const message of messages) {
    const step = message.role === 'tool' ? stepOf(message.toolId) : undefined;
    if (step?.status === 'approved' && looks.has(step.name)) run.push(message);
    else if (!silent(message)) end();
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
