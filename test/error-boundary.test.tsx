import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Children, isValidElement, useState, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { screenErrorMarker, screenErrorMessage } from '../src/friendly-error';
import { ErrorBoundary, errorDetails, ScreenError } from '../src/ui/error-boundary';

vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});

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

it.each([
  { kind: 'Error', thrown: new Error('fixture-only-error-message') },
  { kind: 'string', thrown: 'fixture-only-thrown-string' },
])('logs only the fixed marker for a thrown $kind', ({ thrown }) => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const boundary = new ErrorBoundary({ children: null });
  const setState = vi.spyOn(boundary, 'setState').mockImplementation(() => {});
  const fixtureStack = '\n    at FixtureOnlyScreen (fixture-only.tsx:5:7)\n';
  boundary.componentDidCatch(thrown, { componentStack: fixtureStack });
  expect(setState).toHaveBeenCalledExactlyOnceWith({ componentStack: fixtureStack });
  expect(logged.mock.calls).toEqual([[screenErrorMarker]]);
});

function findCopyDetailsClick(node: ReactNode): (() => void) | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(child)) continue;
    if (child.type === 'button' && child.props.children === 'Copy details') return child.props.onClick;
    const nested = findCopyDetailsClick(child.props.children);
    if (nested) return nested;
  }
}

it('passes unchanged details to the copy sink only when Copy details is clicked', async () => {
  const details = errorDetails(new Error('fixture-only-copy-details'), stack);
  const copy = vi.fn(async (_text: string) => {});
  const setCopyStatus = vi.fn();
  vi.mocked(useState).mockReturnValueOnce([undefined, setCopyStatus]);

  const click = findCopyDetailsClick(ScreenError({ details, reload: () => {}, copy }));
  expect(copy).not.toHaveBeenCalled();
  if (!click) throw new Error('Copy details control missing');
  click();
  await Promise.resolve();
  expect(copy).toHaveBeenCalledExactlyOnceWith(details);
  expect(setCopyStatus).toHaveBeenCalledWith('done');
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
