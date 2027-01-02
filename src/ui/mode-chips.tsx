import { useEffect, useRef } from 'react';
import type { Access } from '../access';
import type { Mode } from '../shared';
import { keepDialogFocus, moveFocus } from './keyboard';
import { message as uiText, type English } from './locale';
import * as en from './locales/en';
import { ariaKeys, keysOf, shortcuts, type Shortcut } from './shortcuts';
import { Icon, type IconName } from './visuals';

type Row<T> = { value: T; label: English; note: English; icon: IconName; blocked?: English };

const modeRows = (folder: boolean): Row<Mode>[] => [
  { value: 'chat', label: en.chat, note: en.mode_chat_note, icon: 'chat' },
  { value: 'plan', label: en.plan, note: en.mode_plan_note, icon: 'task' },
  { value: 'act', label: en.act, note: en.mode_act_note, icon: 'bolt', blocked: folder ? undefined : en.mode_act_needs_folder },
];
const accessRows: Row<Access>[] = [
  { value: 'ask', label: en.access_ask, note: en.access_ask_note, icon: 'controls' },
  { value: 'edit', label: en.access_edit, note: en.access_edit_note, icon: 'edit' },
  { value: 'full', label: en.access_full, note: en.access_full_note, icon: 'bolt' },
];

/** One chip and the menu over it. Each row says what it means, and a row that can't be chosen says why. */
function ChipMenu<T extends string>({ name, title, rows, value, pick, keys, foot, busy }: {
  name: string; title: string; rows: Row<T>[]; value: T; pick: (value: T) => void; keys?: Shortcut; foot?: Shortcut; busy?: string;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const now = rows.find(row => row.value === value)!;
  useEffect(() => {
    const leave = (event: Event) => {
      if (menu.current?.open && !menu.current.contains(event.target as Node)) menu.current.open = false;
    };
    document.addEventListener('pointerdown', leave);
    document.addEventListener('focusin', leave);
    return () => { document.removeEventListener('pointerdown', leave); document.removeEventListener('focusin', leave); };
  }, []);
  const choose = (row: Row<T>) => {
    if (busy || row.blocked) return;
    menu.current!.open = false;
    menu.current!.querySelector('summary')?.focus();
    if (row.value !== value) pick(row.value);
  };
  return <details className="mode-menu" ref={menu} onKeyDown={event => {
    if (!event.currentTarget.open) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
      return;
    }
    const row = !event.ctrlKey && !event.metaKey && !event.altKey && /^[1-9]$/.test(event.key) ? rows[Number(event.key) - 1] : undefined;
    if (row) { event.preventDefault(); choose(row); return; }
    moveFocus(event);
  }}>
    <summary className={name} aria-label={title + ': ' + uiText(now.label)} title={title} aria-keyshortcuts={keys && ariaKeys(keys)}>
      <Icon name={now.icon} size={16}/><span key={now.value}>{uiText(now.label)}</span></summary>
    <div className="flyout">
      <p className="menu-head">{title}{keys && <kbd aria-hidden="true">{keysOf(keys)}</kbd>}</p>
      {rows.map((row, index) => <button type="button" key={row.value} aria-pressed={row.value === value} aria-disabled={Boolean(busy || row.blocked)}
        aria-keyshortcuts={String(index + 1)} onClick={() => choose(row)}>
        <Icon name={row.icon} size={16}/><span>{uiText(row.label)}<small>{busy ?? uiText(row.blocked ?? row.note)}</small></span>
        {row.value === value && <Icon name="check" size={16}/>}<kbd aria-hidden="true">{index + 1}</kbd></button>)}
      {foot && <p className="menu-head">{uiText(shortcuts[foot].label)}<kbd>{keysOf(foot)}</kbd></p>}
    </div>
  </details>;
}

/** The composer's two chips: what Pagoda does with a message, and in a project folder how much it may do before it asks. */
export function ModeChips({ mode, folder, access, busy, setMode, setAccess }: {
  mode: Mode; folder: boolean; access: Access; busy: boolean; setMode: (mode: Mode) => void; setAccess: (access: Access) => void;
}) {
  return <>
    <ChipMenu name="mode-chip" title={uiText(en.mode)} rows={modeRows(folder)} value={mode} pick={setMode} keys="mode" foot={mode !== 'chat' && folder ? 'plan-act' : undefined}
      busy={busy ? uiText(en.mode_busy) : undefined}/>
    {mode !== 'chat' && folder && <ChipMenu name="access-chip" title={uiText(en.access_title)} rows={accessRows} value={access} pick={setAccess}/>}
  </>;
}

export function FullAccessDialog({ cancel, allow }: { cancel: () => void; allow: () => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    first.current?.focus();
    return () => before?.focus();
  }, []);
  return <div className="overlay" onKeyDown={keepDialogFocus}><section className="modal" role="alertdialog" aria-modal="true"
    aria-labelledby="full-access-title" aria-describedby="full-access-text">
    <h2 id="full-access-title">{uiText(en.access_confirm_title)}</h2>
    <div id="full-access-text"><p>{uiText(en.access_confirm_runs)}</p><p className="muted">{uiText(en.access_confirm_asks)}</p></div>
    <div className="form-actions"><button type="button" className="secondary" ref={first} onClick={cancel}>{uiText(en.cancel)}</button>
      <button type="button" className="primary" onClick={allow}>{uiText(en.access_allow_full)}</button></div>
  </section></div>;
}
