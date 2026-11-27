import { Fragment, useEffect, useRef, useState } from 'react';
import type { Connection } from '../shared';
import { replyModels } from '../comparison';
import { Icon } from './visuals';

export function BranchArrows({ siblings, id, onMove, disabled }: {
  siblings: string[]; id: string; onMove: (offset: -1 | 1) => void; disabled: boolean;
}) {
  if (siblings.length < 2) return null;
  const index = siblings.indexOf(id);
  return <span className="branch-arrows" aria-label={'Version ' + (index + 1) + ' of ' + siblings.length}>
    <button className="icon-plain" type="button" aria-label="Previous version" title="Previous version"
      disabled={disabled || index < 1} onClick={() => onMove(-1)}><Icon name="left" size={14}/></button>
    <span>{index + 1} / {siblings.length}</span>
    <button className="icon-plain" type="button" aria-label="Next version" title="Next version"
      disabled={disabled || index >= siblings.length - 1} onClick={() => onMove(1)}><Icon name="right" size={14}/></button>
  </span>;
}

export function CopyMessage({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    if (!(await window.orbit.copy(text)).ok) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }
  return <button className="icon-plain" type="button" aria-label={copied ? 'Copied' : 'Copy'}
    title={copied ? 'Copied' : 'Copy'} onClick={() => void copy()}>
    <Icon name={copied ? 'check' : 'copy'} size={17}/>
  </button>;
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
    <summary className="icon-plain" aria-label="Try again" title="Try again" onClick={event => { if (disabled) event.preventDefault(); }}>
      <Icon name="retry" size={17}/>
    </summary>
    <div className="flyout">
      <button type="button" onClick={() => run()}>Try again</button>
      {(['retry', 'compare'] as const).map(choice => <Fragment key={choice}>
        <button type="button" disabled={!connection || disabled} aria-expanded={expanded === choice} onClick={() => {
          setExpanded(expanded === choice ? undefined : choice);
          if (!models && expanded !== choice) void load();
        }}>{choice === 'retry' ? 'Try with another model' : 'Compare with another model'} <Icon name="right" size={14}/></button>
        {expanded === choice && <div className="retry-models scroll">
          {loading && <p className="muted" role="status">Loading models</p>}
          {failed && <><p className="muted">Couldn't load models</p><button type="button" onClick={() => void load()}>Retry</button></>}
          {models?.map(item => <button type="button" key={item} disabled={disabled || (choice === 'compare' && item === model)}
            onClick={() => {
              if (choice === 'retry') { run(undefined, item); return; }
              if (menu.current) menu.current.open = false;
              setExpanded(undefined);
              compare(item);
            }}>{item}</button>)}
        </div>}
      </Fragment>)}
      <button type="button" onClick={() => run('shorter')}>Shorter</button>
      <button type="button" onClick={() => run('longer')}>Longer</button>
    </div>
  </details>;
}
