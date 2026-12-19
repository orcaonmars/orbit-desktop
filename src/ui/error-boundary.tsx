import * as en from './locales/en';
import { message as uiText } from './locale';
import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { screenErrorMarker, screenErrorMessage } from '../friendly-error';
import './error-boundary.css';

/** The text that Copy details puts on the clipboard: the error and where in the screen it happened. */
export function errorDetails(error: unknown, componentStack?: string | null): string {
  const text = error instanceof Error ? (error.name && error.name !== 'Error' ? error.name + ': ' : '') + error.message : String(error);
  const stack = componentStack?.split('\n').map(line => line.trimEnd()).filter(line => line.trim()).join('\n');
  return stack ? text + '\n\nWhere it happened:\n' + stack : text;
}

type FallbackProps = { details: string; reload: () => void; copy?: (text: string) => Promise<void> };

/** A calm full-page message in place of a screen that crashed. The details stay out of the headline. */
export function ScreenError({ details, reload, copy }: FallbackProps) {
  const [copied, setCopied] = useState<'done' | 'failed'>();
  const copyDetails = () => {
    const write = copy ?? (text => navigator.clipboard.writeText(text));
    void write(details).then(() => setCopied('done'), () => setCopied('failed'));
  };
  return <main className="screen-error" role="alert" aria-labelledby="screen-error-title">
    <h1 id="screen-error-title">{screenErrorMessage}</h1>
    <p className="muted">{uiText(en.reload_to_keep_working_if_it_happens_again_copy)}</p>
    <div className="form-actions">
      <button type="button" className="secondary" onClick={copyDetails}>{copied === 'done' ? uiText(en.copied) : uiText(en.copy_details)}</button>
      <button type="button" className="primary" autoFocus onClick={reload}>{uiText(en.reload)}</button>
    </div>
    {copied === 'failed' && <p className="muted" role="status">{uiText(en.orbit_couldn_t_copy_the_details_try_again)}</p>}
  </main>;
}

type BoundaryProps = { children: ReactNode; reload?: () => void };
type BoundaryState = { error?: unknown; componentStack?: string | null };

/** Catches a screen that throws while rendering, logs it for diagnostics and shows ScreenError instead of a blank window. */
export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = {};

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    this.setState({ componentStack: info.componentStack });
    // The main process counts lines that start with the marker. The rest stays in the renderer's console.
    console.error(screenErrorMarker, errorDetails(error, info.componentStack));
  }

  render() {
    if (!('error' in this.state)) return this.props.children;
    const reload = this.props.reload ?? (() => location.reload());
    return <ScreenError details={errorDetails(this.state.error, this.state.componentStack)} reload={reload}/>;
  }
}
