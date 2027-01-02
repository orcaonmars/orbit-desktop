import * as en from './locales/en';
import { message as uiText, translatedIssue } from './locale';
import { useEffect, useState } from 'react';
import type { Pagoda } from '../shared';

export function subscribeToUpdates(orbit: Pick<Pagoda, 'onUpdateReady' | 'updateReady'>, setReady: (ready: boolean) => void) {
  let waiting = true;
  const unsubscribe = orbit.onUpdateReady(value => { waiting = false; setReady(value); });
  void orbit.updateReady().then(result => { if (waiting && result.ok) setReady(result.value); }).catch(() => {});
  return () => { waiting = false; unsubscribe(); };
}

/** No notification or progress UI during checks. Only a verified download gets an action. */
export function UpdateAction({ busy, hasDrafts, notify }: {
  busy: boolean; hasDrafts: () => boolean; notify: (message: string) => void;
}) {
  const [ready, setReady] = useState(false);
  const [restarting, setRestarting] = useState(false);
  useEffect(() => subscribeToUpdates(window.orbit, setReady), []);

  async function restart() {
    if (!ready || busy || restarting) return;
    setRestarting(true);
    try {
      const result = await window.orbit.restartToUpdate(hasDrafts());
      // Main reports a fixed English sentence. The Chinese catalog translates the known ones.
      if (!result.ok) notify(translatedIssue(result.error));
    } catch { notify(uiText(en.l10n_orbit_couldn_t_restart_try_again_later)); }
    finally { setRestarting(false); }
  }
  return ready ? <button type="button" className="primary restart-update" disabled={busy || restarting}
    title={busy ? uiText(en.finish_or_pause_your_work_before_restarting) : uiText(en.restart_orbit_to_install_the_downloaded_update)}
    onClick={() => void restart()}>{restarting ? uiText(en.restarting) : uiText(en.restart_to_update)}</button> : null;
}
