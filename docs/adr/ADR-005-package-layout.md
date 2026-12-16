# ADR-005: Split `packages/shared` into the packages named in the SOW

**Status:** Accepted and done (16 Dec 2026) · **Deciders:** Atreya Kamat

## Context
SOW 8.2 recommends `packages/shared` (types, constants, interfaces), `packages/validation` (Zod schemas) and
`packages/business-logic` (pure calculations). Everything lived in one package.

## Decision
Four packages with a one-way dependency chain (no cycles):

| Package | Contains | Depends on |
|---|---|---|
| `@arna/shared` | enums, constants (timezone, limits, radius, grace), role/area access rules | nothing |
| `@arna/validation` | Zod schemas and inferred domain types (phone, password, shifts, workplaces, schedules) | shared |
| `@arna/business-logic` | pure rules: late, geofence distance, IST date, coordinates, schedule resolution | shared, validation |
| `@arna/services` | `Services` interface, in-memory adapter (test double), later the Supabase adapter | all of the above |

`@arna/services` is an addition to the SOW layout: the interface refers to validation types and business logic, so
it cannot live in `shared` without a dependency cycle.

## Consequences
Apps import each symbol from its owning package. No behaviour change: 189 tests, lint, typecheck, web build and the
Android Metro bundle pass before and after.
