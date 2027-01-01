# Dataretention + anonymisering-policy

_Status: 2026-04-24. Gäller från sprint 4._

## Policy-beslut

När ett konto raderas (via `Settings → Ta bort konto`) hanterar vi publikt
UGC enligt följande regler.

### Privat data → Hård radering

Allt som bara användaren själv ser tas bort helt:

- `users/{uid}` (privat profil-doc; sedan BIN-505 ägar-låst läsning). Fältet
  `secondWeekVisitAt` (BIN-1442) följer med: datumet för första besöket under
  andra veckan, som Insikter bara läser som en summa.
- `publicProfiles/{uid}` (BIN-505 — den publika projektionen; TOP-LEVEL, ej en
  user-subcollection, så den raderas explicit i `collectDeletionRefs` via
  `snaps.publicProfileSnap.ref`, inte via subcollection-guarden)
- `users/{uid}/watchlist/*`
- `users/{uid}/watchlistTags/*` (privata fritext-taggar, BIN-164)
- `users/{uid}/watchlistNotes/*` (privata fritext-anteckningar, BIN-505 — flyttade
  av från den publikt läsbara watchlist-doc:en; free-text kan fånga tredjeparts
  personuppgifter, samma DPO-resonemang som taggar)
- `users/{uid}/episodeProgress/*`
- `users/{uid}/notInterested/*`
- `users/{uid}/notifications/*`
- `users/{uid}/blocked/*`
- `users/{uid}/following/*` (ensidig)
- `users/{uid}/followers/*` (matchande följ-relationer på andra håll)
- `users/{uid}/friends/*` (+ speglad radering på vännens sida)
- `users/{uid}/friendRequests/*` (inkommande, + speglad sent-sida)
- `users/{uid}/friendRequestsSent/*` (utgående, + speglad in-sida)
- `users/{uid}/groupInvites/*` (inkomna grupp-inbjudningar). De inbjudningar jag
  SKICKAT ligger inte här utan i mottagarnas träd — de raderas också, men av
  servern och genom en fråga, inte genom den här listan. Se avsnittet om
  grupp-medlemskap.
- `users/{uid}/tips/*` (tips om titlar som vänner skickat till mig). De tips jag
  SKICKAT ligger i mottagarnas träd och nås inte av kaskaden — mottagarens tips går
  inte att lista för någon annan än mottagaren. De raderas av 90-dagarssvepet nedan.
  Se den accepterade avvikelsen "Tipsa en vän: skickade tips raderas av 90-dagarssvepet".
- `users/{uid}/sessionInvites/*` (inbjudningar till Tillsammans som skickats till mig).
  De inbjudningar jag SKICKAT ligger i mottagarnas träd. De raderas av servern
  (`handOverOwnedGroups`, som raderaknappen kör före kaskaden) genom en fråga på
  `fromUid`, och annars av 7-dygnssvepet nedan. Se avsnittet "Bjud in till Tillsammans".
- `users/{uid}/listFollows/*` (följda listor, BIN-96)
- `users/{uid}/pauseHistory/*` (paus-/återupptag-historik från Sparande)

#### Operationell metadata → Hård radering

Teknisk metadata som användaren aldrig ser men som ändå raderas helt vid
kontoradering (samlas via samma `collectUserDataSnapshots`-helper):

- `users/{uid}/fcmTokens/*` — push-enhetstokens; raderas så Cloud Functions
  slutar försöka skicka push till ett raderat konto
- `users/{uid}/reportMeta/*` — rapport-throttle-stämpel (anti-abuse, BIN-25/49)
- `users/{uid}/askBingeMeta/*` — Fråga Binge LLM-throttle-stämpel (kostnadstak)
- `tvPairings/*` och `tvRate/*` (BIN-1471) — kopplingskoder och räknare för kodinloggning på TV. Bara Cloud Functions når dem. Raden bär en hash av koden, aldrig koden, och raderas när TV:n hämtat sin inloggning eller av TTL-policyn på `expireAt` (10 minuter, men Firestore kan dröja ca ett dygn). Räknare per IP använder en hash saltad med dygnet, inte IP-adressen.
- `users/{uid}/tvDevices/*` (BIN-1471) — kopplade TV. Ingår i exporten och raderas av kaskaden; ägaren kan ta bort en rad när som helst, och då nekas TV:n direkt. TV:ns eget Auth-konto (`tv_<enhet>`, inga personuppgifter, ingen profil) raderas av triggern `tvDeviceDeleted` när raden försvinner; städsvepet för övergivna konton hoppar medvetet över dem. Kopplingskoder som ägaren godkänt raderas av triggern `tvOwnerDeleted` när profilen raderas, annars av TTL-raderingen; `tvPairPoll` vägrar dessutom att logga in en TV om ägarens profil är borta.

Dessa tre är medvetet UNDANTAGNA ur GDPR-exporten (Art. 20) — de är
drift-/säkerhetsmetadata, inte användarens egna data — men raderas ändå helt
vid kontoradering. Export och radering läser samma helper
(`src/lib/firebase/userData.ts`), så listorna hålls i synk: lägger man till en
ny user-owned subcollection måste helpern uppdateras så båda flödena får med den.

Utanför mitt träd, och därför inte i helpern:

- `rotationReminderState/{uid}_{providerId}_{kind}_{datum}` — dedup-märket för
  påminnelsen om att pausa eller återuppta en streamingtjänst (BIN-1279). Id:t
  namnger tjänsten. Klienten kan varken läsa eller radera det, så servern raderar
  det: den anropbara `handOverOwnedGroups` vid raderaknappen, och
  `retentionCleanup`-sopningen för ett konto som raderats i Firebase Console.

#### Per-titel-borttagning ("Ta bort" i biblioteket)

"Ta bort" på en titel raderar watchlist-docen men lämnar medvetet kvar
`users/{uid}/episodeProgress/{tmdbId}` — den som lägger tillbaka serien
återupptar där hen var. Användaren informeras i borttagnings-toasten
("Avsnittshistoriken sparas.") och kan välja **Rensa helt**, som även
raderar historik-docen (`clearEpisodeProgress`). Vid kontoradering
försvinner allt oavsett, enligt listan ovan.

### Publikt UGC → Hård radering (v1)

Public-facing UGC tas bort helt, INTE anonymiseras, för följande
anledningar:

- **Juridiskt rentare.** GDPR Art. 17 ger absolut rätt till radering
  när användaren begär det. "Vi tog bort ditt namn men behöll innehållet"
  är en laglig gråzon som vi inte vill testa.
- **Ingen threading-risk.** Binges reviews-kommentarer är grunda (inte
  Reddit-style nested trees). Borttagning av en kommentar bryter inte
  en konversation i oigenkännlig form.
- **Enkelt att implementera.** `deleteAccount`-cascaden behöver ingen
  speciell "anonymiseringsväg" — bara delete-ops.

Så vid radering:

- `reviews/{reviewId}` där `uid == me` → **delete**
- `reviews/*/comments/{commentId}` där `uid == me` → **delete**
- `reviews/*/likes/{uid}` där doc-id == me → **delete**
- `*/reactions/{reactionId}` (avsnitts-reaktioner, BIN-95) där `uid == me` →
  **delete** (collection-group). Ingen TTL-sweep — reaktioner behandlas som
  innehåll (likt reviews) och raderas bara vid kontoradering, inte på ålder.
  Se §"Data vars ägar-uid inte längre finns i Auth" nedan, stycket om det
  fältägda innehållet, för konton som raderas utanför app-cascaden.
- `lists/{listId}` där `uid == me` → **delete**
- `sessions/{sessionId}` där `hostUid == me` → **delete**
  - Undantag (BIN-1342, Malins beslut 2026-09-28): din deltagarrad och dina röster i en
    session någon ANNAN är värd för raderas inte med kontot. De försvinner när sessionen
    gallras av `retentionCleanup` (se nedan). Beslutet står i `.claude/rules/accepted-deviations.md`.

### Moderationsrapporter → Retention (Art. 17(3))

`reports/{reportId}` (UGC-rapporter, skapas via `submitReport`,
`src/lib/firebase/reports.ts`) är det medvetna UNDANTAGET från
raderingscascaden: `deleteAccount` rör dem aldrig, och `firestore.rules`
sätter `allow delete: if false` så klienten kan aldrig radera dem. Varje
rapport lagrar `reporterUid` (härlett från auth vid inskick), så en raderad
användares uid lever kvar i `reports/`.

**Beslut (BIN-277): behåll, anonymisera inte.** Rättslig grund: GDPR
Art. 17(3) — rätten till radering väger inte över när behandlingen behövs för
(b) att fullgöra en rättslig förpliktelse respektive (e) att fastställa, göra
gällande eller försvara rättsliga anspråk, samt det berättigade intresset av
abuse-hantering. Att anonymisera rapportören skulle bryta moderations-
spårbarheten: vi kunde inte längre upptäcka serie-falskanmälare, knyta en
anmälan till god tro, eller försvara ett moderationsbeslut i efterhand.

**Retention-fönster:** ingen auto-utgång idag (v1) — rapporter behålls så
länge moderationsbehovet finns; omvärderas vid skala (se Re-visit triggers).
Detta är en smal, dokumenterad PII-retention och rapportinnehållet är aldrig
publikt (skapandet går via den anropbara `submitReport`, och admin läser i
`/admin/reports`; se `match /reports` i `firestore.rules`).

**Transparens:** integritetspolicyn bör nämna att en anmälares uid kan behållas
i moderationssyfte efter kontoradering (Art. 13/14).

### Grupp-medlemskap → Självborttag

När användaren raderas:

- I `groups/{groupId}` där `memberUids` innehåller mig → **ta bort mig
  ur array:en**
- `groups/{groupId}/joinAttempts/{myUid}` (BIN-329) → **delete**. Doc:et
  innehåller plaintext-invite-tokenet jag en gång skickade vid en token-join.
  `deleteAccount` raderar det per grupp jag är medlem i (omedelbar radering);
  den schemalagda `retentionCleanup`-sweepen tar resten — attempts i grupper jag
  aldrig blev medlem i (avbruten join) och konton raderade via Firebase Console
  (som inte kör klient-cascaden alls) — efter 1 timme. Ett lyckat join raderar
  sitt eget attempt på sekunder, så allt äldre är en spent-token-orphan.
  UNDANTAGET ur exporten (gruppens delade hemlighet, inte personuppgift).
