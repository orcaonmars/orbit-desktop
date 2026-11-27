import { useEffect, useState } from 'react';
import type { Connection } from '../shared';
import { Icon, OrbitIndicator } from './visuals';

interface Props {
  connections: Connection[];
  selected?: Connection;
  model?: string;
  open: boolean;
  toggle: () => void;
  choose: (id: string, model: string) => void;
  settings: () => void;
}

type Models = { status: 'loading' | 'error' } | { status: 'ready'; names: string[] };

export function ModelMenu({ connections, selected, model, open, toggle, choose, settings }: Props) {
  return <div className="model-menu">
    <button className="model-chip" aria-expanded={open} onClick={toggle}>
      <span>{model ?? selected?.model ?? 'Choose a model'}</span><Icon name="down" size={16}/>
    </button>
    {open && <ModelGroups connections={connections} selected={selected} model={model} choose={choose} settings={settings}/>}
  </div>;
}

function ModelGroups({ connections, selected, model, choose, settings }: Omit<Props, 'open' | 'toggle'>) {
  const [available, setAvailable] = useState<Record<string, Models>>({});
  const [query, setQuery] = useState('');
  async function load(item: Connection, isCurrent: () => boolean = () => true) {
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
    let current = true;
    for (const item of connections) void load(item, () => current);
    return () => { current = false; };
  }, [connections]);

  const names = (item: Connection, group?: Models) =>
    group?.status === 'ready' ? Array.from(new Set([item.model, ...group.names])).filter(Boolean) : [];
  const count = connections.reduce((total, item) => total + names(item, available[item.id]).length, 0);
  const filter = query.trim().toLocaleLowerCase();
  return <div className="flyout model-groups" aria-label="Models">
    {connections.length > 0 && <label className="model-search"><Icon name="search" size={16}/>
      <input aria-label="Search models" placeholder="Search available models" value={query} onChange={event => setQuery(event.target.value)}/>
    </label>}
    <div className="model-results scroll">
      {connections.map(item => {
        const group = available[item.id];
        const rows = names(item, group).filter(name => name.toLocaleLowerCase().includes(filter));
        if (filter && group?.status === 'ready' && !rows.length) return null;
        return <section key={item.id} aria-label={item.name}>
          <h2 className="model-provider-heading">{item.name}{selected?.id === item.id && <small>Current connection</small>}</h2>
          {(!group || group.status === 'loading') && <div className="model-state"><OrbitIndicator size={16}/></div>}
          {group?.status === 'error' && <div className="model-state"><span>Couldn't load models</span>
            <button type="button" onClick={() => void load(item)}>Retry</button>
          </div>}
          {rows.map(name => <button type="button" key={name} onClick={() => choose(item.id, name)}>
            <span>{name}{selected?.id === item.id && name === (model ?? selected.model) && item.contextTokens
              ? <small className="model-context-hint">Context: {item.contextTokens.toLocaleString()} tokens</small> : null}</span>
            {selected?.id === item.id && name === (model ?? selected.model) && <Icon name="check" size={16}/>}
          </button>)}
        </section>;
      })}
      {connections.length === 0 && <p className="model-empty">No model connections yet. Add a local model or provider in Settings.</p>}
      {count > 0 && filter && !connections.some(item => names(item, available[item.id]).some(name => name.toLocaleLowerCase().includes(filter))) &&
        <p className="model-empty">No available model matches this search.</p>}
    </div>
    <button className="manage-models" type="button" onClick={settings}>Manage connections</button>
  </div>;
}
