import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ModelMenu } from '../src/ui/model-menu';
import type { Connection } from '../src/shared';

const connection: Connection = {
  id: 'test-local', kind: 'lmstudio', name: 'Local model', model: 'Synthetic fixture model',
  url: 'http://127.0.0.1:1234/v1', contextTokens: 16000,
};

describe('model-picker D2 UX', () => {
  it('has keyboard-reachable search, clear current source, and management action', () => {
    const html = renderToStaticMarkup(createElement(ModelMenu, {
      connections: [connection], selected: connection, open: true,
      toggle: () => {}, choose: () => {}, settings: () => {},
    }));
    expect(html).toContain('Search available models');
    expect(html).toContain('Current');
    expect(html).toContain('Local model');
    expect(html).toContain('Manage models');
    expect(html).toContain('Loading models…');
    expect(html).not.toContain('No available model matches');
    expect(html).not.toContain('No models here yet.');
  });
  it('offers setup for no connections', () => {
    const html = renderToStaticMarkup(createElement(ModelMenu, {
      connections: [], open: true,
      toggle: () => {}, choose: () => {}, settings: () => {},
    }));
    expect(html).toContain('No models yet');
    expect(html).toContain('Manage models');
  });
});