- Om jag är owner (`ownerUid == me`) och det finns andra medlemmar →
  **gruppen lämnas över, den raderas inte** (BIN-1063 steg 3, Malins beslut
  2026-09-06). Den går till den medlem som varit med längst, mätt på
  `joinedAt` i `groups/{gid}/members/{uid}` — ett fält servern pinnar till sin
  egen commit-tid, så det inte går att sätta bakåt för att vinna arvet.
  Rösträtten är gruppdokumentets `memberUids`; medlemsraderna bidrar bara med
  tidpunkten.

  Överlämningen görs av den anropbara `handOverOwnedGroups`, inte av klienten:
  `ownerUid` är pinnad oförändrad på varje regelgren, och reglerna kan inte
  iterera medlemmarna för att kontrollera vem som varit med längst.

  Mina egna spår i den överlämnade gruppen raderas ändå: `members/{uid}` (som
  bär en kopia av namn och bild), `household/{uid}`, `joinAttempts/{uid}` och
  varje `watchlist/*/progress/{uid}`. De uid-bärande FÄLTEN rensas i stället för
  att raden tas bort: `watchlist.addedBy`, mitt betyg i `watchlist.memberRatings`
  (BIN-1306), `sessionHistory.pickedByUid` och mitt uid ur
  `sessionHistory.participantUids`. Raden blir kvar — gruppens egen
  historik är inte min att radera — men den pekar inte längre på mig.

  Raderingen görs FÖRE ägarbytet, och ordningen bär: båda dörrarna hittar en
  grupp på `ownerUid` eller på `memberUids`, och bytet ändrar båda samtidigt. En
  radering som fallerar EFTER ett genomfört byte hade lämnat spåren permanent
  onåbara. Nu står jag kvar som ägare om något går fel, och omkörningen hittar
  gruppen igen.

  Finns INGEN annan medlem kvar raderas gruppen som förut. En efterträdare går
  inte att uppfinna.
- **Gruppnamnets publika projektion raderas med gruppen** (BIN-1152, Malins
  beslut 2026-09-11). `publicGroups/{gid}` bär gruppens namn och ingenting annat,
  och är läsbart för varje inloggat konto — det är den yta som gör att en inbjudan
  kan visa vilken grupp den gäller innan mottagaren är medlem. Gruppdokumentet
  självt, med `ownerUid` och `memberUids`, är läsbart bara för medlemmar.

  Projektionen ligger UTANFÖR gruppens underträd, så den nås inte av en
  underträdsradering: varje väg som raderar ett gruppdokument måste namnge den
  för hand, och raderar den FÖRE gruppdokumentet. Ordningen är vald, inte
  slumpad: listorna committas i chunkar, och ett ref som ligger tidigare i listan
  hamnar aldrig i en senare chunk. Halvtillståndet som går att leva med är en
  grupp utan sitt namn (ägarens nästa namnbyte skriver tillbaka det).

  Backstoppen mot det omvända halvtillståndet står i `firestore.rules`:
  `publicGroups`-blockets delete-gren har en utgång för en projektion vars
  gruppdokument är borta — utan den kan ingen ägarbindning längre auktorisera
  raderingen. Utgången gör en föräldralös projektion RADERBAR, av vilket inloggat
  konto som helst; den får den inte raderad. Ingenting i appen räknar upp
  samlingen, så en sådan rad blir liggande tills någon tar bort den på id.

  En ÖVERLÄMNAD grupp behåller projektionen, eftersom gruppen lever vidare under
  en ny ägare.
- **Inbjudningar jag har SKICKAT raderas ur mottagarnas träd** (BIN-1147, Malins
  beslut 2026-09-10). En inbjudan ligger på `users/{mottagare}/groupInvites/{gid}`
  och bär mitt uid och mitt namn. Den gäller varje konto som raderar sig, inte
  bara gruppägare — därför står den som en egen punkt och inte under ägarfallet.

  Görs av servern, i samma anropbara funktion som överlämningen, och FÖRE den.
  Klienten kan inte göra det själv: läsregeln på den sökvägen är `isOwner(uid)`,
  så ingen klientfråga kan spänna över andras träd. Servern hittar dem på
  `fromUid`, ett fält reglerna pinnar vid skapandet och gör oföränderligt.

  Samma sopning gör det för ett konto som raderats i Firebase Console. De två
  dörrarna skriver INTE på samma sätt — knappens väg och sopningens väg har olika
  tak och olika felbeteende. Mekanismen står i `SENT_INVITE_BATCH_LIMIT`s egen
  kommentar och i posten daterad 2026-09-10 i `.claude/rules/accepted-deviations.md`;
  den upprepas inte här, eftersom två exemplar av ett beslut är två saker som kan
  glida isär.
- **Mina spår i grupper jag bara är MEDLEM i raderas också** (BIN-1278, Malins
  beslut 2026-09-23). Samma spår som i ägarfallet ovan: `watchlist.addedBy`,
  mitt betyg i `watchlist.memberRatings`, `sessionHistory.pickedByUid` och mitt
  uid ur `sessionHistory.participantUids`, utöver raderna under mitt eget uid. Görs av servern, i samma anropbara funktion,
  EFTER överlämningen. Mitt uid tas sedan ur `memberUids` av klientkaskaden, som
  förut.

### Att lämna en grupp → samma spår raderas (BIN-1260, Malins beslut 2026-09-23)

Själva utträdet är en klientskrivning och oförändrat: mitt uid ur `memberUids`,
`members/{uid}` och `household/{uid}` raderas. Efteråt anropar appen den anropbara
`eraseMyGroupTraces`, som raderar resten: `joinAttempts/{uid}`, varje
`watchlist/*/progress/{uid}`, och rensar `watchlist.addedBy`, mitt betyg i
`watchlist.memberRatings`, `sessionHistory.pickedByUid` och
`sessionHistory.participantUids` där de pekar på mig. Titlarna, historikraderna och
de andra medlemmarnas betyg blir kvar i gruppen.

Steget är bäst-möjligt: faller det står utträdet ändå, och felet rapporteras.

Betyget (`watchlist.memberRatings.<uid>`) rensas sedan BIN-1306, Malins beslut
2026-09-26, i samma steg som `addedBy`. Härled steget:

```
git grep -n -e clearRatingIds -e clearAddedByIds -- functions/src/groupHandover/logic.ts
```

### Hushålls-bidrag (delade prenumerationskostnader) → Samtyckesbaserad, självstyrd radering (BIN-184, 2026-07-05)

`groups/{gid}/household/{uid}` — en OPT-IN "Hushåll"-yta i grupper. Varje
medlem skriver bara sitt eget bidrag (aldrig andras):

- **Innehåll:** `providerIds` (vilka tjänster), `providerCosts` (kr/tjänst,
  ordinarie pris — INGA nivå-/tier-namn, medveten minimering),
  `providerCampaigns` (kampanjpris + slutdatum, så kampanjer auto-återgår till
  ordinarie pris), `activeProviderIds` (vilka av tjänsterna som bär minst en
  osedd titel i backloggen — **usage-härlett, aldrig självrapporterat, och
  bara på tjänste-nivå, aldrig titel-nivå**; DPO-krav om att inte exponera VAD
  någon tittar på, bara VILKEN tjänst som bär vikt), `updatedAt`
  (server-stämplad). Sedan 2026-10-31 (ADR 0026) dessutom, valfritt:
  `soonProviderIds` (tjänster där medlemmen har något nytt inom 30 dagar —
  bara tjänsten, aldrig titel eller datum; skrivs först när medlemmen delat om
  under den samtyckestext som nämner det), `votes` (medlemmens röst per tjänst:
  `ok`, `keep` eller `wait`) och `votesMonth` (månaden rösterna gäller). Inget
  namn lagras i bidraget; namnet vid en röst läses ur `members/{uid}`. Sedan
  2026-11-03 (ADR 0029), bara i en grupp av typen hushåll: `watchingNow`
  (titlarna medlemmen tittar på just nu, med TMDB-id, typ och titel, högst 10;
  aldrig status, betyg, tid eller anteckningar). Skrivs först när medlemmen
  delat under hushållets samtyckestext, som nämner titlarna.
- **Rättslig grund:** samtycke (art. 6.1.a) — explicit opt-in per grupp; en
  samtyckesskärm visas före första skrivningen. Att gå med i en grupp är INTE
  samtycke till att dela.
- **Vem kan läsa:** endast gruppmedlemmar som SJÄLVA delar (share-to-see-
  reciprocitet, `exists()`-check i `firestore.rules`) — se ADR 0010
  (`docs/org/adr/0010-household-read-gap.md`). Appens UI visar kostnaderna bara
  som aggregat ("Disney+ betalas av 2 av er"); rösterna visas med namn
  (ADR 0026). En delande medlem kan tekniskt läsa en
  annan medlems post-för-post-lista; det är en medveten, founder-godkänd
  disclosure-lucka (ingen Cloud Function-proxy) — konsent-texten säger det
  rakt ut.
- **Radering:** ett tryck ("Sluta dela") raderar dokumentet omedelbart. Att
  lämna gruppen eller bli borttagen ur den raderar det också. Kontoradering
  raderar mitt eget `household/{uid}` i varje grupp jag är medlem i.
- **Privat titel:** en titel som medlemmen själv markerat Privat på titeln
  räknas inte in i `activeProviderIds`, `soonProviderIds` eller `watchingNow`
  (ADR 0027, ADR 0029). Att markera en titel Privat tar också bort den ur
  `watchingNow` i varje hushåll medlemmen delar i, direkt och inte först vid
  nästa besök i hushållet.
  Att tjänsten har osedda titlar delas ändå på tjänste-nivå, och samtyckesraden
  säger det.
- **Vänskap som upphör:** att ta bort eller blockera en vän tar inte bort hen
  ur ett hushåll man redan delar. Man slutar dela eller lämnar hushållet själv,
  och ägaren kan ta bort en medlem.
- **Retention:** inget tidsbaserat utgångsdatum — dokumentet lever tills
  återkallelse/lämnande/borttagning/kontoradering. De nya fälten ligger i
  samma dokument och raderas med det.
- **Gamla röster:** en röst gäller den månad som står i `votesMonth`
  (svensk tid). Röster från en tidigare månad ignoreras när de läses och skrivs
  över nästa gång medlemmens bidrag skrivs (en ny röst, en ändrad kostnad eller
  en ändrad backlog). Ingen server-städning tar bort dem däremellan, så en
  gammal röst kan ligga kvar i dokumentet tills dess, längst lika länge som
  dokumentet självt. Den visas inte och räknas inte.

