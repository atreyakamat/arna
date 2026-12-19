/**
 * Wraps a refresh so calls never overlap: a call made while one is running does not start a second request, it
 * asks for one more run once the current one ends (so a change made mid-request is still picked up). Any number of
 * calls during a run collapse into that single catch-up run.
 */
export function coalesce(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  const go = (): Promise<void> => {
    if (running) { again = true; return running; }
    running = run().finally(() => {
      running = null;
      if (again) { again = false; void go().catch(() => {}); }
    });
    return running;
  };
  return go;
}
