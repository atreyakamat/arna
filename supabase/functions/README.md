# Edge Functions (trusted, service-role)

| Function | Who may call | What it does |
|---|---|---|
| `provision-user` | MFA-verified Admin / Super User (only Admin may create management accounts) | Creates the Auth user (internal login ID `91XXXXXXXXXX@phone.arna.internal`, one-time temporary password) and its profile; audit entry |
| `admin-user-ops` | Same | `set_active` (also bans the Auth user), `reset_password` (Admin only: new temporary password, change forced; max 5 per person per month), `reset_mfa` (Admin only) |
| `request-password-reset` | Anyone (no sign-in, `verify_jwt = false`) | "Forgot password": creates a request for the Admin only; always answers ok so it never reveals who has an account |
| `purge-photos` | Anyone (`verify_jwt = false`; the database job calls it daily at 02:00 IST) | Deletes task photos whose 30 days are over, from Storage and the register. Cannot be told what to delete; needs `app_config.functions_url` set per project |
| `push-dispatch` | Any active signed-in user (the app calls it after a check-in/out) | Asks the database to send any push still waiting (`dispatch_pending_push`, 0064). The database already sends each push when the notification is created, so this is only a fallback. The caller cannot choose what is sent |

Rules (ADR-002/004): public sign-up is off, so these are the only way an account exists; the service-role key is
injected by Supabase and never appears in the repo or any client; nothing secret is logged; every action writes an audit row.
Shared code is in `_shared/common.ts`. Both are deployed to staging (`verify_jwt = true`).

## First Admin (one-time bootstrap)
Nobody can create the first Admin through the functions (no one is signed in). The project owner creates it once, in the
Supabase dashboard (Authentication → Users → Add user: email `91XXXXXXXXXX@phone.arna.internal`, a temporary password,
auto-confirm), then inserts the matching `profiles` row with role `admin` and `must_change_password = true`
(SQL editor). The Admin signs in, is forced to change the password, then enrols TOTP MFA.
