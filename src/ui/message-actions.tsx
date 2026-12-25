import * as en from './locales/en';
import { message as uiText, translatedRewind } from './locale';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import type { Connection } from '../shared';
import { replyModels } from '../comparison';
import { rewindSummary, type RewindScope } from '../rewind';
import { moveFocus } from './keyboard';
import { Icon } from './visuals';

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
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    if (!(await window.orbit.copy(text)).ok) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }
  // The name stays the same so focus does not re-announce the button; the hidden status says "Copied".
  return <>
    <button className="icon-plain" type="button" aria-label={label}
      title={copied ? uiText(en.copied) : label} onClick={() => void copy()}>
      <Icon name={copied ? 'check' : 'copy'} size={17}/>
    </button>
    <span className="visually-hidden" role="status" aria-live="polite">{copied ? uiText(en.copied) : ''}</span>
  </>;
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

const rewindChoices: { scope: RewindScope; label: Parameters<typeof uiText>[0] }[] = [
  { scope: 'chat', label: en.review_copy_32 },
  { scope: 'files', label: en.review_copy_33 },
  { scope: 'both', label: en.review_copy_34 },
];

/** "Rewind to here" on a user message: pick chat, files or both, then confirm. */
export function RewindMenu({ messages, checkpoints, blocked, rewind }: {
  messages: number; checkpoints: number; blocked?: string; rewind: (scope: RewindScope) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [choice, setChoice] = useState<RewindScope>();
  const summaryId = useId();
  const opener = useRef<HTMLElement>(null);
  function close() {
    if (menu.current) menu.current.open = false;
    setChoice(undefined);
    // Put focus back on the rewind button so keyboard users are not left at the top of the page.
    opener.current?.focus();
  }
  return <details ref={menu} className="message-menu rewind-menu" onToggle={event => { if (!event.currentTarget.open) setChoice(undefined); }}>
    <summary ref={opener} className="icon-plain" aria-label={uiText(en.rewind_to_here)} title={blocked ? translatedRewind(blocked) : uiText(en.rewind_to_here)}
      aria-disabled={Boolean(blocked)} onClick={event => { if (blocked) event.preventDefault(); }}>
      <Icon name="rewind" size={17}/>
    </summary>
    <div className="flyout" role="group" aria-label={choice ? undefined : uiText(en.rewind_chat_files_or_both)}
      onKeyDown={event => moveFocus(event)}>
      {choice ? <div className="rewind-confirm" role="group" aria-label={uiText(en.confirm_rewind)} aria-describedby={summaryId}>
        <p id={summaryId}>{translatedRewind(rewindSummary(choice, messages, checkpoints))}</p>
        <div>
          <button type="button" className="secondary" onClick={close}>{uiText(en.cancel)}</button>
          <button type="button" className="primary" autoFocus disabled={Boolean(blocked)} onClick={() => { close(); rewind(choice); }}>{uiText(en.rewind)}</button>
        </div>
      </div> : rewindChoices.map(item => <button type="button" key={item.scope}
        disabled={Boolean(blocked) || (item.scope !== 'chat' && !checkpoints)}
        title={item.scope !== 'chat' && !checkpoints ? uiText(en.no_files_were_changed_after_this_message) : undefined}
        onClick={() => setChoice(item.scope)}>{uiText(item.label)}</button>)}
    </div>
  </details>;
}
