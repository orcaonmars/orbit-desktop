import { expect, it } from 'vitest';
import words from '../src/main/drive/gate-words.json';
import policy from '../src/main/drive/risk-terms-v2.json';

it('embeds the complete original risk vocabulary in the existing native resource', () => {
  expect({ payment: words.v2Payment, identity: words.v2Identity,
    permanent: words.v2Permanent, external: words.v2External }).toEqual(policy);
});

import typing from './fixtures/drive-typing-policy.json';
import { checkGoal, parseAction } from '../src/main/drive/planner';

it('uses the same synthetic typing decisions as the native consent boundary', () => {
  for (const { text, allow } of typing) {
    const parse = () => parseAction('type 1 "' + text + '"');
    if (allow) expect(parse()).toEqual({ op: 'type', id: 1, text });
    else expect(parse).toThrow();
  }
});

it('says which word or character a request can’t have, and allows ordinary words between the quotes', () => {
  for (const goal of ['Type "I run every day"', 'Type "See you in 2026: bring tea"', 'Click Save at 5pm']) expect(checkGoal(goal)).toBe(goal);
  for (const [goal, reason] of [
    ['Run the report', 'the word “Run” in a request'], ['Type "I run" and run it', 'the word “run” in a request'], ['Type "I run every day', 'the word “run”'],
    ['Type "open powershell"', 'can’t type “powershell”'], ['Type "my password"', 'can’t use “password”'], ['Type "call 555 0100"', 'long numbers or codes'],
    ['Type "a1"', 'joined together'], ['Open a/b', 'the character “/”'], ['Type "don’t"', 'the character “’”'],
  ]) expect(() => checkGoal(goal), goal).toThrow(reason);
  // A number or a long code is never repeated.
  for (const goal of ['Use 4111 1111 1111 1111', 'Use ' + 'abcd'.repeat(6)]) expect(() => checkGoal(goal)).toThrow(/^Drive can’t use long numbers or codes\. Leave them out\.$/);
});
