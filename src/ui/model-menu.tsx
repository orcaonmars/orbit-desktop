import * as en from './locales/en';
import { message as uiText, type English } from './locale';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Connection } from '../shared';
import { recommendedEffort, strengthOf, takesEffort } from '../model-notes';
import { standardPrice } from '../model-prices';
import { efforts, type Effort } from '../preferences';
import { keepRestoredFocus } from './focus-return';
import { moveFocus } from './keyboard';
import { favoriteModels, isFavorite, recentModels, toggleFavorite, type Choice } from './model-choices';
import { effortLabels } from './effort-labels';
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
  /** How long the chosen model thinks. Missing means the model decides. */
  effort?: Effort;
  setEffort?: (level?: Effort) => void;
}

const strengths = { code: en.strength_code, thinks: en.strength_thinks, images: en.strength_images, fast: en.strength_fast, hard: en.strength_hard, everyday: en.strength_everyday } as const;
const dollars = (value: number) => '$' + (Number.isInteger(value) ? value : value.toFixed(2));
const priceOf = (item: Connection, name: string) => {
  const price = standardPrice(item.kind, name);
  return price && dollars(price.input) + ' / ' + dollars(price.output);
};

type Models = { status: 'loading' | 'error' } | { status: 'ready'; names: string[] };

export function ModelMenu({ connections, selected, model, open, toggle, choose, settings, loaded, query, effort, setEffort }: Props) {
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
    {open && <ModelGroups connections={connections} selected={selected} model={model} choose={choose} settings={settings} loaded={loaded} query={query} effort={effort} setEffort={setEffort}/>}
  </div>;
}

