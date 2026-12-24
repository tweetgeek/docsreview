/** Runs one `run` at a time; calls during a run cause exactly one more. */
export function coalesce(_run: () => Promise<void>): () => void {
  throw new Error('not implemented');
}
