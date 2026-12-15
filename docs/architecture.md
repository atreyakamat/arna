# Architecture

```mermaid
flowchart TD
  WEB[React + TypeScript Web] --> SB[Supabase]
  MOB[React Native + Expo] --> SB
  SB --> AUTH[Supabase Auth]
  SB --> DB[(PostgreSQL)]
  SB --> STORAGE[Private Storage]
  SB --> EF[Edge Functions]
  EF --> DB
  EF --> PUSH[Push notification provider]
```

## Security rules
- RLS on every business table.
- Server-side authorization for privileged actions.
- Never ship service-role key to clients.
- Private attachments; authorize before issuing signed URLs.
- Audit privileged changes and workflow decisions.
- Validate all inputs server-side.
- Use idempotency keys for attendance writes, recurring occurrence generation and notifications.

## Data rules
- Store timestamps as UTC `timestamptz`; display Asia/Kolkata.
- GPS only at check-in/out.
- Preserve immutable attendance history; corrections are separate requests.
- Generate recurring checklist/task occurrences as dated records.
- Template edits must not mutate historical occurrences.
- Use separate development, staging and production Supabase projects.
