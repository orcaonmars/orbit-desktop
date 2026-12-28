import { expect, it } from 'vitest';
import { opensDown } from '../src/ui/menu-side';

const view = { top: 100, bottom: 700 };

it('opens a message menu over its button while it fits there', () => {
  expect(opensDown({ top: 500, bottom: 530 }, 300, view)).toBe(false);
  expect(opensDown({ top: 400, bottom: 430 }, 300, view)).toBe(false);
});

it('opens under the button when the header would cut it off', () => {
  expect(opensDown({ top: 160, bottom: 190 }, 300, view)).toBe(true);
});

it('takes the larger side when neither has room', () => {
  expect(opensDown({ top: 420, bottom: 450 }, 600, view)).toBe(false);
  expect(opensDown({ top: 300, bottom: 330 }, 600, view)).toBe(true);
});
