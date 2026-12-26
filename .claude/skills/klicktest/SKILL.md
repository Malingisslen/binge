---
name: klicktest
description: Click-test a change in the running Binge app against local Firebase emulators before every commit, except changes that touch only docs or tests. Aborts unless the app provably points at the emulators.
---

# klicktest: prova ändringen i den körande appen före commit

Körs före varje commit utom när ändringen bara rör dokumentation eller tester. Den ersätter
inga tester och inga commit-spärrar: typkontroll, lint, tester och granskarna gäller som förut.

## Säkerheten (får aldrig lösas upp)

Allt körs mot **emulatorer på den här datorn med ett påhittat projekt (`demo-binge-verify`)**,
aldrig mot produktionsdatabasen. `run.mjs` bygger in tre lager och avbryter vid första felet:

1. Läser `src/lib/firebase/config.ts` och `db.ts` och kräver att de kopplar Auth :9099 och
   Firestore :8080 när `NEXT_PUBLIC_FIREBASE_USE_EMULATOR=true`. Saknas kopplingen: avbryt.
2. Startar appen med påhittade Firebase-nycklar, så även ett kopplingsfel når ingen riktig databas.
3. Webbläsaren blockerar och rapporterar anrop till Googles riktiga Firebase-adresser. Efter registreringen kräver den
   dessutom att konsolen visar båda emulatorraderna, annars avbryter den.

Kör aldrig receptet för hand mot `npm run dev` utan emulatorflaggan, och peka aldrig något
av stegen mot produktionsprojektet `binge-nu`. Receptet startar emulatorerna med
`--project demo-binge-verify` (inte `npm run emulators`, som använder `binge-nu`-id:t) och
med tom data varje gång, så testanvändaren skapas på nytt genom den riktiga registreringen.

## Köra

```bash
node .claude/skills/klicktest/run.mjs --paths add,seen,streaming
```

Välj bara de vägar ändringen rör. Behov: Java, Node, Playwright (finns det inte repot:
`npm i -g playwright && npx playwright install chromium`, sedan `NODE_PATH=$(npm root -g)`),
`NEXT_PUBLIC_TMDB_API_KEY` i miljön. Firebase CLI hittas via `FIREBASE_BIN`, repots
`node_modules/.bin/firebase` eller `npx firebase-tools@14` (version 15 och senare kräver
nyare Java). Är port 8080, 9099 eller 3199 upptagen avbryter skriptet i stället för att
återanvända något okänt.

## Färdiga vägar

- `add`: söker Ahsoka, väljer Följ, ser titeln i Mitt Binge i en ny inloggad webbläsare (tom cache, så den måste ligga i databasen).
- `seen`: markerar filmen Ahsoka: Sabine's Loth-Cat som sedd, öppnar Filmer i en ny inloggad webbläsare och ser titeln med sedd-datum.
- `streaming`: öppnar Game of Thrones och ser "streamas just nu på … i Sverige" samt "FINNS PÅ".

## Allt nytt eller ändrat klicktestas också

De tre vägarna är grunden. Rör ändringen något de inte täcker (ny knapp, ny sida, ändrat
flöde) lägger Claude till en kort väg för just det som är nytt eller ändrat: en ny funktion
i `PATHS` i `run.mjs`, med samma regler: bara emulatorerna, testanvändaren, en tydlig förväntan som kan
fela. En väg som inte kan fela bevisar inget. Hoppa aldrig över en ändrad sak med att den
"liknar" en provad.

## Avsluta alltid med en rad

`VERIFY PASS · <vad som provades och vad som syntes> · skärmbilder: <sökvägar> · <sekunder> s`
eller `VERIFY FAIL · <orsak> · skärmbild <sökväg>`. Visa raden och skärmbilden för Malin.
Går något fel: det är koden som är misstänkt, inte receptet. Ändra aldrig receptet eller
ett test för att få grönt.

## Känt

- `next dev` skriver om `AGENTS.md`; skriptet sätter tillbaka den. Kontrollera `git status`.
- Förrenderade titlar bara: en serie utanför urvalet ger 500 i dev (`output: 'export'`).
  Därför används Game of Thrones (1399) för streamingvägen.
