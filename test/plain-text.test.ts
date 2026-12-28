import { expect, it } from 'vitest';
import { plainText } from '../src/ui/plain-text';

it.each([
  ['# Plan\n\nRead the **guide** and `run` [this](https://example.com).', 'Plan\n\nRead the guide and run this.'],
  ['- one\n- two\n  - deeper\n- [x] done', '- one\n- two\n  - deeper\n- [x] done'],
  ['3. three\n4. four', '3. three\n4. four'],
  ['```js\nconst a = 1;\n\nrun(a);\n```', 'const a = 1;\n\nrun(a);'],
  ['| a | b |\n| - | - |\n| 1 | **2** |', 'a\tb\n1\t2'],
  ['> quoted\n\nline one  \nline two', 'quoted\n\nline one\nline two'],
  ['Kept: <b>tag</b> and 2 * 3 * 4', 'Kept: <b>tag</b> and 2 * 3 * 4'],
  ['![a cat](cat.png)\n\n---\n\nEnd', 'a cat\n\nEnd'],
])('copies %j as plain text', (markdown, text) => expect(plainText(markdown)).toBe(text));
