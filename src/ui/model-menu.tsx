import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useRef, useState } from 'react';
import type { Connection } from '../shared';
import { keepRestoredFocus } from './focus-return';
import { moveFocus } from './keyboard';
import { shortCount } from './short-count';
import { Icon, OrbitIndicator } from './visuals';

interface Props {
  connections: Connection[];
  selected?: Connection;
  model?: string;
  open: boolean;
  toggle: () => void;
  choose: (id: string, model: string) => void;
  settings: () => void;
  /** What a local server loaded the selected model with. */
  loaded?: number;
  /** Text to search for when the menu opens, as typed after /model. */
  query?: string;
}

type Models = { status: 'loading' | 'error' } | { status: 'ready'; names: string[] };

export function ModelMenu({ connections, selected, model, open, toggle, choose, settings, loaded, query }: Props) {
  const chip = useRef<HTMLButtonElement>(null);
  return <div className="model-menu" onKeyDown={event => {
    if (!open) return;
    if (event.key === 'ArrowDown' && event.target === chip.current) {
      event.preventDefault();
      event.currentTarget.querySelector<HTMLElement>('.model-groups button:not(:disabled), .model-groups input')?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      toggle();
      chip.current?.focus();
      keepRestoredFocus();
    }
  }}>
    <button ref={chip} type="button" className="model-chip" aria-haspopup="true" aria-expanded={open} onClick={toggle}>
      <span>{model ?? selected?.model ?? uiText(en.choose_a_model)}</span><Icon name="down" size={16}/>
    </button>
    {open && <ModelGroups connections={connections} selected={selected} model={model} choose={choose} settings={settings} loaded={loaded} query={query}/>}
  </div>;
}

function ModelGroups({ connections, selected, model, choose, settings, loaded, query: initialQuery = '' }: Omit<Props, 'open' | 'toggle'>) {
  const [available, setAvailable] = useState<Record<string, Models>>({});
  const [query, setQuery] = useState(initialQuery);
  const requests = useRef(new Map<string, symbol>());
  async function load(item: Connection) {
    const token = Symbol();
    requests.current.set(item.id, token);
    const isCurrent = () => requests.current.get(item.id) === token;
    setAvailable(previous => ({ ...previous, [item.id]: { status: 'loading' } }));
    try {
      const result = await window.orbit.models(item);
      if (!isCurrent()) return;
      const models: Models = result.ok ? { status: 'ready', names: result.value } : { status: 'error' };
      setAvailable(previous => ({ ...previous, [item.id]: models }));
    } catch {
      if (isCurrent()) setAvailable(previous => ({ ...previous, [item.id]: { status: 'error' } }));
    }
  }
  useEffect(() => {
    for (const item of connections) void load(item);
    return () => { requests.current.clear(); };
  }, [connections]);

  const names = (item: Connection, group?: Models) =>
    group?.status === 'ready' ? Array.from(new Set([item.model, ...group.names])).filter(Boolean) : [];
  const filter = query.trim().toLocaleLowerCase();
  const allReady = connections.length > 0 && connections.every(item => available[item.id]?.status === 'ready');
  const anyMatch = connections.some(item => names(item, available[item.id]).some(name => name.toLocaleLowerCase().includes(filter)));
  return <div className="flyout model-groups" role="group" aria-label={uiText(en.models)} onKeyDown={event => moveFocus(event)}>
    {connections.length > 0 && <label className="model-search"><Icon name="search" size={16}/>
      <input aria-label={uiText(en.search_models)} placeholder={uiText(en.search_available_models)} value={query} autoFocus={Boolean(initialQuery)} onChange={event => setQuery(event.target.value)}/>
    </label>}
    <div className="model-results scroll">
      {connections.map(item => {
        const group = available[item.id];
        const rows = names(item, group).filter(name => name.toLocaleLowerCase().includes(filter));
        if (filter && group?.status === 'ready' && !rows.length) return null;
        return <section key={item.id} aria-label={item.name}>
          <h2 className="model-provider-heading">{item.name}{selected?.id === item.id && <small>{uiText(en.current_connection)}</small>}</h2>
          {(!group || group.status === 'loading') && <div className="model-state" role="status"><span aria-hidden="true"><OrbitIndicator size={16}/></span><span>{uiText(en.loading_models_cc8b46)}</span></div>}
          {group?.status === 'error' && <div className="model-state"><span role="alert">{uiText(en.couldn_t_load_models_for_this_connection)}</span>
            <button type="button" onClick={() => void load(item)}>{uiText(en.try_again)}</button>
          </div>}
          {!filter && group?.status === 'ready' && !rows.length && <p className="model-empty">{uiText(en.no_models_here_yet_check_this_connection_in_settings)}</p>}
          {rows.length > 0 && <div role="radiogroup" aria-label={item.name + ' models'}>{rows.map(name => <button type="button" role="radio" key={name}
            aria-checked={selected?.id === item.id && name === (model ?? selected.model)} onClick={() => choose(item.id, name)}>
            <span>{name}{selected?.id === item.id && name === (model ?? selected.model) && (loaded || item.contextTokens)
              ? <small className="model-context-hint">{loaded ? uiText(en.context_loaded, shortCount(loaded)) : uiText(en.context, item.contextTokens!.toLocaleString())}</small> : null}</span>
            {selected?.id === item.id && name === (model ?? selected.model) && <Icon name="check" size={16}/>}
          </button>)}</div>}
        </section>;
      })}
      {connections.length === 0 && <p className="model-empty">{uiText(en.no_model_connections_yet_add_a_local_model_or)}</p>}
      {allReady && filter && !anyMatch &&
        <p className="model-empty" role="status">{uiText(en.no_available_model_matches_this_search_try_a_shorter)}</p>}
    </div>
    <button className="manage-models" type="button" onClick={settings}>{uiText(en.manage_connections)}</button>
  </div>;
}
