import { describe, expect, it, vi } from 'vitest';
import { coalesce } from '../../src/web/lib/coalesce.js';

/** A run that lasts until the test ends it. */
function manualRuns() {
  const running: Array<{ succeed(): void; fail(): void }> = [];
  const run = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        running.push({ succeed: () => resolve(), fail: () => reject(new Error('failed run')) });
      }),
  );
  return { run, running };
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) await new Promise((done) => setImmediate(done));
}

describe('coalesce', () => {
  it('calls during a run cause exactly one more run', async () => {
    const { run, running } = manualRuns();
    const call = coalesce(run);

    call();
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
    call();
    call();
    call();
    await settle();
    expect(run, 'runs do not overlap').toHaveBeenCalledTimes(1);

    running[0]!.succeed();
    await settle();
    expect(run).toHaveBeenCalledTimes(2);

    running[1]!.succeed();
    await settle();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('runs again after an idle time', async () => {
    const { run, running } = manualRuns();
    const call = coalesce(run);

    for (const count of [1, 2, 3]) {
      call();
      await settle();
      expect(run).toHaveBeenCalledTimes(count);
      running[count - 1]!.succeed();
      await settle();
      expect(run).toHaveBeenCalledTimes(count);
    }
  });

  it('a failed run does not block the next one', async () => {
    const { run, running } = manualRuns();
    const call = coalesce(run);

    // With a call waiting behind the failing run.
    call();
    call();
    await settle();
    running[0]!.fail();
    await settle();
    expect(run).toHaveBeenCalledTimes(2);

    // With nothing waiting.
    running[1]!.fail();
    await settle();
    call();
    await settle();
    expect(run).toHaveBeenCalledTimes(3);
  });
});
