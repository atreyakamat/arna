# ADR-005: Split `packages/shared` into the three packages named in the SOW

**Status:** Accepted · **Date:** 2026-12-16 · **Deciders:** Atreya Kamat

## Context
SOW 8.2 recommends `packages/shared` (types, constants, interfaces), `packages/validation` (Zod schemas) and
`packages/business-logic` (pure calculations). Today all three live in `packages/shared`.

## Decision
Split now, while the code is small: `domain.ts`/`schemas.ts` → `@arna/validation`; `rules.ts`, `schedule.ts`,
recurrence and checkout rules → `@arna/business-logic`; enums, types and the `Services` interface stay in
`@arna/shared`. The in-memory adapter moves to `packages/shared/src/testing`.

## Consequences
About an hour of moves and import updates, no behaviour change; the repo matches the SOW the client reviews.
