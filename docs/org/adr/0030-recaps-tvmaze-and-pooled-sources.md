# ADR 0030 — Recaps may pool Wikipedia (any language) and TVmaze

**Date:** 2026-11-28
**Status:** Accepted (Malin, 2026-11-27 and 2026-11-28; successor to ADR 0011, which stays in force)

## Context

The nightly recap job waited for English Wikipedia episode text and produced nothing for new
episodes of small and Swedish shows. Malin wants recaps for every show important to Swedish
viewers (Swedish, American, Nordic, British, large European).

## Decision

1. **TVmaze is an approved source.** Its API page states the data is licensed CC BY-SA and may be
   used for any purpose with TVmaze credited. Same output posture as ADR 0011: recap text is
   itself CC BY-SA, every recap shows its sources.
2. **Sources are pooled per episode.** Wikipedia in any language plus TVmaze; Wikipedia wins when
   they disagree. Texts from other languages are paraphrased into Swedish.
3. **Known risk, accepted:** TVmaze summaries are user-written and may occasionally be copied from
   broadcasters' press text, which TVmaze cannot guarantee. Mitigation: we only use them as facts
   to paraphrase, never copy, and credit them.
4. **The uploader enforces it:** a source naming or linking to TVmaze must be named "TVmaze", live
   on tvmaze.com and carry licence CC BY-SA; Wikipedia sources must carry CC BY-SA 3.0 or 4.0.
5. Still rejected: TMDB (API terms ban AI use), IMDb, OMDb (non-commercial), Trakt, TheTVDB.
   Fandom wikis only after their own licence page has been read.

## Consequences

- Recaps from TVmaze-only shows are shorter than the Wikipedia-based ones.
- Widening to roughly 440 further shows runs as a separate nightly routine, only after Malin has
  read three sample recaps and after the write cap, index-race and key-scope conditions from the
  data-layer review are built (see the plan doc).
