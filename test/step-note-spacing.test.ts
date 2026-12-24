import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/ui/theme.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const ui = readFileSync('src/ui/index.tsx', 'utf8');

describe('notes before tool steps', () => {
  it('marks a reply that asked for a tool, except the latest reply', () => {
    expect(ui).toContain("message.id === lastReply ? ' last-reply' : message.toolCalls?.length ? ' step-note' : ''");
  });
  it('keeps their actions out of the flow so steps sit close together', () => {
    expect(css).toMatch(/\.assistant-row\.step-note\s*\{\s*margin-bottom:var\(--space-2\);/);
    expect(css).toMatch(/\.assistant-row\.step-note \.message-actions:not\(:has\(\.branch-arrows\)\)\s*\{[^}]*position:absolute;[^}]*top:0;/);
  });
});
