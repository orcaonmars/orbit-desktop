import { expect, it } from 'vitest';
import words from '../src/main/drive/gate-words.json';
import policy from '../src/main/drive/risk-terms-v2.json';

it('embeds the complete original risk vocabulary in the existing native resource', () => {
  expect({ payment: words.v2Payment, identity: words.v2Identity,
    permanent: words.v2Permanent, external: words.v2External }).toEqual(policy);
});

import typing from './fixtures/drive-typing-policy.json';
import { parseAction } from '../src/main/drive/planner';

it('uses the same synthetic typing decisions as the native consent boundary', () => {
  for (const { text, allow } of typing) {
    const parse = () => parseAction('type 1 "' + text + '"');
    if (allow) expect(parse()).toEqual({ op: 'type', id: 1, text });
    else expect(parse).toThrow();
  }
});
