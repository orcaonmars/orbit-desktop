import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useState } from 'react';
import type { PluginInfo, PluginReview } from '../shared';
import { Icon } from './visuals';
import { ErrorNote } from './error-note';

const count = (value: number, one: string, many: string) => value + ' ' + (value === 1 ? one : many);
const statusText: Record<PluginInfo['status'], string> = {
  ready: '', changed: 'Changed since you installed it, so it is off. Install it again to review it.',
  missing: 'Its files are missing, so it is off. Install it again or remove it.',
};

function Contents({ plugin }: { plugin: Pick<PluginReview, 'skills' | 'agents'> }) {
  return <ul className="plugin-contents">
    {plugin.skills.map(skill => <li key={'skill-' + skill.name}><span className="plugin-kind">{uiText(en.skill)}</span><strong>{skill.name}</strong> {skill.description}</li>)}
    {plugin.agents.map(agent => <li key={'agent-' + agent.name}><span className="plugin-kind">{uiText(en.sub_agent)}</span><strong>{agent.name}</strong> {agent.description}</li>)}
  </ul>;
}

/** Install, switch off and remove plugins. A plugin adds skills and sub-agents and never runs code. */
export function Plugins({ note, initialReview = false }: { note: (text: string, failed?: boolean) => void; initialReview?: boolean }) {
  const [plugins, setPlugins] = useState<PluginInfo[]>();
  const [review, setReview] = useState<PluginReview>();
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void window.orbit.plugins().then(result => {
      if (!active) return;
      if (result.ok) setPlugins(result.value);
      else setLoadError(result.error);
    }).catch(() => { if (active) setLoadError('The plugin list could not open. Try again.'); });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => {
    let active = true;
    if (initialReview) void window.orbit.reviewPlugin().then(result => {
      if (!active) return;
      if (result.ok) setReview(result.value);
      else note(result.error, true);
    }).catch(() => { if (active) note('Choose the plugin folder again to review it.', true); });
    return () => { active = false; };
  }, [initialReview]);
  async function act(run: () => Promise<{ ok: true; value: PluginInfo[] } | { ok: false; error: string }>, done: string) {
    setBusy(true);
    const result = await run().catch(() => ({ ok: false as const, error: 'That plugin change did not finish. Check the list and try again.' }));
    setBusy(false);
    if (!result.ok) { note(result.error, true); return false; }
    setPlugins(result.value);
    note(done);
    return true;
  }
  async function choose() {
    setBusy(true);
    note('Choose a plugin folder…');
    const result = await window.orbit.reviewPlugin()
      .catch(() => ({ ok: false as const, error: 'Orbit could not open that folder. Choose it again to review the plugin.' }));
    setBusy(false);
    if (!result.ok) { note(result.error, true); return; }
    note('');
    setReview(result.value);
  }
  return <>
    <section className="setting-card">
      <div className="section-label"><span className="section-icon"><Icon name="bolt"/></span><div><h2>{uiText(en.plugins)}</h2>
        <p>{uiText(en.a_plugin_adds_skills_and_sub_agents_from_a)}</p></div></div>
      {review ? <div className="plugin-review" role="group" aria-label={'Review ' + review.name}>
        <h3>{review.replaces ? 'Update ' + review.name + ' from ' + review.replaces + ' to ' + review.version : 'Install ' + review.name + ' ' + review.version}</h3>
        <p className="muted">{review.publisher ? 'From ' + review.publisher + ' · ' : ''}{review.description}</p>
        <Contents plugin={review}/>
        <p className="muted">{uiText(en.orbit_copies_these_files_into_its_data_folder_and)}{review.skipped ? count(review.skipped, 'other file stays', 'other files stay') + ' behind. ' : ''}{uiText(en.read_the_instructions_before_you_install_a_model_follows)}</p>
        <div className="form-actions"><button className="secondary" disabled={busy} onClick={() => setReview(undefined)}>{uiText(en.cancel)}</button>
          <button className="primary" disabled={busy || !plugins} onClick={() => void act(() => window.orbit.installPlugin(review.digest), (review.replaces ? 'Updated ' : 'Installed ') + review.name + '.').then(ok => ok && setReview(undefined))}>{review.replaces ? uiText(en.update) : uiText(en.install)}</button></div>
      </div> : <button className="secondary" disabled={busy || !plugins} onClick={() => void choose()}>{uiText(en.add_a_plugin_folder)}</button>}
    </section>
    <section className="setting-card">
      <div className="section-label"><span className="section-icon"><Icon name="book"/></span><div><h2>{uiText(en.installed_plugins)}</h2>
        <p>{uiText(en.your_own_skills_and_sub_agents_win_over_a)}</p></div></div>
      {loadError ? <div className="plugin-retry">
        <ErrorNote error={loadError}/>
        <button type="button" className="secondary" onClick={() => { setLoadError(''); setAttempt(value => value + 1); }}>{uiText(en.try_again)}</button>
      </div> : !plugins ? <p className="muted" role="status">{uiText(en.loading_plugins)}</p>
        : !plugins.length ? <p className="muted">{uiText(en.no_plugins_yet_choose_add_a_plugin_folder_to)}</p> :
        <div className="saved-list">{plugins.map(plugin => <article className="plugin-card" key={plugin.name}>
          <header><div><strong>{plugin.name}</strong> <span className="muted">{plugin.version}{plugin.publisher ? ' · ' + plugin.publisher : ''}</span></div>
            <div className="plugin-actions">
              <label className="checkbox"><input type="checkbox" checked={plugin.enabled && plugin.status === 'ready'} disabled={busy || (plugin.status !== 'ready' && !plugin.enabled)}
                onChange={event => void act(() => window.orbit.pluginEnabled(plugin.name, event.target.checked), plugin.name + (event.target.checked ? ' is on.' : ' is off.'))}/>{uiText(en.on)}</label>
              <button className="secondary" disabled={busy} onClick={() => void act(() => window.orbit.removePlugin(plugin.name), 'Removed ' + plugin.name + '.')}>{uiText(en.remove)}</button>
            </div></header>
          {plugin.description && <p className="muted">{plugin.description}</p>}
          {plugin.status !== 'ready' ? <p className="plugin-warning" role="note">{statusText[plugin.status]}</p> : <Contents plugin={plugin}/>}
        </article>)}</div>}
    </section>
  </>;
}