function ModelGroups({ connections, selected, model, choose, settings, loaded, query: initialQuery = '', effort, setEffort }: Omit<Props, 'open' | 'toggle'>) {
  const [available, setAvailable] = useState<Record<string, Models>>({});
  const [query, setQuery] = useState(initialQuery);
  // The order stays as it was when the menu opened, so no row moves under the pointer.
  const [recent] = useState(recentModels), [favorites] = useState(favoriteModels), [starred, setStarred] = useState(favorites);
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
  const current = model ?? selected?.model;
  const isCurrent = (item: Connection, name: string) => selected?.id === item.id && name === current;
  /** Saved choices whose connection is still here and still offers the model. */
  const kept = (choices: readonly Choice[]) => choices.flatMap(([id, name]) => {
    const item = connections.find(other => other.id === id), group = available[id];
    return item && (group?.status !== 'ready' || names(item, group).includes(name)) ? [{ item, name }] : [];
  });
  const top = filter ? [] : [{ title: en.recent_models as English, rows: kept(recent.filter(choice => !isFavorite(favorites, choice))) }, { title: en.favorite_models as English, rows: kept(favorites) }];
  const above = (item: Connection, name: string) => top.some(({ rows }) => rows.some(row => row.item.id === item.id && row.name === name));
  const priced = connections.some(item => names(item, available[item.id]).some(name => priceOf(item, name)));
  function moveInList(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement, row = target.closest('.model-row');
    if (event.key === 'Enter' && target.tagName === 'INPUT') {
      event.preventDefault();
      if (filter) event.currentTarget.querySelector<HTMLElement>('.model-row [role=radio]')?.click();
    } else if (row && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      row.querySelector<HTMLElement>(event.key === 'ArrowRight' ? '[data-beside]' : '[role=radio]')?.focus();
    } else {
      if (row && target.matches('[data-beside]') && event.key.startsWith('Arrow')) row.querySelector<HTMLElement>('[role=radio]')?.focus();
      moveFocus(event);
    }
  }
  const row = (item: Connection, name: string, withProvider = false) => {
    const strength = strengthOf(name), price = priceOf(item, name), chosen = isCurrent(item, name), star = isFavorite(starred, [item.id, name]);
    return <div className="model-row" key={item.id + name}>
      <button type="button" role="radio" aria-checked={chosen} onClick={() => choose(item.id, name)}>
        <span>{name}{withProvider && <> <small className="model-from">{item.name}</small></>}
          {strength && <small className="model-context-hint">{uiText(strengths[strength])}</small>}
          {chosen && (loaded || item.contextTokens)
            ? <small className="model-context-hint">{loaded ? uiText(en.context_loaded, shortCount(loaded)) : uiText(en.context, item.contextTokens!.toLocaleString())}</small> : null}</span>
        {price && <small className="model-price">{price}</small>}
        {chosen && <Icon name="check" size={16}/>}
      </button>
      <button type="button" data-beside className="model-star" aria-pressed={star} aria-label={uiText(en.favorite_model, name)} title={uiText(star ? en.favorite_remove : en.favorite_add)}
        onClick={() => setStarred(toggleFavorite(item.id, name))}><Icon name="star" size={16}/></button>
    </div>;
  };
  return <div className="flyout model-groups" role="group" aria-label={uiText(en.models)} onKeyDown={moveInList}>
    {connections.length > 0 && <label className="model-search"><Icon name="search" size={16}/>
      <input aria-label={uiText(en.search_models)} placeholder={uiText(en.search_available_models)} value={query} autoFocus onChange={event => setQuery(event.target.value)}/>
    </label>}
    <div className="model-results scroll">
      {top.map(({ title, rows }) => rows.length > 0 && <section key={title} aria-label={uiText(title)}>
        <h2 className="model-provider-heading">{uiText(title)}</h2>
        <div role="group" aria-label={uiText(title)}>{rows.map(({ item, name }) => row(item, name, true))}</div>
      </section>)}
      {connections.map(item => {
        const group = available[item.id];
        const all = names(item, group), rows = all.filter(name => name.toLocaleLowerCase().includes(filter) && !above(item, name));
        if (group?.status === 'ready' && !rows.length && (filter || all.length)) return null;
        return <section key={item.id} aria-label={item.name}>
          <h2 className="model-provider-heading">{item.name}{selected?.id === item.id && <small>{uiText(en.current_connection)}</small>}</h2>
          {(!group || group.status === 'loading') && <div className="model-state" role="status"><span aria-hidden="true"><OrbitIndicator size={16}/></span><span>{uiText(en.loading_models_cc8b46)}</span></div>}
          {group?.status === 'error' && <div className="model-state"><span role="alert">{uiText(en.couldn_t_load_models_for_this_connection)}</span>
            <button type="button" onClick={() => void load(item)}>{uiText(en.try_again)}</button>
          </div>}
          {!filter && group?.status === 'ready' && !rows.length && <p className="model-empty">{uiText(en.no_models_here_yet_check_this_connection_in_settings)}</p>}
          {rows.length > 0 && <div role="group" aria-label={uiText(en.models_of, item.name)}>{rows.map(name => row(item, name))}</div>}
        </section>;
      })}
      {connections.length === 0 && <p className="model-empty">{uiText(en.no_model_connections_yet_add_a_local_model_or)}</p>}
      {allReady && filter && !anyMatch &&
        <p className="model-empty" role="status">{uiText(en.no_available_model_matches_this_search_try_a_shorter)}</p>}
    </div>
    {priced && <p className="model-prices">{uiText(en.model_prices)}</p>}
    {setEffort && selected && current && takesEffort({ kind: selected.kind, model: current }) && <div className="model-effort" role="group" aria-label={uiText(en.reasoning_effort)}>
      <span>{uiText(en.effort)} <small>{uiText(en.effort_recommended, uiText(effortLabels[recommendedEffort(current)]))}</small></span>
      <div>{efforts.map(level => <button type="button" key={level} aria-pressed={effort === level} onClick={() => setEffort(effort === level ? undefined : level)}>{uiText(effortLabels[level])}</button>)}</div>
    </div>}
    <button className="manage-models" type="button" onClick={settings}>{uiText(en.manage_connections)}</button>
  </div>;
}
