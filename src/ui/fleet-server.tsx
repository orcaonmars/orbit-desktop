import { useEffect, useRef, useState } from 'react';
import type { FleetServer } from '../fleet-types';
import { ErrorNote } from './error-note';
import * as en from './locales/en';
import { message as uiText } from './locale';
import { Note } from './text';

/** Asks for a folder on a server and connects once, with the owner's own ssh, to find it. */
export function ServerForm({ chosen, cancel }: { chosen: (server: FleetServer) => void; cancel: () => void }) {
  const [host, setHost] = useState('');
  const [path, setPath] = useState('');
  const [error, setError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const shown = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  const connect = async () => {
    setError('');
    setConnecting(true);
    const reply = await window.orbit.fleetCheckServer(host, path).catch(() => undefined);
    // Closed in the meantime: the answer no longer chooses anything.
    if (!shown.current) return;
    setConnecting(false);
    if (reply?.ok) chosen(reply.value); else setError(reply?.error ?? uiText(en.fleet_server_failed));
  };
  return <div className="fleet-wide fleet-form fleet-server" role="group" aria-label={uiText(en.fleet_server_use)}>
    <label>{uiText(en.fleet_server_host)}<input value={host} autoFocus autoComplete="off" spellCheck={false} maxLength={320} placeholder="devbox" onChange={event => setHost(event.target.value)}/></label>
    <label>{uiText(en.fleet_server_path)}<input value={path} autoComplete="off" spellCheck={false} maxLength={1024} placeholder="~/project" onChange={event => setPath(event.target.value)}/></label>
    <div className="fleet-wide"><Note className="hint">{uiText(en.fleet_server_help)}</Note></div>
    {error && <div className="fleet-wide"><ErrorNote error={error}/></div>}
    <div className="fleet-wide fleet-row-actions">
      <button type="button" className="secondary" disabled={connecting || !host.trim() || !path.trim()} onClick={() => void connect()}>{uiText(connecting ? en.fleet_server_connecting : en.fleet_server_connect)}</button>
      <button type="button" className="secondary" onClick={cancel}>{uiText(en.cancel)}</button>
    </div>
  </div>;
}
