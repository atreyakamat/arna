# ADR-002: +91 phone + password on Supabase Auth

**Status:** Accepted (option B, zero cost) · **Date:** 2026-12-16 · **Deciders:** Atreya Kamat

## Context
SOW 8.1: "Supabase Auth: +91 phone number and password". No SMS OTP is in scope [11.2], but Supabase's Phone
provider normally expects an SMS provider to be configured. Users are created by management, not by self sign-up.

## Options considered
### A: Native phone users (`auth.users.phone`), Phone provider on, SMS provider configured but unused
| Complexity | Low code; needs SMS provider credentials (Twilio/MessageBird) in Auth settings |
|---|---|
| Cost | SMS account (likely unused); a client-paid third party [11.3] |
| Fit | Exactly what the SOW says |

### B: Phone mapped to an internal login identifier (`91XXXXXXXXXX@phone.arna.internal`) on the Email provider, confirmed by the admin API
| Complexity | Low; one mapping function shared by web and mobile |
|---|---|
| Cost | None |
| Fit | User experience is still phone + password; the profile keeps the E.164 phone; email confirmations and email sign-up are disabled |

## Decision
**B**, decided 16 Dec 2026: zero cost, no SMS provider. The login identifier is derived from the normalised +91
number (`91XXXXXXXXXX@phone.arna.internal`), created only by the `provision-user` Edge Function with the admin API
(email confirmed by the admin call, no email is ever sent). Users type phone + password only. Public sign-up is
disabled, so anyone who was not provisioned has no account and cannot sign in.

Password policy (owner decision): at least 6 characters with an uppercase letter, a lowercase letter and a symbol;
the same rule is set in Supabase Auth password settings, `@arna/validation` and the UI hint. Temporary passwords are
generated per employee by the Edge Function (unique, meet the policy), shown once to the manager, and must be
changed at first sign-in (SOW 2.2: not one shared default).

## Consequences
- `provision-user` Edge Function: validate +91, generate a unique temporary password, create the Auth user and
  profile in one flow, return the password once, audit the action.
- MFA: Supabase TOTP (`mfa.enroll/challenge/verify`); RLS already requires `aal2` for management.
- Turn off public sign-ups in Auth settings so only provisioned users exist.