### Användarnamn → Hård radering + release

`usernames/{username}` doc tas bort → användarnamnet blir tillgängligt
för framtida användare att claim:a.

Detta är en avvikelse från många plattformar som "tombstonar" usernames
för att förhindra imitation. Avvägning:
- Imitations-risken är låg (Binge är inte en celebrity-plattform)
- Låst-username-pool växer oändligt och är användarhostile

Om imitations-rapporter ökar senare — revisit: behåll username-doc med
`retired: true`-flagga, blockera claim.

**Föräldralösa reservationer (BIN-875, ADR 0020).** Löftet ovan kunde brytas
permanent fram till 2026-08-13. Kaskaden löste upp vilket handtag som skulle
frigöras ur profil-dokumentet, och ett avbrutet första försök hade redan raderat
det — så ett omförsök tappade reservationen tyst och handtaget stod upptaget för
alltid, av ett konto som inte finns. Två saker stänger det:

- Klienten frågar numera `usernames` på uid i stället, så ett omförsök hittar
  reservationen oavsett vad som redan är borta.
- `retentionCleanup` sveper dagligen efter `usernames/{name}` vars `uid` varken
  matchar ett `users/{uid}`-dokument eller ett levande Auth-konto, och frigör
  dem. Det täcker den som aldrig återvänder — inklusive den vars Auth-konto
  sopningen nedan hunnit ta först. Ett avstängt (men existerande) konto behåller
  sitt handtag; en misslyckad kontroll frigör ingenting.

### Avbruten kontoradering → fördröjning, inte brott

Raderingen tar bort Firestore-data först och Auth-kontot sist — klienten förlorar
varje skrivrättighet i samma stund som Auth-användaren är borta, så ordningen går
inte att vända. Ett avbrott däremellan (för gammal token, tappat nät) lämnar
alltså ett Auth-konto som lever med sin data raderad.

Malins beslut 2026-08-11 (**ADR 0019**): det tillståndet behandlas som en
**fördröjning inom artikel 12(3):s enmånadsfönster**, inte som ett brott mot
artikel 17 — **på villkor** att fönstret står skrivet här och att en sopning
håller det. Villkoret är inte kosmetiskt: utan sopningen finns ingen bortre gräns,
och då håller inte fördröjningsläsningen.

- **Fönster: 7 dygn.** `retentionCleanup` raderar dagligen Firebase Auth-konton
  som saknar ett `users/{uid}`-dokument och är äldre än så. Sju dygn ligger långt
  bortom varje övergående skrivfel vid registrering (de mäts i sekunder) och med
  god marginal inom enmånadsfönstret, även om en körning skulle missas.
- **Sopningen kan också VÄGRA.** Ett blast-radius-tak stoppar hela körningen om
  en orimlig andel av de kontrollerade kontona läses som föräldralösa — skyddet
  mot att en trasig fråga raderar alla på en gång. Vägran loggas och raderar
  ingenting, men den skjuter också upp fönstret ovan tills orsaken är åtgärdad.
  Igenkänning och åtgärd: `docs/RUNBOOK.md` §5d.
- **En nollträff betyder "kunde inte kolla", inte "fanns inget".** Både
  profil-kontrollen och Auth-kontrollen måste ha LYCKATS och svarat frånvarande;
  en misslyckad batch lämnar arbetet till nästa dag och loggas separat.
