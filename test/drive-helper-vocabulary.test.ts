import { expect, it } from 'vitest';
import words from '../src/main/drive/gate-words.json';
import policy from '../src/main/drive/risk-terms-v2.json';

it('embeds the complete original risk vocabulary in the existing native resource', () => {
  expect({ payment: words.v2Payment, identity: words.v2Identity,
    permanent: words.v2Permanent, external: words.v2External }).toEqual(policy);
});

import typing from './fixtures/drive-typing-policy.json';
import { checkGoal, checkRequest, describe, parseAction } from '../src/main/drive/planner';

it('uses the same synthetic typing decisions as the native consent boundary', () => {
  for (const { text, allow } of typing) {
    const parse = () => parseAction('type 1 ' + JSON.stringify(text));
    if (allow) {
      expect(parse(), text).toEqual({ op: 'type', id: 1, text });
      expect(parseAction(describe(parse()))).toEqual(parse());
    } else expect(parse, text).toThrow();
  }
  // Half of an emoji. The fixture's reader in C# would replace it.
  for (const half of ['\ud83d', 'a\udf89', '\udf89\ud83d']) expect(() => parseAction('type 1 "' + half + '"')).toThrow();
});

it('says what a request can’t have, and allows ordinary words in any language', () => {
  for (const goal of ['Type "I run every day"', 'Click Save at 5pm', 'Run the report', 'Open a/b', 'Type "don’t"', '打开设置', 'Download invoice #4021 & rename it', 'Reset my password',
    'Type "ask the administrator"', 'Press F5', 'Use the shortcut Ctrl+B', 'Download the PDF and paste it into Word']) expect(checkGoal(goal)).toBe(goal);
  for (const [goal, reason] of [
    ['Open it as administrator', 'the word “administrator” in a request'], ['Type "as administrator', 'the word “administrator”'],
    ['Type "open powershell"', 'can’t type “powershell”'], ['Open regedit', 'can’t type “regedit”'], ['Click\u202e OK', 'invisible characters'], ['Click\nOK', 'invisible characters'],
  ]) expect(() => checkGoal(goal), goal).toThrow(reason);
  // Settings has a box with several lines.
  expect(checkRequest('Click Title\nType "one\ntwo"')).toContain('\n');
  // A number or a long code is never repeated.
  for (const goal of ['Use 4111 1111 1111 1111', 'Use ' + 'abcd'.repeat(6)]) expect(() => checkGoal(goal)).toThrow(/^Drive can’t use what looks like a key or a card number\. Leave it out\.$/);
});
