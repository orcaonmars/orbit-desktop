import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { screenErrorMarker, screenErrorMessage } from '../src/friendly-error';
import { ErrorBoundary, errorDetails, ScreenError } from '../src/ui/error-boundary';

afterEach(() => { vi.restoreAllMocks(); });

const stack = '\n    at Broken (index.tsx:10:3)\n    at App (index.tsx:20:5)  \n';

it('shows a calm headline with Reload and Copy details, and keeps the details out of it', () => {
  const screen = renderToStaticMarkup(<ScreenError details={'TypeError: x is undefined' + stack} reload={() => {}}/>);
  expect(screen).toContain('<h1 id="screen-error-title">' + screenErrorMessage + '</h1>');
  expect(screen).toContain('role="alert"');
  expect(screen).toContain('>Reload</button>');
  expect(screen).toContain('>Copy details</button>');
  expect(screen).not.toContain('x is undefined');
  expect(screen).not.toContain('Broken');
  expect(screen).not.toMatch(/!|—/);
});

it('puts the error and the component stack in the copied details', () => {
  const details = errorDetails(new TypeError('x is undefined'), stack);
  expect(details).toBe('TypeError: x is undefined\n\nWhere it happened:\n    at Broken (index.tsx:10:3)\n    at App (index.tsx:20:5)');
  expect(errorDetails(new Error('Plain'))).toBe('Plain');
  expect(errorDetails('thrown text', null)).toBe('thrown text');
});

it('renders its children until a screen throws, then the fallback', () => {
  const boundary = new ErrorBoundary({ children: <p>Chats</p> });
  expect(renderToStaticMarkup(<>{boundary.render()}</>)).toBe('<p>Chats</p>');
  boundary.state = { ...ErrorBoundary.getDerivedStateFromError(new Error('Broken screen')), componentStack: stack };
  const screen = renderToStaticMarkup(<>{boundary.render()}</>);
  expect(screen).toContain(screenErrorMessage);
  expect(screen).not.toContain('Broken screen');
});

it('falls back even when a screen throws undefined', () => {
  const boundary = new ErrorBoundary({ children: <p>Chats</p> });
  boundary.state = ErrorBoundary.getDerivedStateFromError(undefined);
  expect(renderToStaticMarkup(<>{boundary.render()}</>)).toContain(screenErrorMessage);
});

it('logs the crash with the marker the main process counts', () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const boundary = new ErrorBoundary({ children: null });
  const setState = vi.spyOn(boundary, 'setState').mockImplementation(() => {});
  boundary.componentDidCatch(new Error('Broken screen'), { componentStack: stack });
  expect(setState).toHaveBeenCalledWith({ componentStack: stack });
  expect(logged).toHaveBeenCalledOnce();
  expect(logged.mock.calls[0][0]).toBe(screenErrorMarker);
  expect(String(logged.mock.calls[0][1])).toContain('Broken screen');
});

it('wraps the app root in the boundary', () => {
  const source = readFileSync(resolve('src/ui/index.tsx'), 'utf8').replace(/\r\n/g, '\n');
  expect(source).toMatch(/const renderOrbit = \(\) => root\.render\(<ErrorBoundary>[\s\S]*<\/ErrorBoundary>\);/);
  expect(source).toContain('subscribeLocale(renderOrbit)');
  expect(source).toContain('renderOrbit();');
});

it('counts a logged screen crash in diagnostics', () => {
  const source = readFileSync(resolve('src/main/index.ts'), 'utf8').replace(/\r\n/g, '\n');
  expect(source).toContain("details.message.startsWith(screenErrorMarker)) diagnostics?.record('renderer-error')");
});