- **Enhetslokalt skydd, med kända hål.** Under tiden hindras profilen från att
  återskapas av en markör i `localStorage` (ADR 0019). Den finns per definition
  bara på den enhet raderingen startades på: en annan enhet, ett privat fönster
  eller rensad webbplatsdata har den inte. Det är det medvetet valda priset för
  att INTE lägga markören i Firestore — ett dokument under `users/{uid}` hade
  återskapat precis det som ska raderas (#5 Juridik, ADR 0019).
- **Och sopningen fångar INTE den som återkommer utan markör.** Tre saker som
  den tidigare formuleringen tonade ned, och som avgör hur detta ska läsas:
  - **Det räcker att sidan LADDAS.** Ingen aktiv handling krävs. En redan
    inloggad enhet som renderar vilken inloggad sida som helst anropar
    `ensureUserProfile`, som återskapar `users/{uid}`. Att kalla det "den som
    återvänder och använder appen" är fel — det är en sidladdning.
  - **Kontot lämnar sopningens urval PERMANENT, det fördröjs inte.**
    Kandidatvillkoret är "Auth-konto finns OCH `users/{uid}` bekräftat saknas".
    I samma stund profilen finns igen matchar kontot aldrig mer, oavsett hur
    lång tid som går. Det kommer tillbaka bara om användaren startar en NY
    radering.
  - **Det upphäver förutsättningen för fördröjningsläsningen ovan.** ADR 0019
    fråga 2 accepterar en fördröjning uttryckligen på villkor att fönstret är
    verkligt och sopat. För ett konto som hamnar här finns inget fönster.

  **Accepterat 2026-08-15 (Malins beslut, ADR 0022, BIN-879).** Luckan accepteras
  som den är. Skälen: bara kontoinnehavaren själv kan utlösa den (ingen
  tredje part vinner något och ingen ytterligare personuppgift exponeras), den
  substantiella datan i 25 samlingar är redan raderad av kaskaden innan detta
  läge alls kan uppstå, och full självbetjäning återstår — en ny radering
  startar om hela kedjan. Markören stannar i `localStorage`; ADR 0019:s förbud
  mot ett varaktigt dokument under `users/{uid}` gäller uttryckligen även den
  här frågan, så den är inte ett öppet uppslag för nästa som läser.

  **#6 Dataskyddsombudet var av annan mening** och ville laga i stället för att
  acceptera; skiljaktigheten och dess skäl står i ADR 0022 och är inte
  bortförhandlad. Omprövas om ett faktiskt supportärende visar ett konto i det
  här läget — då behandlas det som en försenad Art. 17-begäran som ska slutföras
  manuellt, inte som normaldrift. Igenkänning: `docs/RUNBOOK.md` §5f.

- **INTE accepterat: den omstämplade samtyckesposten.** När `ensureUserProfile`
  återskapar profilen ovan sätter den `termsAcceptedAt` och `ageConfirmedAt` till
  i dag, utan att något samtyckessteg visats. Det är inte en fördröjd radering —
  det är en påhittad efterlevnadspost, och båda rollerna pekade oberoende ut den
  som det som faktiskt har juridisk skärpa. Den bryts ut till en egen biljett med
  egen panel eftersom rättningen ligger i inloggningskoden. Att bara ändra
  spärren i `userDocWrite.ts` löser det INTE: den läser markören, som per
  definition saknas på den andra enheten.

### Den omstämplade samtyckesposten → stängd, med en kvarvarande lucka för nyregistrerade konton (BIN-909, 2026-08-27)

Efterföljare till sista punkten i avsnittet ovan, som säger att den påhittade
samtyckesposten bryts ut till en egen biljett. Den biljetten är byggd. Punkten står kvar
ordagrant — den beskrev öppet arbete — men beskriver inte längre koden.

`ensureUserProfile` skiljer nu på de två personer dess skapandegren tidigare betjänade
utan att kunna se skillnad: någon som loggar in med Google för första gången, och någon
som KOMMER TILLBAKA till ett konto vars profil är borta. Det enda som skiljer dem är
Auth-kontots ålder (`metadata.creationTime`).

- **Tröskel: fem minuter** (Malins beslut 2026-08-27). Ett konto som är äldre än så
  behandlas som återvändande: ingenting skrivs, och `ReconsentGate` ersätter hela appen
  tills användaren kryssat i båda rutorna — ålder och villkor var för sig — och tryckt på
  knappen. Först då skapas `users/{uid}`, och samtyckesstämplarna sätts med
  `serverTimestamp()` i det ögonblicket. Aldrig bakåtdaterade ur `creationTime`.
- **Felriktningen är vald.** En ny användare vars inloggning drar över fem minuter får
  kryssa i två rutor hon ändå skulle kryssat i. Det motsatta felet är den påhittade
  posten. Saknas `creationTime` helt läses kontot som NYTT — en bugg där ska kosta en
  omstämpling i ett sällsynt fall, inte låsa ute varje ny registrering.
- **ACCEPTERAD RESTLUCKA: ett Auth-konto som självt är högst lika gammalt som tröskeln.** Det som mäts
  är Auth-kontots ålder, och den rörs inte av att `users/{uid}` raderas — ett konto som
  passerat tröskeln gatas alltså hur kort tid som helst efter en radering. Fallet som INTE
  täcks är ett konto som är HÖGST fem minuter gammalt — jämförelsen är ett strikt `>`, så
  exakt fem minuter ligger kvar innanför — och som redan saknar profil: registrering, radering, kaskaden faller innan Auth-kontot hinner bort, och
  sessionen når en enhet utan markör inom fönstret. Ingen mindre siffra stänger den — varje fast tröskel
  har samma gräns — och den enda strukturella fixen vore en varaktig signal om att ett uid
  en gång haft en profil, vilket ADR 0019 och 0022 uttryckligen förbjuder under
  `users/{uid}`. Skriven här i stället för lämnad underförstådd, på #6 Dataskyddsombudets
  villkor.
- **Ingen varaktig markör finns, med flit.** Spärren lever i minnet i den flik som läste
  auth-tillståndet. En annan flik är ogatad tills dess eget auth-tillstånd omprövas, och
  det självläker vid omladdning. Det är samma avvägning som ADR 0022 redan gjort för
  raderingsmarkören, av samma skäl.
- **Företräde:** en påbörjad radering vinner. Är sessionen både märkt och gammal visas
  limbo-skärmen, inte samtyckesspärren — ett avbrutet konto ska aldrig erbjudas en knapp
  som skapar profilen på nytt.

### Avbrott mitt i kaskaden → kör om tills det är tomt

`applyDeletionPlan` committar i klumpar om ≤450 operationer. Varje klump är
atomär; serien av klumpar är det inte. Ett nätverksfel mitt i raderar alltså en
del av kontot och lämnar resten.

Läget löses av att användaren försöker igen: kaskaden bygger sin plan från
Firestore på nytt vid varje försök (ingen sparad plan, ingen återupptagningsmarkör
— se ADR 0016), raderingar mot redan raderade dokument är no-ops, och
användarnamnsreservationen hittas numera oavsett vad som redan är borta. Appen
säger det också — meddelandet skiljer sedan BIN-876 på "ingenting raderades" och
"en del kan redan vara borta", och båda pekar på ett omförsök. VAR knappen sitter
avgörs inte av vilket meddelande det är utan av när felet uppstod: föll det INNAN
markören lades ned står inställningssidan kvar och bär sin egen "Försök
igen"-knapp; föll det efter är sidan redan utbytt mot limbo-skärmen, som bär
"Slutför raderingen".

Sedan BIN-925 (2026-08-19) namnger bara `partial`-meddelandet den knappen.
`recent-login`-texten namnger ingen alls, eftersom den strängen renderas i BÅDA
lägena — med hand-over-taggen har limbo-skärmen knappen, utan den heter den enda
synliga kontrollen "Försök igen" — så varje formulering som pekar ut en knapp är
med nödvändighet falsk i det ena. `partial` har inte det problemet: den grenen kan
aldrig nås otaggad, så dess hänvisning är alltid sann.

**Kvarstående lucka: det delvis kaskaderade läget har INGET fönster och ingen
sopning.** Sopningen ovan letar efter Auth-konton *utan* `users/{uid}`. Avbryts
kaskaden innan profil-dokumentet raderats finns det kvar, sopningen rör kontot
inte, och den parning av dokumenterat fönster + sopning som ADR 0019 vilar på
existerar alltså inte för det läget. Enda vägen ut är att användaren själv
försöker igen. Supporten känner igen läget via `docs/RUNBOOK.md` §5d (läge b).
Det är en känd, oavslutad punkt — inte något den här texten påstår är löst.

**Kvarstående lucka, inte täckt av omförsöket:** avbryts kaskaden under
medlemsutträdesfasen kan användarens uid ligga kvar i `memberUids` på andra
användares grupper och i `editors` på delade listor. Ett omförsök städar det
(uppdateringarna byggs om från Firestore), men den som aldrig återvänder lämnar
dem kvar. De två halvorna har olika svar, och båda går att härleda ur koden.

`editors` på andras listor når fältsvepet. `FIELD_OWNED_CATEGORIES` i
`functions/src/retentionCleanup/fieldOwned.ts` innehåller `lists`, och kategorins insamlare i
`functions/src/retentionCleanup/index.ts` lägger varje lista där uid:t står i `editors` utan att
äga dokumentet i `arrayStrips`. Två förutsättningar hör till: svepet kör för ett uid som är
bekräftat borta ur Firebase Auth, och `FIELD_OWNED_MAX_DOCS_PER_UID` är ett
allt-eller-inget-tak per uid — ett konto över taket får ingenting struket.

`memberUids` på andras grupper når det inte, och det är ett avgjort och permanent undantag
snarare än en punkt som väntar på en fix: frågan ställs på `ownerUid`. Beslutet är bokfört i
`.claude/rules/accepted-deviations.md` under BIN-1063 steg 3, bunt 3 (2026-09-07). Supporten
ska alltså inte utlova en kommande rättning för det läget.

```
grep -n "ownerUid" functions/src/groupHandover/adminIo.ts
```

### Skrivvägar som vägrar under en pågående radering (BIN-1025, 2026-08-27)

BIN-1011 gav `updateProgress`-vägen en läsning av raderingsmarkören. Tilläggsvägen
(`upsertTitle` / `logViewing` → `writeTitle`) hade ingen, och den skriver en FULL nyttolast
som BIN-942:s create-golv släpper igenom — så en gammal flik kunde skapa ett
biblioteksdokument mitt under kaskaden. Nu vägrar `writeTitle` själv, genom att avvisa.

Samtidigt gatas gruppsynken: `groups/{gid}/watchlist/{id}/progress/{uid}` skrevs tidigare på
ALLA grenar av `updateProgress`, även den som inte skrev något lokalt. Det är ett medvetet
beslut (Malin 2026-08-20, BIN-954) och står kvar — det enda som numera stoppar synken är
markören, inte utfallet. Personuppgifter ska inte landa under ett uid vars radering pågår.

**Vad detta INTE är, och texten säger det hellre än antyder det:**

- **Ingen åtkomstkontroll.** `firestore.rules` är oförändrad och accepterar skrivningen på
  sina egna meriter. Det som stängs är kapplöpningen i det vanliga UI-flödet.
- **Enhetslokalt.** Markören bor i `localStorage`, så spärren finns bara på den enhet
  raderingen startades från. En andra enhet har ingen markör och kan fortfarande skriva.
  Den restposten är BIN-1023:s.
- **Stänger inte BIN-965:s residual.** Den luckan (en skrivning som passerar kontrollen
  mikrosekunder innan kaskadens radering landar) är avgjord och oförändrad, utan
  kompenserande radering. Den här ändringen stänger en annan och bredare lucka: att det
  inte fanns någon kontroll alls på den vägen.

## Tekniska implikationer

`AuthContext.deleteAccount` implementerar redan hård radering via
`writeBatch` i 450-ops chunks.

- `firestore.indexes.json` har redan single-field collection-group-index
  på `comments.uid` + `likes.uid` — behövs för delete-queryn.

### Enhetslokal data vid radering (localStorage)

Raderingskaskaden når Firestore och Auth. Enhetens egen lagring når den bara där den
uttryckligen anropas, och de två sorterna städas olika:

- **IndexedDB** (Firestores offline-cache) — `clearFirestorePersistence()` sist i
  `deleteAccount`.
- **localStorage** — inget generellt svep. `binge:pubprofile-sig:{uid}`, profilkortets
  skrivspärr, tas bort explicit via `clearPublicProfileSignature(uid)` efter att
  Auth-användaren är borta. Fram till BIN-817 (2026-08-09) höll den nyckeln dessutom
  visningsnamn, användarnamn, bild-URL och bio i **klartext**; den är nu en hash, så
  även en nyckel som överlever på en delad enhet (privat läge, kastad exception)
  röjer ingenting. Nya localStorage-nycklar som härleds ur persondata ska följa samma
  två regler: lagra en hash, och rensa i kaskaden.

- **localStorage, forts. (BIN-844, 2026-08-10)** — två nycklar till städas nu, och en
  tredje sak görs som INTE är en localStorage-fråga:
  - `binge:groupInvite:{groupId}` — svepas med prefix av `clearAllInviteTokens()` vid
    **radering**, inte vid utloggning. Bara en grupps ÄGARE cachar klartexten.
    Att svepa vid utloggning övervägdes och valdes bort av Malin
    mot en delad panel: appen visar värdet bara för ägaren, medan svepet hade kostat
    ägaren den egna länken — enda vägen tillbaka är "Generera ny", som ogiltigförklarar
    länken som redan delats med folk som inte klickat än.
  - `binge:fcm:tokenId:{uid}` — tas bort av `clearLocalPushTokenId(uid)` vid radering.
    **Detta är städning av en dinglande pekare, inte ny Art. 17-täckning:** serversidans
    `users/{uid}/fcmTokens/*` raderas redan av kaskaden (se "Operationell metadata"
    ovan). Att rensa nyckeln stoppar ingen notis.
  - **Utloggning avregistrerar nu push på riktigt** — `signOut` anropar
    `disablePushForUser(uid)` FÖRE `firebaseSignOut`, vilket raderar
    `users/{uid}/fcmTokens/{id}`. Det var den faktiska delad-enhet-läckan: notiser
    fortsatte nå en dator man loggat ut från. Ordningen är bindande — efter utloggningen
    har klienten ingen behörighet att radera doc:et.

    **Avregistreringen är best-effort, och det är tre saker den inte gör.** Den hoppas
    över helt om enheten saknar den lokala token-pekaren — en webbläsare vars
    localStorage rensats har fortfarande en registrerad token serversidigt som ingen
    utloggning når. Den släpps efter 2 sekunder om skrivningen inte hunnit bekräftas
    (offline eller trög uppkoppling), och då står token kvar och notiserna fortsätter.
    Och en session som tar slut via tyst utgång eller återkallelse — utan klick på
    Logga ut — kan inte göra skrivningen alls, eftersom den kräver en levande token.
    Alla tre lämnar samma tillstånd som före ändringen; ingen av dem gör det värre.

- **localStorage, sparade vyer (BIN-1462, 2026-10-29)** — `binge:filters:*` och
  `binge:sort:*` (bibliotekets filter med egna taggnamn, rekommendationsfiltret,
  sorteringen per biblioteksvy och per grupp-id) svepas med prefix av
  `clearPersistedViewState()` vid **utloggning** i varje flik där sessionen tar slut,
  och vid **radering**. En besökare som aldrig loggat in behåller sina. Kvar: en flik som
  stängts med levande session, eller en session som gått ut eller återkallats medan
  webbläsaren var stängd, svepas först vid nästa utloggning i den webbläsaren.

**Medvetet kvarlämnade, genomgångna och beslutade** (inte "ännu inte tittade på"):
`binge-session-pid-{sessionId}` / `binge-my-sessions`, `binge:wasLoggedIn` och
`binge:rec-rotation:{rowKey}`. Motivering: bekvämlighet — att rensa sessionslistan hade
kostat en återvändande användare sina Tillsammans-sessioner vid varje utloggning, även
hemma. För `binge-session-pid-*` är detta **inte ett nytt beslut**: det är samma
avvägning (efemär data, olistad-länk-tillit, bekvämlighet före minimering) som redan
ratificerades mot full panel 2026-07-16 — se **ADR 0015**. Ska läsas som en
sammanhängande position, inte återupptäckas som en öppen fråga.

Listan är fortfarande **inte** uttömmande, och §8:s motsvarande brasklapp ska stå kvar:
tre av de sex ursprungligen flaggade nycklarna ligger fortfarande utanför den itemiserade
listan.

### Arbetsposition: räknas en hash av persondata som persondata? (2026-08-10)

Nedtecknad av #5 Juridik/GDPR, öppen sedan BIN-817. **Detta är en arbetsposition, inte ett
påstående om fastslagen rätt.**

En icke-reversibel hash är inte automatiskt anonym data enligt skäl 26 — pseudonymisering
minskar identifierbarheten men tar inte bort den. Om ett hashat värde fortfarande är
persondata avgörs av om återställning är *rimligen sannolik* givet indatans entropi:

- **Hög entropi** (ett uid, en genererad token) → behandlas som **inte** persondata;
  återställning är ogenomförbar.
- **Låg eller uppräknelig entropi** (visningsnamn, användarnamn, annan fritext ur ett
  begränsat rum) → behandlas som **fortfarande** persondata; en ordboks- eller
  rainbow-table-attack mot ett litet kandidatrum är ett "medel som rimligen kan komma
  att användas".

Tumregel för den här kodbasen: att hasha ett fält uppfyller **säkerhetsmålet** (ingen
klartext-PII på en delad enhet) men tar inte i sig bort fältet ur redovisnings- eller
raderingsomfånget — den bedömningen görs per fält utifrån entropi, inte automatiskt av
att hashning skett. `binge:pubprofile-sig` (härlett ur visningsnamn/användarnamn/bio)
hamnar på "fortfarande persondata"-sidan och täcks korrekt av §8:s brasklapp snarare än
att betraktas som nyligen anonymiserat.

Omprövas om IMY publicerar vägledning eller om EU-domstolen snävar in eller vidgar
testet för pseudonymisering kontra anonymisering.

> **Historik-/incident-not (BIN-505, 2026-07-14):** en tidigare rules-brist gjorde
> `users/{uid}` (email/hemkommun/kostnader) och watchlist-`notes` läsbara för
> publik/vänner. Fixad + internt breach-register enligt GDPR Art. 33(5):
> [`docs/incidents/2026-07-14-bin505-profile-pii-exposure.md`](incidents/2026-07-14-bin505-profile-pii-exposure.md).

## Export- vs raderingstäckning (BIN-328)

Både GDPR-exporten (Art. 20, `buildUserExport`) och kontoraderingen (Art. 17,
`deleteAccount`) läser samma kärna: `collectUserDataSnapshots`
(`src/lib/firebase/userData.ts`). Varje snapshot-nyckel ska vara wired in i
**båda** flödena. Ett kompileringstidskontrakt
(`src/lib/firebase/dataExport.coverage.test.ts`) tvingar varje ny nyckel att
klassificeras — annars failar bygget.

**Tre nycklar är medvetet UNDANTAGNA ur exporten** (men raderas ändå av
cascaden) — operationell metadata, inte användarens "lämnade" personuppgifter:

- `fcmTokens` — device-push-tokens, system-genererade, meningslösa utanför Firebase.
- `reportMeta` — rapport-throttle-stämpel (timestamp/räknare), inte rapportinnehåll.
- `askBingeMeta` — Ask-Binge LLM-fallback-throttle (timestamp/räknare).

**En nyckel är medvetet UNDANTAGEN ur cascaden** (men ingår i exporten):

- `followers` — inkommande följare. Varje doc ägs av följaren (rules:
  `isOwner(followerUid)`), så kontoinnehavaren kan inte radera dem. Dangling-
  referenser filtreras lazy på läsning och städas av den veckovisa
  `reclaimOrphanFollows`-sweepen.

**Täckningsgräns (ärlig):** kontraktet skyddar nycklar som finns i kärnan.

**Console-bypass (känd begränsning):** `deleteAccount`-cascaden körs bara vid
självservice-radering i appen. Raderar en admin ett konto direkt i Firebase
Auth Console körs INGEN klient-cascade (det finns ingen Auth-`onDelete`-trigger),
så cascade-bara-data blir kvar. För den
**säkerhetskänsliga** delen — plaintext-invite-tokenet i `joinAttempts` (BIN-329)
— är detta nu täppt: den schemalagda `retentionCleanup`-sweepen raderar varje
joinAttempt äldre än 1 timme oavsett hur kontot försvann (admin SDK kringgår
reglerna). **`fcmTokens` är INTE längre kvar i den luckan** — de har ett eget svep
sedan BIN-848, se §"Push-tokens för konton Auth inte längre erkänner" nedan.

**Sedan BIN-1023 är luckans uid-nycklade del också täppt** — se §"Data vars
ägar-uid inte längre finns i Auth" nedan för exakt vad svepet raderar, vilken
klocka fönstret mäts mot, och vad som fortfarande står kvar.

**BIN-1063 steg 3 tar också en del av det fältägda innehållet** — se
§"Data vars ägar-uid inte längre finns i Auth" nedan, stycket om det fältägda
innehållet, för vilka kategorier svepet tar, vad det medvetet lämnar, och vad
dokumentbudgeten gör när ett konto är för stort.

## Retention-policy för icke-raderad data

### TMDB-fält-svep (BIN-402 / BIN-468) — aktiv auto-retention på tredjeparts-cachedata

**Syfte:** TMDB:s API-villkor §1.C förbjuder caching av TMDB-härledd data > 6 mån.
Watchlist-docs denormaliserar TMDB-fält utan TTL. Den schemalagda Cloud Functionen
`tmdbFieldsSweep` (månadsvis, `functions/src/tmdbTosSweep/`) **rensar** (nullar) dessa
fält när de är äldre än **5 mån** (medveten marginal under 6-månaderstaket) eller saknar
färskhetsstämpel.

**Per-grupp-färskhet (BIN-468):** en enda doc-nivå-stämpel räckte inte — titelsidan
skriver bara en delmängd av blocket men förnyar stämpeln, så en användare som bara
öppnar titelsidor kunde hålla stämpeln färsk i evighet medan providers/next-air-data
tyst åldrades förbi 6 mån. Fältet är därför uppdelat i **tre oberoende grupper**, var
och en med sin EGEN stämpel, staleness-check (5 mån) och reparationsväg. Svepen rensar
varje grupp för sig när dess stämpel är stale/saknas, och **raderar den gruppens stämpel
vid rensning** så att gruppens egen reparationsväg repopulerar den — aldrig med
överskrivning av en syskongrupp som fortfarande är färsk:

| Grupp | Fält | Stämpel | Reparationsväg |
|---|---|---|---|
| static | `title`, `posterPath`, `genreIds`, `tmdbStatus`, `runtime` | `tmdbFieldsRefreshedAt` | `upsertTitle`/`logViewing` + titelsidans `refreshTmdbFields`, och `titleRepair` när biblioteket laddas (ADR 0031) |
| providers | `providers` | `providersCheckedAt` | advisor/backfill; titelsidan som *fallback* (bara när `providersCheckedAt` inte är färskare än 60 d, så en färskare advisor-koll aldrig klobbras) |
| nextair | `nextAirDate`, `nextAirCode`, `nextAirProvider`, `digitalReleaseDate` | `nextAirUpdatedAt` | kalender-`nextAirReadRepair` (om-stämplar även vid oförändrat värde när stämpeln > 90 d, så en stabil `digitalReleaseDate` inte fryser → onödig rensa-rep, BIN-468 A3) |

**Terminal null-state:** en användare som t.ex. aldrig öppnar Kalendern reparerar aldrig
sin nextair-grupp — den rensas då till **null** och förblir null. Det är avsiktligt och
compliant: att visa *ingenting* är ToS-säkert, att visa stale TMDB-data är överträdelsen.
Null är alltså det korrekta slutläget, inte en bugg.

**Avgränsning (INTE användardata):** hård fält-allowlist per grupp — rör ALDRIG
user-authored fält (`status`, `rating`, `ratedAt`, `notes`, `tags`, `watchedAt`) eller
`updatedAt` (driver "Fortsätt titta"-sorteringen). Test-låst (`FORBIDDEN_FIELDS` +
per-grupp-nyckeluppsättningar i `logic.test.ts`). Det är dataminimering på
processor-cache, inte radering av användarens egna data — ingen ny rättslig grund krävs
(ADR 0009, DPO-panel 2026-07-11/2026-07-12).

**GDPR-export:** en rensad TMDB-grupp kan visa sig som `null` i en Art. 20-export
(`buildUserExport` exporterar hela råa watchlist-doc:en, cleared eller ej). Det är
förväntat och compliant — TMDB-fält är icke-personlig tredjeparts-metadata (se
export-README), inte dataförlust. En framtida ändring ska INTE "fixa" ett null-fält
som saknad data.

**Stämpelns integritet (Security):** de tre stämplarna är sweep-freshness-gates —
`firestore.rules` binder alla tre `is timestamp && <= request.time` (envägs-ratchet) så
en klient inte kan förfalska en framtida stämpel och få svepen att hoppa över en grupp i
evighet.

**Dry-run som default:** funktionen skriver inget förrän
`sweepState/tmdbFieldsSweep.mutateEnabled === true` (flippas i Console efter granskad
dry-run). Audit-record per körning i `sweepState/tmdbFieldsSweep.lastRun` inkl. en
**per-grupp**-uppdelning (`docsWouldClearByGroup`) — enable-grinden kräver att static- +
providers-grupperna ligger < 5 % rensning över ≥ 2 månaders dry-runs innan flip (nextair
undantas då den bara propagerar via Kalender-besök), plus en missad-körning-larm och en
konvergens-check mot `MAX_CLEARS_PER_RUN` (DBA-villkor).

### Spoilerfria avsnittssammanfattningar (BIN-185) — durabel delad cache, ingen TTL

`recaps/{tmdbId}_{s}_{e}` — en publik, delad cache av AI-genererade "var jag slutade"-sammanfattningar,
genererade en gång globalt per (serie, säsong, avsnitt) och serverade till alla. Sedan story-so-far-
omdesignen (2026-07-12, schemaVersion 2) har varje dokument även ett valfritt `textFull`-fält (fylligare
"den här säsongen hittills"-sammanfattning, samma boundary) för "Visa säsongens sammanfattning"-panelen.
Utöver boundary-dokumenten finns `recaps/{tmdbId}_season_{n}` — en helsäsongs-sammanfattning per AVSLUTAD
säsong, skriven en gång, för "Visa tidigare säsonger". **Ingen personuppgift** finns i någon av dessa
(inga uid, bara serie/säsongs/avsnitts-ID + text + källor); de är därför korrekt utanför
`collectUserDataSnapshots` (varken export eller radering rör dem). Skrivna ENDAST av den offline
`/recap`-batchen (Admin SDK); klienter kan bara läsa.

**Retention:** durabel för alltid, ingen TTL — samma klass som `titleRatings`. Till skillnad från BIN-402:
sammanfattningarna är **härledda från Wikipedia (CC BY-SA)**, inte TMDB-data, så TMDB:s §1.C-6-månaderstak
gäller INTE. En dålig/förgiftad post rättas via Admin-SDK (purge/regenerera — se runbook), inte via en
schemalagd svep. Se ADR 0011 för CC BY-SA-hållningen.

### "Släpps idag"-dedup-markörer (BIN-464) — 30-dagars svep (GDPR Art. 17 + tillväxtgräns)

`releaseNotifyState/{tmdbId}/notified/{uid}` — en per-användare-markör som
`availableNotify`-jobbet skriver när det pushat "släpps idag" för en bevakad film,
så samma användare inte får en andra push för samma digitala släppdatum. Doc-id är
`uid`, innehållet är `{ notifiedDate, updatedAt }`.

- **Varför den inte kan raderas via kontocascaden:** collectionen har INGEN
  `firestore.rules`-match → klienter är default-nekade, bara Admin SDK (Cloud
  Functions) rör den. Klientens `deleteAccount`-cascade körs med användarens egen
  auth och kan därför inte nå den (en `batch.delete` skulle nekas och — eftersom
  batchen är atomär — spränga hela raderingen). Samma form som `joinAttempts`.
- **Beslut:** den schemalagda `retentionCleanup`-sweepen (Admin SDK, kringgår
  reglerna) raderar varje markör vars `updatedAt` är äldre än **30 dagar**
  (`RELEASE_MARKER_MAX_AGE_MS`). Det är markörens ENDA Art. 17-raderingsväg och
  täcker självservice-, övergivna OCH Console-raderade konton lika.
- **Varför 30 dagar är säkert:** markörens enda funktion är dedup över catch-up-
  fönstret (`RELEASE_CATCHUP_GRACE_DAYS` = 3 dagar efter släppdatumet). När
  fönstret stängt kan `releaseDateToFire` aldrig returnera det passerade datumet
  igen, så markören är död vikt. 30 dagar är rejäl marginal över 3-dagarsfönstret
  (en fortfarande användbar markör reaps aldrig) och samtidigt prompt radering av
  uid-identifierande beteendedata (vilken film en användare bevakade / notifierades
  om, och när). Ett förnyat släppdatum stämplar om `updatedAt` → markören
  nollställer sin egen klocka. Ingen `firestore.indexes.json`-post krävs (svepet
  pagesar på `__name__` via det automatiska collection-group-indexet, som de andra).

### Spärr mot upprepade vänförfrågnings-pushar (BIN-1129, 2026-09-15) — 3-dygns svep

`friendRequestPushes/{mottagarUid}_{avsändarUid}` — `{ lastPushedAt }`, skrivs av
`onFriendRequestCreate`. Finns markören och är yngre
än ett dygn skickas ingen ny push för samma par; förfrågan landar ändå.

- **Vad den säger om en person:** att två konton har haft en vänförfrågan mellan sig.
  Inget innehåll.
- **Rättslig grund:** berättigat intresse (missbruksskydd), samma klass som integritets-
  sidan redan beskriver. Integritetssidan ändras inte.
- **Utanför exporten:** operationell metadata utan användarsynlig funktion, samma bucket
  som dedup-markörerna ovan. Den ligger utanför `users/`, så varken exporten eller
  klientens kontoradering når den — samlingen har ingen `firestore.rules`-match och
  klienter nekas.
- **Radering:** `retentionCleanup` raderar varje markör vars `lastPushedAt` är äldre än
  `FRIEND_REQUEST_PUSH_MARKER_MAX_AGE_MS` i `functions/src/friendRequestPush/logic.ts`.
  Maxåldern är längre än pushfönstret; ett test i `logic.test.ts` pinnar det, eftersom en
  bortstädad markör läses som "aldrig pushat".

### Spärr mot upprepade följ-notiser ("Någon följer dig nu", 2026-10-11) — 7-dygns svep

`followPushes/{mottagarUid}_{följarUid}` — `{ lastPushedAt }`, och `followPushes/{mottagarUid}`
— `{ windowStartedAt, count, lastPushedAt }`. Båda skrivs av `onFollowCreate`. Finns
parmarkören och är yngre än ett dygn får mottagaren ingen ny notis från samma följare;
mottagarmarkören räknar notiser inom en timme och håller tillbaka dem över taket i
`functions/src/followPush/logic.ts`. Följet landar ändå.

- **Vad den säger om en person:** att ett konto har börjat följa ett annat, och när
  mottagaren senast fick en följ-notis. Inget innehåll.
- **Rättslig grund:** berättigat intresse (missbruksskydd mot notisspam).
- **Utanför exporten:** operationell metadata utan användarsynlig funktion, samma bucket
  som `friendRequestPushes` ovan. Den ligger utanför `users/`, så varken exporten eller
  klientens kontoradering når den. `firestore.rules` nekar all klientåtkomst uttryckligen.
- **Radering:** `retentionCleanup` raderar varje markör vars `lastPushedAt` är äldre än
  `FOLLOW_PUSH_MARKER_MAX_AGE_MS` i `functions/src/followPush/logic.ts`, båda formerna i
  samma pass. Maxåldern är längre än båda fönstren; ett test i `logic.test.ts` pinnar det,
  eftersom en bortstädad markör läses som "aldrig notifierat". Klientens kontoradering når
  dem inte, så ett raderat kontos markörer ligger kvar tills svepet tar dem.
- **Själva notisen** är ett kort i `users/{uid}/notifications` och följer de korten: med i
  exporten, raderas med kontot och efter 90 dagar. Mottagaren stänger av den under
  Inställningar, Notiser (`notificationSettings.followNotify`).
- **Följarens namn** står i kortet och pushen bara om mottagaren får läsa följarens
  `publicProfiles`-dokument (`followerVisibleTo` i `functions/src/followPush/logic.ts`).
  För det läser funktionen följarens `users/{följarUid}` och
  `users/{följarUid}/friends/{mottagarUid}`. Annars står det "Någon följer dig nu" och
  kortet länkar till Vänner. Kort skrivna före den spärren, sedan `542cf856`, kan bära namnet
  på en privat följare; se BIN-1459.

### Bjud in till Tillsammans (2026-11-03) — 7-dygns svep och 2-dygns svep

`users/{mottagarUid}/sessionInvites/{sessionId}_{avsändarUid}` — `{ fromUid, fromName,
sessionId, createdAt }`, skrivs av värden i appen när en session skapas. Bara
mottagaren kan läsa och radera den; "Gå med" och "Avböj" raderar den direkt.
`sessionInvitePushes/{mottagarUid}_{avsändarUid}` — `{ recipientUid, fromUid,
lastPushedAt }`, skrivs av `onSessionInviteCreate`. Finns markören och är yngre än en
timme får mottagaren ingen ny notis från samma värd; inbjudan landar ändå. Tar en
mottagare emot fler väntande inbjudningar än taket i
`functions/src/sessionInvitePush/logic.ts` raderar funktionen den nya utan notis.

- **Vad den säger om en person:** att en värd har bjudit in någon till en
  Tillsammans-session, avsändarens namn, och när. Sessions-id:t är sessionens
  åtkomstnyckel och står bara i mottagarens egen inbjudan, aldrig i push, notiskort
  eller logg.
- **Rättslig grund:** avtal (funktionen användaren använder) för inbjudan;
  berättigat intresse (missbruksskydd mot notisspam) för markören.
- **Export:** inbjudningarna till mig (`sessionInvites`) och markörerna som nämner mig
  som mottagare eller avsändare (`sessionInvitePushesReceived`,
  `sessionInvitePushesSent`). Inbjudningar jag skickat ingår inte, eftersom de ligger
  i mottagarens träd och bara mottagaren får läsa dem.
- **Radering:** `retentionCleanup` raderar en inbjudan vars `createdAt` är äldre än
  `SESSION_INVITE_MAX_AGE_MS` och en markör vars `lastPushedAt` är äldre än
  `SESSION_INVITE_PUSH_MARKER_MAX_AGE_MS`, båda i
  `functions/src/sessionInvitePush/logic.ts`. Vid kontoradering raderar kaskaden mina
  inkomna inbjudningar, och `handOverOwnedGroups` raderar de jag skickat och varje
  markör som nämner mig som mottagare. En markör som nämner mig som avsändare raderas
  bara när den inte längre håller tillbaka en notis, alltså när `lastPushedAt` är
  minst `SESSION_INVITE_PUSH_WINDOW_MS` gammal; en yngre ligger kvar tills svepet tar
  den. Funktionen kan anropas utan att kontot raderas, och en raderad färsk markör
  skulle släppa fram en ny notis till samma mottagare direkt. Ett konto raderat från
  Firebase-konsolen når bara svepet.
- **Inställning:** mottagaren stänger av inbjudningar under Inställningar, Notiser
  (`notificationSettings.sessionInviteNotify`). Då nekar reglerna nya inbjudningar.
- **Själva notisen** är ett kort i `users/{uid}/notifications` och följer de korten:
  med i exporten, raderas med kontot och efter 90 dagar.

### Kön till morgonfrågan om nya avsnitt (BIN-1475, 2026-10-31)

`episodeNotifyState/{tmdbId}.pending[]` — varje post är `{ episodeId, season, episode,
airDate, uids, queuedAt }`. `episodeReleaseNotify` lägger dit uid:n för den som är ikapp
på serien när ett nytt avsnitt sänts; `episodeMorningDigest` gör kort och push av kön.

- **Vad den säger om en person:** att ett konto följer en viss serie och var ikapp när
  avsnittet kom. Inget innehåll.
- **Utanför exporten:** operationell kö utan egen användarsynlig funktion, samma bucket
  som `friendRequestPushes` ovan. Det användaren ser, kortet i
  `users/{uid}/notifications`, följer korten: med i exporten, raderas med kontot och
  efter 90 dagar. Samlingen har ingen `firestore.rules`-match, så klienter nekas och
  klientens kontoradering når den inte.
- **Radering:** `settlePending` i `functions/src/episodeDigest/logic.ts`, körd av
  `episodeMorningDigest`, tar bort varje uid som körningen blev klar med och varje post
  äldre än `MAX_QUEUE_AGE_MS`. Ett konto raderat i appen saknar `users/{uid}`, räknas därför som
  klart (`itemsForUser` returnerar null) och tas bort vid nästa körning.
- **Säkerhetsnät:** `episodeReleaseNotify` (var sjätte timme) tar bort poster äldre än
  `MAX_QUEUE_AGE_MS` via `trimStaleQueue`, så kön har en övre gräns även när
  `episodeMorningDigest` står stilla. Statusdokumentet blir kvar, eftersom det också bär
  `lastNotifiedEpisode`. Om båda jobben står still ligger kön kvar; `retentionCleanup`
  sveper den inte.
- **Gräns och fördröjning:** en post går ut efter 3 dygn (`MAX_QUEUE_AGE_MS`) och tas bort av
  nästa körning av jobben ovan. Ett raderat kontos uid lämnar kön genom att posten går ut
  eller att nästa 08:00-körning gör uid:t klart, inte på begäran.

### Push-tokens för konton Auth inte längre erkänner (BIN-848, 2026-08-10)

`users/{uid}/fcmTokens/*` för uid vars Auth-användare **saknas eller är spärrad**.

- **Problemet:** `sendPushToUser` grindar på profildokumentets
  `notificationSettings.pushEnabled` och frågar aldrig Auth. En radering eller
  spärr gjord i Firebase-konsolen kör ingen klientkaskad och lämnar varje
  Firestore-dokument på plats — så personens enhet fortsätter få notiser i
  evighet. FCM:s egen självläkning (`registration-token-not-registered`) slår
  inte till: token är fullt giltig på en levande webbläsare.
- **Varför klienten inte kan laga det:** när behörigheten väl är återkallad har
  den ingen rätt att radera sitt eget token-dokument. Samma form som
  `joinAttempts` och släpp-markörerna — därför samma svep.
- **Beslut:** `retentionCleanup` samlar ägar-uid för alla `fcmTokens`-dokument i
  ett paginerat collection-group-pass och slår upp dem via Admin-SDK:ns
  `getUsers()` i batchar om högst 100. Token-dokumenten raderas för uid som
  ligger i svarets `notFound`-lista, och för konton som returneras med
  `disabled: true`.
- **Säkerhetsregler, alla avsiktliga.**
  1. "Raderad" läses ur svarets egna `notFound`-lista — aldrig härlett ur att ett
     uid saknas i `users`. Spärrade konton returneras nämligen I `users`.
  2. En `getUsers()`-batch som kastar (nätfel, kvot, Auth-avbrott) raderar
     ingenting alls för den batchen. "Kunde inte verifiera" är inte "borta".
- **Fördröjning:** upp till 24 timmar. Accepterat — notiserna gäller personens
  egen watchlist och egna vänner, inte tredje parts data, och token-dokumenten kan
  raderas direkt i konsolen om det brådskar.
- **Detta är INTE "avregistrera när sessionen tar slut".** En stängd webbläsare
  ska fortsätta få push; det är hela poängen med push. Bara centralt återkallade
  konton omfattas.
- **Konsekvens att känna till:** låser du upp ett spärrat konto igen kommer push
  inte tillbaka av sig själv — personen måste öppna appen och godkänna notiser på
  nytt. Kryssrutan i Inställningar kommer dessutom **se förkryssad ut**, eftersom
  kontoflaggan `pushEnabled` lämnas orörd och servern inte kan rensa enhetens
  lokala pekare: hen måste slå AV och PÅ den igen för att få tillbaka notiser. #27 DBA lyfte det som skäl att lämna `disabled`-hinken till ett eget
  beslut; Malin namngav uttryckligen spärrade konton som fallet hon ville ha
  täckt, så hinken byggdes.

### Data vars ägar-uid inte längre finns i Auth (BIN-1023, 2026-08-30)

Spegelbilden av orphan-auth-svepet ovan. Det svepet letar ett Auth-konto utan
data; det här letar data utan Auth-konto.

**Vad som producerar läget.** En radering av Auth-användaren direkt i Firebase
Console. Ingen klient-cascade körs, så varje dokument under `users/{uid}` ligger
kvar — och ägaren kan inte längre logga in för att göra om raderingen. Biljetten
beskrev en avbruten klient-cascade som orsak; det stämmer nästan aldrig, eftersom
`collectDeletionRefs` köar watchlist i sektion 1 och `users/{uid}` i sektion 9
och committar chunkarna i ordning.

**Vad svepet raderar.** Hela `users/{uid}`-trädet via `recursiveDelete` — alltså
profildokumentet och samtliga undersamlingar, inte bara `watchlist` — plus
`publicProfiles/{uid}`. Den senare ligger utanför trädet och är världsläsbar, så
den raderas FÖRST: när trädet är borta slutar uid:t dyka upp i genomsökningen och
en kvarlämnad projektion vore onåbar för varje senare körning.

**Fönstret, och vilken klocka det mäts mot.** `ORPHAN_DATA_MIN_OBSERVED_MS` = **3
dygn**, och storheten är *hur länge vi själva har observerat uid:t som bekräftat
frånvarande från Auth* — inte kontots ålder. Kontots ålder finns inte att läsa
här; kontot är borta. Första körningen som ser uid:t frånvarande skriver
`orphanWatch/{uid}` med `firstSeenAt` och raderar ingenting. En senare körning
raderar när stämpeln är äldre än golvet. Läser uid:t närvarande igen städas
stämpeln bort och klockan nollställs.

Tre dygn garanterar minst två dagliga körningar även om en körning fallerar helt
och nästa infaller på en helg, och lämnar fyra veckor kvar inom den månad
Art. 12(3) medger. Systersvepets sju dygn är ett annat tal för en annan storhet
och ska inte harmoniseras hit.

**Skyddsräcken.** Frånvaro läses bara ur `getUsers()`s egen `notFound`-lista, så
en fallerad batch bidrar med noll kandidater och ett `disabled: true`-konto — hur
moderering stänger av någon — räknas aldrig som borta. Det delade taket
(`withinOrphanCeiling`) vägrar hela körningen om kandidatmängden är orimlig.

**Det fältägda innehållet (BIN-1063 steg 3, 2026-09-07).** Innehåll som ägs via
ett FÄLT i stället för via uid:t i sökvägen sveps numera också. Uppräkningen står
inte här: den går inaktuell nästa gång en kategori läggs till, vilket redan har
hänt en gång. Läs `FIELD_OWNED_CATEGORIES` i
`functions/src/retentionCleanup/fieldOwned.ts`; sviten har en test som fäller om
körningen och listan glider isär.

En kategori som frågar med ett collection group-predikat behöver dessutom ett
`fieldOverrides`-index i `firestore.indexes.json`. Saknas det kastar frågan i drift
och sopningen hoppar över det uid:t tills indexet byggts.

**När en recension raderas följer ANDRAS likes och kommentarer under den med.**
Frågan filtrerar inte på uid — den listar allt under recensionen. Det är
TILLÅTET, inte krävt: en like eller kommentar under en recension som inte längre
finns har ingenting att hänga på, och att behålla den hade bevarat en fristående
post om en text ingen kan läsa. Står det här för att en framtida granskare inte
ska läsa en försvunnen like som omfångsglidning — #5 Legal, villkor på den här
bunten. Klientkaskaden gör samma sak — se steg 3 i `collectDeletionRefs`
(`src/lib/firebase/accountDeletion.ts`), som listar hela `likes`- och
`comments`-undermängden utan uid-filter; svepet följer den.

Ordningen är inte tillfällig, och grupperna ligger SIST.

Detta raderas INTE, och det är beslut:

* **En samredigerad lista** som någon annan äger behåller bara sitt liv — uid:t
  stryks ur `editors`. Att radera den hade förstört tredje parts data på grund av
  någon annans radering.
* **En ägd grupp med kvarvarande medlemmar lämnas över** till den som varit
  medlem längst (Malins beslut 2026-09-06), genom exakt samma `runGroupHandover`
  som raderaknappen driver. Finns ingen annan medlem kvar
  raderas gruppen.

**Dokumentbudget.** Kontotaket ovan räknar PERSONER. Den här halvan behöver ett
tak till, för utflakningen av ett KORREKT val är obegränsad i dokument: ett konto
kan äga tusentals reaktioner. `FIELD_OWNED_MAX_DOCS_PER_UID` gäller per
uid och är allt-eller-inget — en radering som stannade mitt i hade lämnat en
godtycklig halva av någons publika innehåll kvar utan spår av vilken halva. En
vägran sker FÖRE varje skrivning: planeringssteget räknar, och först när
budgeten släppt igenom skrivs något. Den raderar alltså ingenting för det uid:t, loggar högljutt
och behåller bevakningsposten, så nästa körning försöker igen.

Ett FEL mitt i skrivningen är en annan sak, och den skillnaden bär: då är
tidigare kategorier redan raderade. Det som håller är att uid:t står kvar på
böckerna — den privata halvan (`users/{uid}`-trädet) är orörd, bevakningsposten
lever, och varje skrivning är idempotent — så omkörningen konvergerar.

**`followers`** täcks inte här; `reclaimOrphanFollows` sveper följarna varje vecka.

**Berör inte** det separat dokumenterade läget "delvis kaskaderad, Auth
fortfarande vid liv" (ADR 0022) — andra förutsättningar, annat svep.

### Admins uppslag av en anmäld profil → loggrad i Cloud Logging (BIN-1244, 2026-09-18)

Admin-vyn `/admin/reports` hämtar en anmäld användares visningsfält genom den
anropbara funktionen `getProfileForModeration` (`functions/src/moderationProfile/`),
också när profilen är privat. Varje uppslag som läser en profil loggas med
`logger.info`: vem som slog upp (admins uid), vems profil (mål-uid) och om en profil
hittades. Profilens innehåll loggas aldrig.

- **Rättslig grund:** berättigat intresse, art. 6.1.f — hantering av anmälningar och
  missbruk. Integritetspolicyn §3 säger att administratörer kan se fälten och att
  åtkomsten loggas.
- **Lagringstid:** loggraderna ligger i Cloud Loggings `_Default`-bucket, vars
  lagringstid mättes till 30 dagar 2026-09-18 med
  `gcloud logging buckets describe _Default --location=global --project=binge-nu --format="value(retentionDays)"`.
  Det värdet är bucketens inställning, inte ett beslut i koden; kör kommandot igen
  innan siffran citeras.
- **Vem kan läsa loggen:** den som har läsrätt till loggar i Google Cloud-projektet
  `binge-nu` (IAM), inte Firestore-reglerna.
- **Export och radering:** loggraderna ingår inte i en användares export (art. 20)
  och raderas inte av kontoraderingen — de är driftmetadata om en moderatorsåtgärd
  och försvinner med lagringstiden ovan.
- **Uppslagsbudgeten** (hur många uppslag en admin får göra per timme) lagras i
  `moderationBudget/{adminUid}`: fönstrets starttid och ett antal, inget annat. Ingen
  regel i `firestore.rules` matchar samlingen, så klienten kan varken läsa, ändra eller
  radera den. Kontoraderingen tar inte bort dokumentet; det gäller bara admin-konton.

### Räkning av hur funktioner används → summor per dag, sparas tills vidare (BIN-1438, 2026-10-05)

Den anropbara funktionen `recordEvent` (`functions/src/eventStats/`) lägger händelser
från ett fast ordförråd — till exempel ett klick vidare till en tjänst eller en delning
— till dagens summa i `eventStats/{YYYY-MM-DD}`. Dokumentet bär bara antal per händelse
och per uppräknat egenskapsvärde; funktionen läser, loggar och skriver aldrig uid,
IP-adress eller webbläsare. Härled ordförrådet:
`git grep -n "export const EVENT_VOCABULARY" -- functions/src/eventStats/logic.ts`

- **Personuppgifter:** inga i dokumenten. De sparas **tills vidare**, utan gallring.
- **Export och radering:** ingår inte i exporten och rörs inte av kontoraderingen —
  ingenting i dem är knutet till ett konto (se `docs/data-export-format.md`).
- **Tekniska anropsloggar:** som vid alla anrop till en Cloud Function kan Googles
  förfrågningsloggar för `recordEvent` innehålla IP-adressen. De ligger i Cloud
  Loggings `_Default`-bucket med dess lagringstid (se avsnittet om admins uppslag ovan
  för kommandot som läser den), med Google som personuppgiftsbiträde.
- **Läsning:** bara `/api/insights` på servern; `firestore.rules` nekar klienter både
  läsning och skrivning.

### Återställt konto → loggpost i `restoreLog`, 12 månader (BIN-1422, 2026-10-07)

Ett raderat konto kan flyttas tillbaka från en säkerhetskopia, bara när ägaren själv ber om
det (Malins beslut 2026-10-07; förloppet i `docs/RUNBOOK.md` §5b). En körning med `--apply` lämnar en
post i `restoreLog/{datum}-{uid}`: uid, grund, vem som bad (e-postadressen), en hänvisning
till begäran, skälet, vem som körde, källdatabasen, och de andra kontonas uid där en relation
lades tillbaka.

- **Rättslig grund:** berättigat intresse, art. 6.1.f — att kunna visa att återställningen
  skedde på ägarens begäran, och vilka andra konton den rörde.
- **Lagringstid:** 12 månader. Posten bär `expireAt`; Firestores TTL-policy på fältet raderar
  den.
- **Läsning:** ingen regel i `firestore.rules` matchar samlingen, så klienten kan varken läsa
  eller skriva den.
- **Export och radering:** posten ingår inte i exporten och rörs inte av kontoraderingen;
  den är ett underlag om själva återställningen.
- **Kopian:** den återställda databasen raderas samma dag, senast efter 7 dagar.
- **Anteckningen på profilen:** `restoredAt`, `restoreBasis`, `restoreRequestedBy` och
  `restoreSourceDb` på `users/{uid}` står kvar så länge kontot finns och följer med exporten
  och kontoraderingen. Ingen egen gallringstid (Malins beslut 2026-10-08).

### Tillsammans-sessioner och notifikationer — schemalagt svep

`retentionCleanup` raderar dagligen:

- **`sessions/{id}`** när sessionens egen `expiresAt` har passerat, eller när
  `createdAt` är äldre än `SESSION_LIFETIME_MS` (7 dagar), vilket som kommer först.
  `createdAt` är serverns tid — `firestore.rules` kräver det när sessionen skapas — så
  sjudagarslöftet räknas på en klocka värden inte kan flytta. `expiresAt` sätts på
  värdens enhet och får enligt reglerna ligga högst 8 dagar fram, för att en enhet vars
  klocka går före inte ska nekas. Äldre sessioner utan `expiresAt` raderas när
  `createdAt` är äldre än `SESSION_MAX_AGE_MS` (30 dagar).
- **`users/{uid}/notifications/{id}`** när `createdAt` är äldre än
  `NOTIFICATION_MAX_AGE_MS` (90 dagar).
- **`users/{uid}/tips/{id}`** (Tipsa en vän) när `createdAt` är äldre än
  `TIP_MAX_AGE_MS` (90 dagar). Ett nytt tips om samma titel från samma vän skriver
  över det gamla och startar om klockan. Mottagaren kan stänga av tips under
  Inställningar, Notiser (`notificationSettings.acceptTips`), och kan ta bort ett
  tips när som helst.
- **`users/{uid}/sessionInvites/{id}`** (Bjud in till Tillsammans) när `createdAt` är
  äldre än `SESSION_INVITE_MAX_AGE_MS` (7 dygn), samma livslängd som sessionen.

Ett dokument utan tidsstämpel raderas inte. Regeln står i `isExpiredSession`,
`isStaleNotification` och `isStaleTip` i `functions/src/retentionCleanup/logic.ts`, och
i `isStaleSessionInvite` i `functions/src/sessionInvitePush/logic.ts`.

## Re-visit triggers

Policy ska omvärderas om:
- Rapporter om imitation via frigjorda usernames ökar
- `reports/`-volymen växer så att kvarhållen `reporterUid` motiverar ett
  auto-utgångsfönster eller en anonymiserings-/tombstone-väg (Admin-SDK) — då
  revisas BIN-277-beslutet
- Threading blir djupare (kommentarer på kommentarer) och breakage
  blir användarfientligt

## Kopplingar

- **Integritetspolicy** (`src/app/integritet/page.tsx`) ska reflektera
  denna policy för användare.
- **Terms of Service** (`src/app/villkor/page.tsx`) — ingen direkt
  ändring men nämner att borttaget innehåll inte återställs.
- **Moderation-runbook** (`docs/moderation.md`).

## Ändringslogg

- **2026-11-03 (Bjud in till Tillsammans)** — inbjudningar till en Tillsammans-session
  sparas i mottagarens konto i högst 7 dygn och raderas när mottagaren svarar. De
  ingår i mottagarens export och radering, och avsändarens kontoradering raderar de
  inbjudningar hen skickat. Integritetssidans rad och versionsbump avgörs av Malin.

- **2026-11-03 (Bjud in till Tillsammans, notisspärren)** — efter en kontoradering kan
  en markör där det raderade kontot är avsändare ligga kvar högst
  `SESSION_INVITE_PUSH_WINDOW_MS` (`functions/src/sessionInvitePush/logic.ts`) innan
  den slutar spärra, och raderas sedan av `retentionCleanup`. Markören bär avsändarens
  och mottagarens uid och tiden för den senaste notisen, inget namn.

- **2026-10-11 (Tipsa en vän)** — tips från vänner sparas i mottagarens konto i 90
  dagar och raderas sedan av `retentionCleanup`. De ingår i mottagarens export och
  radering. Integritetssidan v1.15 säger det i §2 och §6.

- **2026-10-07 (BIN-1422)** — ett raderat konto kan återställas på ägarens begäran. Se
  avsnittet "Återställt konto" ovan; integritetssidan v1.11 säger det i §6.

- **2026-10-05 (BIN-1438)** — Malins val "Egen räknare": Plausible är borttaget, och
  Binge räknar själv ett fast urval händelser som summor per dag i `eventStats`. Se
  avsnittet "Räkning av hur funktioner används" ovan.

- **2026-09-27 (BIN-1317)** — `retentionCleanup` larmar nu admin-inkorgen (Malins val
  2026-09-27) när en körning loggar fel, när förra körningen aldrig blev klar — oavsett
  om den hann logga `retentionCleanup: scheduled sweeps done` eller ingen av raderna —
  och när en schemalagd körning uteblivit. En körning som dör eller uteblir syns först
  vid nästa körning. Slutar schemat köra helt larmar ingenting.
  Körningen sparar sina egna tidsstämplar och `lastErrorCount`, antalet fel den
  loggade (`retentionCleanupHealth/current`), inga personuppgifter. Härled fälten:
  `git grep -n "writeHealth(" -- functions/src`.

- **2026-09-27 (BIN-1307)** — Malins beslut: integritetssidan (v1.7) säger nu att en
  Tillsammans-session raderas "senast ett dygn efter att den blivit 7 dagar gammal", i
  stället för "högst 7 dagar". Sessionens livslängd är oförändrad. Löftet förutsätter att
  det dagliga svepet lyckas radera sessionen.
  En session utan `expiresAt` raderas först efter 30 dagar och skulle bryta löftet.

- **2026-09-26 (BIN-1298)** — Malins beslut (runda 3, A): gruppens titelrader
  (`groups/{gid}/watchlist/{id}`) tar bara emot de fält appen skriver. En medlem kan
  inte längre lagra godtyckliga fält där, och bara sätta eller ta bort sitt eget betyg.

- **2026-09-26 (BIN-1301)** — Malins beslut (runda 3, A): en Tillsammans-session
  raderas av det första dagliga svepet efter att den blivit 7 dagar gammal, räknat på
  serverns `createdAt`, även om dess `expiresAt` ligger längre fram. Reglerna nekar en ny session vars
  `expiresAt` ligger mer än 8 dagar fram eller redan har passerat.

- **2026-09-23 (BIN-1294)** — Malins beslut (runda 2, A): sopningen raderar nu ett
  konsolraderat kontos spår i grupper det bara var MEDLEM i, samma spår som
  raderaknappen raderar, och tar bort uid:t ur gruppens `memberUids`. Steget räknas
  in i dokumentbudgeten och körs efter gruppernas överlämning.

- **2026-09-23 (BIN-1296)** — Malins beslut (runda 2, A): när en ägare tar bort en
  medlem raderas samma spår som när medlemmen själv lämnar (se "Att lämna en
  grupp" ovan). Appen anropar `eraseMyGroupTraces` med den borttagnas uid efter
  borttagningen; bara gruppens ägare kan få något raderat den vägen.

- **2026-09-23 (BIN-1281, BIN-1250)** — Malins beslut (runda 2, A): en anmälan
  som någon annan gjort mot en användare, med den anmäldas interna användar-id
  (`targetOwnerUid`) och vad som anmäldes, behålls efter att den anmälda raderat
  sitt konto, på samma grund som BIN-277. Detsamma gäller adminens interna
  motivering (`decisionNote`). Integritetssidan v1.6 säger det.

- **2026-07-22 (BIN-560)** — Personliga bibliotekets Firestore-doc-id:n
  namespacas till `${mediaType}_${tmdbId}` (t.ex. `movie_603`/`tv_1399`).
  Radering och GDPR-export är oförändrade i täckning (de skannar hela
  subcollections via doc-referens, inte via rekonstruerad sökväg) — samma
  fem ägar-ägda collections städas/exporteras. Export-schemat bumpades till
  MAJOR 2.0 (id-fältets betydelse ändrades). Se ADR 0017.
