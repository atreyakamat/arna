/** What the phone knows about app updates when the app is opened or comes back to the front. */
export interface UpdateState {
  /** Already downloaded, waiting for a restart. */
  pending: boolean;
  /** The server has something this phone does not (a newer update, or a roll back). */
  available: boolean;
  /** Set when a download failed and the person chose to carry on (epoch ms). */
  postponedUntil?: number | null;
  now?: number;
}

/** A download slower than this counts as failed: with a weak signal it can hang for minutes. */
export const UPDATE_DOWNLOAD_LIMIT_MS = 60_000;
/** After a failed download the app can be used for this long before it asks again. */
export const UPDATE_POSTPONE_MS = 60 * 60_000;

/**
 * The app may not be used until the newer version is installed. Two things never lock people out of checking in:
 * a check that failed (no internet) never gets here, and a download that failed can be put off for a while.
 * An update already on the phone needs no internet, so it cannot be put off.
 */
export const updateRequired = (s: UpdateState): boolean =>
  s.pending || (s.available && !(s.postponedUntil && (s.now ?? Date.now()) < s.postponedUntil));

/** Settles like `work`, or fails after `ms`. The work itself is not stopped. */
export function withinTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_ok, no) => { timer = setTimeout(() => no(new Error('Took too long')), ms); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
