/** Runs one `run` at a time; calls during a run cause exactly one more. */
export function coalesce(run: () => Promise<void>): () => void {
  let running = false;
  let again = false;
  async function start(): Promise<void> {
    running = true;
    do {
      again = false;
      // A failed run must not stop the later ones.
      await run().catch(() => {});
    } while (again);
    running = false;
  }
  return () => {
    if (running) again = true;
    else void start();
  };
}
