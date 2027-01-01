# ADR 0031 — leavingRollup publishes the nearest dates when the page cap is hit

**Date:** 2027-01-01 · **Status:** Accepted (Malin said yes to deploy 2027-01-01) · **Succeeds in part:** ADR 0016

## Context
ADR 0016 kept the rollup full-or-nothing. Since 2026-12-01 no run has finished within the
page cap, so the public list stayed at 2026-11-27 until every date in it had passed.

## Decision
- Ask the vendor for subscription catalogs only, nearest date first.
- A run stopped by `MAX_PAGES` publishes what it has, with `coveredUntil`, and still counts
  as incomplete. It publishes only if the changes arrived in date order.
- Every other truncation still leaves the previous list. The MOTN quota is unchanged, and
  ADR 0016's rejection of a multi-day cursor stands.

## Rejected
Raising the quota (Malin's call, not taken here); a shorter window than the vendor's 31 days.
