import * as en from './locales/en';
import { message as uiText } from './locale';
import { useId, type ReactNode } from 'react';

/** The only disclosure a Settings section has. Safety switches and their warnings stay outside it. */
export function Advanced({ section, status, children }: { section: string; status?: string; children: ReactNode }) {
  return <details className="settings-options" onInvalid={event => { event.currentTarget.open = true; }}>
    <summary>{uiText(en.advanced)}<span className="visually-hidden"> · {section}</span>{status && <span className="muted"> · {status}</span>}</summary>
    {children}
  </details>;
}

/** One named part of an Advanced disclosure. */
export function AdvancedGroup({ title, className, children }: { title: ReactNode; className?: string; children: ReactNode }) {
  const id = useId();
  return <div className={'settings-group' + (className ? ' ' + className : '')} role="group" aria-labelledby={id}>
    <h3 id={id}>{title}</h3>
    {children}
  </div>;
}
