# ADR-011: Offline check-in (saved on the phone, sent later)

Status: proposed (draft PR, 18 Dec 2026)

## Context

Some sites have GPS but no mobile signal. Until now a check-in needed the network at the moment of the tap, so the
employee could not record attendance there at all. Atreya asked (18 Dec): when there is no network but location works,
capture the location and the time, keep it, and send it when the phone is back online, so Admin and Super User see it
later, clearly marked.

## Decision

- **Phone.** When the request never reaches the server (no answer at all, PostgREST status 0, mapped to the new
  `OFFLINE` error), the tap is kept on the phone with its GPS fix and the phone time (`capturedAt`). It is stored in
  the same secure storage the sign-in already uses, one entry per tap, at most 6 waiting, per user. It is sent oldest
  first when the app opens, when it comes back to the front, every minute while something waits, and before any new
  tap. The same request key is reused, so a send whose reply was lost never creates a second record. A refusal from
  the server moves the tap to a "was not saved" list with the server's reason and "ask your manager to add it as a
  correction". Today's records are kept on the phone too, so a restart with no signal still knows if the person is in.
- **No new package.** No NetInfo and no AsyncStorage: offline is learned from the request failing, and storage is
  `expo-secure-store`, already installed.
- **Server (`record_attendance`, migration 0036).** New optional `p_captured_at`, `p_device_now`, `p_clock_changed`.
  - Time: `occurred_at = captured_at + (server now - phone now at sending)`, so a wrong phone clock is corrected by
    the gap measured at sending. The day, lateness and session rules all use that time.
  - Flags for review (shown in the reason and the review queue): a gap over 5 minutes ("Phone clock was N min off"),
    or a clock change ("Phone clock was changed": the phone saw its clock go back while the app was open, or the tap
    time is later than the phone clock at sending). A time in the future is pulled back to the server time.
  - Refused (55000, plain message, the manager adds a correction instead): older than 3 days, or older than the
    newest record already on file (keeps every person's records in time order).
  - An offline check-out with required items left is saved as an exception ("Checked out while offline (automatic)")
    instead of being stopped, because the phone could not ask.
  - New columns `recorded_offline`, `device_captured_at`, `clock_offset_seconds`, `received_at`, all protected by the
    immutability trigger.
- **Reports.** `daily_work_report` has `sent_later`; the web daily report and the shared text say "Sent later", and the
  Attendance records show "Sent later, arrived HH:MM". The phone history says when it was sent.

## Limits (honest)

- A phone clock moved forward and then put back before sending cannot be told apart from the phone sleeping. The
  server check at sending catches a clock that is still wrong; the GPS fix still has to be at the workplace.
- Fake-GPS detection is a separate item, on hold until Atreya confirms.
- Taps older than 3 days, or behind a newer record, need a manager correction.

## Update: backdating (added after review)
Any offline entry sent more than 10 minutes after it was taken is saved with review_required and the note "Sent N min/h/days after it was taken (automatic)". The phone time is never trusted alone, so a late person cannot claim an earlier time without the manager seeing it.
