import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { mcpErrorMessage, reachErrorMessage, statusMessage } from '../src/friendly-error';
import { SettingLink } from '../src/ui/error-note';
import { settingFor } from '../src/ui/settings-focus';

describe('links from an error to a setting', () => {
  it('goes to the field the error names', () => {
    expect(settingFor(statusMessage(401, 'OpenAI'))).toEqual(['connection-key', 'settings-connection']);
    expect(settingFor(statusMessage(404))).toEqual(['connection-url', 'settings-connection']);
    expect(settingFor(statusMessage(400))).toEqual(['connection-model', 'settings-connection']);
    expect(settingFor(reachErrorMessage({ code: 'ENOTFOUND' })!)).toEqual(['connection-url', 'settings-connection']);
    expect(settingFor('Choose a model in Settings first.')).toEqual(['connection-model', 'settings-connection']);
    expect(settingFor('Sign in with ChatGPT in Settings before using this model.')).toEqual(['settings-connection']);
  });

  it('goes to the section for keys, servers, web pages and Drive', () => {
    expect(settingFor('No enabled key for openai. Add one for this provider in Settings, under Fleet keys.')).toEqual(['settings-keys']);
    for (const failure of ['missing', 'input', 'http-sign-in', 'http-session'] as const) expect(settingFor(mcpErrorMessage('Field guide', failure))).toEqual(['settings-mcp']);
    expect(settingFor('Web pages are turned off in Settings.')).toEqual(['browse-pages', 'settings-approvals']);
    expect(settingFor('Drive for tasks is turned off in Settings.')).toEqual(['drive-title']);
  });

  it('offers nothing when Settings would not help', () => {
    for (const message of [statusMessage(429), statusMessage(500), mcpErrorMessage('Field guide', 'tool'), 'The model returned an empty reply.']) {
      expect(settingFor(message)).toBeUndefined();
      expect(renderToStaticMarkup(<SettingLink error={message} open={() => {}}/>)).toBe('');
    }
    expect(renderToStaticMarkup(<SettingLink error={statusMessage(401)} open={() => {}}/>)).toContain('Open Settings');
  });

  it('names only parts that Settings has', () => {
    const settings = ['settings', 'fleet-keys', 'drive-settings'].map(file => readFileSync('src/ui/' + file + '.tsx', 'utf8')).join('');
    for (const id of ['connection-key', 'connection-url', 'connection-model', 'settings-connection', 'settings-keys', 'settings-mcp', 'browse-pages', 'settings-approvals', 'drive-title']) expect(settings).toContain('id="' + id + '"');
  });
});
