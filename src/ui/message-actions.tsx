import * as en from './locales/en';
import { message as uiText, translatedRewind } from './locale';
import { Fragment, useId, useRef, useState } from 'react';
import type { Connection } from '../shared';
import { replyModels } from '../comparison';
import type { RewindEffects, RewindScope } from '../rewind';
import { moveFocus } from './keyboard';
import { Icon, useCopied } from './visuals';

export function BranchArrows({ siblings, id, onMove, disabled }: {
  siblings: string[]; id: string; onMove: (offset: -1 | 1) => void; disabled: boolean;
}) {
  if (siblings.length < 2) return null;
  const index = siblings.indexOf(id);
  return <span className="branch-arrows" role="group" aria-label={uiText(en.branch_version_position, index + 1, siblings.length)}>
    <button className="icon-plain" type="button" aria-label={uiText(en.previous_version)} title={uiText(en.previous_version)}
      disabled={disabled || index < 1} onClick={() => onMove(-1)}><Icon name="left" size={14}/></button>
    <span>{index + 1} / {siblings.length}</span>
    <button className="icon-plain" type="button" aria-label={uiText(en.next_version)} title={uiText(en.next_version)}
      disabled={disabled || index >= siblings.length - 1} onClick={() => onMove(1)}><Icon name="right" size={14}/></button>
  </span>;
}

export function CopyMessage({ text, label = uiText(en.copy) }: { text: string; label?: string }) {
  const { copied, icon, copy } = useCopied(() => window.orbit.copy(text));
  // The name stays the same so focus does not re-announce the button; the hidden status says "Copied".
  return <>
    <button className="icon-plain" type="button" aria-label={label}
      title={copied ?? label} onClick={() => void copy()}>
      <Icon name={icon} size={17}/>
    </button>
    <span className="visually-hidden" role="status" aria-live="polite">{copied}</span>
  </>;
}

/** A copy choice inside a menu. It says so in its own row, then the menu closes. */
export function CopyChoice({ label, write }: { label: string; write: () => Promise<{ ok: boolean }> }) {
  const row = useRef<HTMLButtonElement>(null);
  const { copied, icon, copy } = useCopied(write, () => {
    const menu = row.current?.closest('details');
    if (!menu?.open) return;
    const inside = menu.contains(document.activeElement);
    menu.open = false;
    if (inside) menu.querySelector('summary')?.focus();
  });
  return <><button ref={row} type="button" onClick={() => void copy()}>{copied ? <>{copied}<Icon name={icon} size={16}/></> : label}</button>
    <span className="visually-hidden" role="status" aria-live="polite">{copied}</span></>;
}

export type Retry = (style?: 'shorter' | 'longer', model?: string) => void;

export function RetryMenu({ connection, model, retry, compare, disabled }: {
  connection?: Connection; model?: string; retry: Retry; compare: (model: string) => void; disabled: boolean;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [expanded, setExpanded] = useState<'retry' | 'compare'>();
  const [models, setModels] = useState<string[]>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  async function load() {
    if (!connection || loading) return;
    setLoading(true); setFailed(false);
    try {
      const response = await window.orbit.models(connection);
      if (response.ok) setModels(replyModels(model ?? connection.model, response.value));
      else setFailed(true);
    } catch { setFailed(true); }
    finally { setLoading(false); }
  }
  function run(style?: 'shorter' | 'longer', model?: string) {
    if (menu.current) menu.current.open = false;
    setExpanded(undefined);
    retry(style, model);
  }
  return <details ref={menu} className="message-menu" onToggle={event => { if (!event.currentTarget.open) setExpanded(undefined); }}>
    <summary className="icon-plain" aria-label={uiText(en.try_again)} title={uiText(en.try_again)} onClick={event => { if (disabled) event.preventDefault(); }}>
      <Icon name="retry" size={17}/>
    </summary>
    <div className="flyout">
      <button type="button" onClick={() => run()}>{uiText(en.try_again)}</button>
      {(['retry', 'compare'] as const).map(choice => <Fragment key={choice}>
        <button type="button" disabled={!connection || disabled} aria-expanded={expanded === choice} onClick={() => {
          setExpanded(expanded === choice ? undefined : choice);
          if (!models && expanded !== choice) void load();
        }}>{choice === 'retry' ? uiText(en.try_with_another_model) : uiText(en.compare_with_another_model)} <Icon name="right" size={14}/></button>
        {expanded === choice && <div className="retry-models scroll">
          {loading && <p className="muted" role="status">{uiText(en.loading_models)}</p>}
          {failed && <><p className="muted">{uiText(en.couldn_t_load_models)}</p><button type="button" onClick={() => void load()}>{uiText(en.retry)}</button></>}
          {models?.map(item => <button type="button" key={item} disabled={disabled || (choice === 'compare' && item === model)}
            onClick={() => {
              if (choice === 'retry') { run(undefined, item); return; }
              if (menu.current) menu.current.open = false;
              setExpanded(undefined);
              compare(item);
            }}>{item}</button>)}
        </div>}
      </Fragment>)}
      <button type="button" onClick={() => run('shorter')}>{uiText(en.shorter)}</button>
      <button type="button" onClick={() => run('longer')}>{uiText(en.longer)}</button>
    </div>
  </details>;
}

const removes = (count: number) => count > 1 ? uiText(en.rewind_removes, count) : uiText(en.rewind_removes_one);
const restores = (count: number) => count > 1 ? uiText(en.rewind_restores, count) : uiText(en.rewind_restores_one);

/** "Rewind" on a user message. Each row says what it would do. Restored files still go through a review first. */
export function RewindMenu({ effects: { messages, files }, blocked, rewind, branch }: {
  effects: RewindEffects; blocked?: string; rewind: (scope: RewindScope) => void;
  /** Left out for a temporary chat, which has nothing saved to branch from. */
  branch?: () => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null), opener = useRef<HTMLElement>(null);
  const id = useId();
  function close() {
    if (menu.current) menu.current.open = false;
    // Put focus back on the rewind button so keyboard users are not left at the top of the page.
    opener.current?.focus();
  }
  const row = (key: string, label: string, effect: string, run: () => void, off = false) => <button type="button" key={key} aria-describedby={id + key}
    disabled={Boolean(blocked) || off} onClick={() => { close(); run(); }}><span className="rewind-choice">{label}<small id={id + key} aria-hidden="true">{effect}</small></span></button>;
  const none = uiText(en.no_files_were_changed_after_this_message);
  return <details ref={menu} className="message-menu rewind-menu">
    <summary ref={opener} className="icon-plain" aria-label={uiText(en.rewind)} title={blocked ? translatedRewind(blocked) : uiText(en.rewind)}
      aria-disabled={Boolean(blocked)} onClick={event => { if (blocked) event.preventDefault(); }}>
      <Icon name="rewind" size={17}/>
    </summary>
    <div className="flyout" role="group" aria-label={uiText(en.rewind)} onKeyDown={event => moveFocus(event)}>
      {row('both', uiText(en.rewind_both), files ? uiText(en.rewind_two_effects, removes(messages), restores(files)) : none, () => rewind('both'), !files)}
      {row('chat', uiText(en.rewind_chat), removes(messages), () => rewind('chat'))}
      {row('files', uiText(en.rewind_files), files ? restores(files) : none, () => rewind('files'), !files)}
      {branch && row('branch', uiText(en.rewind_branch), uiText(en.rewind_branch_effect), branch)}
      <button type="button" onClick={close}>{uiText(en.cancel)}</button>
      <p className="rewind-note">{uiText(en.rewind_commands)}</p>
    </div>
  </details>;
}
