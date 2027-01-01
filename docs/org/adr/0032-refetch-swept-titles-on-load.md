# ADR 0032 — swept TMDB fields are re-fetched when the library loads

**Date:** 2027-01-01
**Status:** Accepted (Malin, decision card, 2027-01-01)
**Follows:** ADR 0009 (clear-by-default, lazy-refresh-on-view)

## Context

The sweep deletes `title` and `posterPath`, and library lists render from the document alone. Repair
happened only on the title's own page, so swept rows stayed blank.

## Decision

The client re-fetches, on library load, every row whose title is missing or whose
`tmdbFieldsRefreshedAt` is older than the title-page refresh interval (`titleRepair.ts`). This
replaces ADR 0009's "freshness is restored on the next title-page view" for the static group. The
sweep itself is unchanged and still only clears.

## Alternative not chosen

Repair only blank rows: fewer writes, but rows go blank again after each sweep until the app is opened.

## Cost

One TMDB request and one Firestore write per due row, paced by the refresh interval and bounded by
the library's size. No server-side fan-out.
