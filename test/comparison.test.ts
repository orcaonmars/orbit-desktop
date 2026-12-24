import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { addComparedReply, comparisonParent, keepComparedReply, replyModels } from '../src/comparison';
import type { Message } from '../src/shared';
import { activePath, addChild, fromLinear, siblingsOf, switchSibling } from '../src/tree';

const user: Message = { id: 'question', role: 'user', text: 'How should I plan the visit?' };
const original: Message = { id: 'original', role: 'assistant', text: 'Check the tide forecast.', model: 'First model' };
const alternative: Message = { id: 'alternative', role: 'assistant', text: 'Bring sample jars.', model: 'Second model' };
const later: Message = { id: 'later', role: 'user', text: 'How many jars?' };
const path = (tree: ReturnType<typeof fromLinear>) => activePath(tree).map(message => message.id);

it('offers the current model plus the connection models in order without duplicates or blanks', () => {
  expect(replyModels('First model', ['Second model', 'First model', '', 'Third model', 'Second model']))
    .toEqual(['First model', 'Second model', 'Third model']);
});

it('places the alternative beside the selected reply and leaves the original path intact', () => {
  const start = fromLinear([user, original, later]);
  const result = addComparedReply(start, original.id, alternative);
  expect(result.nodes[alternative.id].parentId).toBe(user.id);
  expect(siblingsOf(result, original.id)).toEqual([original.id, alternative.id]);
  expect(path(result)).toEqual([user.id, original.id, later.id]);
  expect(path(switchSibling(result, original.id, 1))).toEqual([user.id, alternative.id]);
  expect(start.nodes[alternative.id]).toBeUndefined();
});

it('keeps either exact sibling and preserves the existing adjacent branches', () => {
  const earlier = { ...alternative, id: 'earlier' };
  const start = fromLinear([user, original, later]);
  const three = addComparedReply(addComparedReply(start, original.id, earlier), original.id, alternative);
  const kept = keepComparedReply(three, original.id, alternative.id);
  expect(path(kept)).toEqual([user.id, alternative.id]);
  expect(siblingsOf(kept, alternative.id)).toEqual([original.id, earlier.id, alternative.id]);
  expect(path(keepComparedReply(three, original.id, original.id))).toEqual(path(start));
  expect(path(switchSibling(switchSibling(kept, alternative.id, -1), earlier.id, -1))).toEqual(path(start));
});

it('takes a new message from the original path when sending without keeping the alternative', () => {
  const tree = addComparedReply(fromLinear([user, original]), original.id, alternative);
  const continued = addChild(tree, activePath(tree).at(-1)!.id, later);
  expect(path(continued)).toEqual([user.id, original.id, later.id]);
  expect(siblingsOf(continued, original.id)).toEqual([original.id, alternative.id]);
});

it('rejects an inactive source or an unrelated selection', () => {
  const start = fromLinear([user, original, later]);
  const tree = addComparedReply(start, original.id, alternative);
  expect(() => comparisonParent(tree, later.id)).toThrow('Choose a reply');
  expect(() => comparisonParent(tree, alternative.id)).toThrow('Choose a reply');
  expect(() => keepComparedReply(tree, original.id, later.id)).toThrow('Choose a reply');
});

it('uses two equal columns with a 16px gap and stacks below 900px', () => {
  const css = readFileSync(new URL('../src/ui/theme.css', import.meta.url), 'utf8');
  expect(css).toMatch(/\.compare-grid\s*\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)[^}]*gap:var\(--space-4\)/);
  expect(css).toMatch(/@media \(width < 900px\)\s*\{[\s\S]*?\.compare-grid\s*\{\s*grid-template-columns:minmax\(0,1fr\)/);
});
