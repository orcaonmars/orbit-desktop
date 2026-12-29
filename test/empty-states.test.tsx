import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { AppData, Project } from '../src/shared';
import { Memory } from '../src/ui/personal';
import { ProjectPage } from '../src/ui/projects';
import { ErrorNote } from '../src/ui/error-note';

const project: Project = { id: 'p1', name: 'Research', color: 'stone', instructions: '', files: [], created: 1, updated: 1 };

it('explains an empty project instead of showing blank sections', () => {
  const screen = renderToStaticMarkup(<ProjectPage project={project} chats={[]} update={() => {}} openChat={() => {}}
    openFile={() => {}} deleteProject={() => {}}/>);
  expect(screen).toContain('No files yet. Choose Add files');
  expect(screen).toContain('No chats in this project yet.');
});

it('explains an empty memory list', () => {
  const screen = renderToStaticMarkup(<Memory data={{ memory: [] } as unknown as AppData} update={() => {}}/>);
  expect(screen).toContain('Nothing saved yet. Choose Remember this on a message to add it here.');
});

it('shows a friendly error and keeps the raw text behind Details', () => {
  const screen = renderToStaticMarkup(<ErrorNote error="connect ECONNREFUSED 127.0.0.1:1234" name="LM Studio"/>);
  expect(screen).toContain('Nothing answered at LM Studio. If it runs on this PC, start it, then try again.');
  expect(screen).toContain('<summary>Details</summary><div><code>connect ECONNREFUSED 127.0.0.1:1234</code></div></details>');
  expect(renderToStaticMarkup(<ErrorNote error="Prompt saved."/>)).not.toContain('<details');
});

it('keeps the diagnostic line in Details without exposing stack frames', () => {
  const screen = renderToStaticMarkup(<ErrorNote error={'net::ERR_INTERNET_DISCONNECTED\r\n    at send (request.js:13:8)\n    at run (reply.js:8:10)'}/>);
  expect(screen).toContain('Check your connection and try again.');
  expect(screen).toContain('<code>net::ERR_INTERNET_DISCONNECTED</code>');
  expect(screen).not.toContain('request.js');
  expect(screen).not.toContain('reply.js');
  expect(renderToStaticMarkup(<ErrorNote error={'at send (request.js:13:8)'}/>)).not.toContain('request.js');
});
