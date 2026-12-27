/** What the phone knows about app updates when the app is opened or comes back to the front. */
export interface UpdateState {
  /** Already downloaded, waiting for a restart. */
  pending: boolean;
  /** The server has something this phone does not (a newer update, or a roll back). */
  available: boolean;
}

/**
 * The app may not be used until the newer version is installed. A check that failed (no internet) never
 * gets here, so people can still check in offline.
 */
export const updateRequired = (s: UpdateState): boolean => s.pending || s.available;
