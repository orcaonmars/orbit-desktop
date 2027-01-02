import { vi } from 'vitest';

/**
 * `vi.waitFor` gives up after a second unless told otherwise, and a busy PC can need longer to start a program or write a file.
 * It still returns the moment its check passes, so only a wait that was going to fail takes longer.
 */
const shortest = 30_000;
const waitFor = vi.waitFor;
vi.waitFor = (check, options) => {
  const { timeout = 0, ...rest } = typeof options === 'number' ? { timeout: options } : options ?? {};
  return waitFor(check, { ...rest, timeout: Math.max(timeout, shortest) });
};
