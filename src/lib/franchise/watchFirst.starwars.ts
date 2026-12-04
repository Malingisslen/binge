// Star Wars: titles and what each needs. The levels are written by hand, not computed from
// the guide rule in watchFirst.model.ts: the guides read on 2026-12-04 mostly list episodes
// without a level, so the rule would drop Ahsoka's Clone Wars and Rebels episodes and Boba
// Fett for Mandalorian season 3 to "Bra att ha sett". Malin decided to keep these levels as
// they are (2026-12-04). The raw notes are in the project's see-forst/starwars-guider.txt.
import { k, movie, season, show, type Need, type Node } from './watchFirst.model';

export const STAR_WARS_NODES: Node[] = [
  show(4194, 'Star Wars: The Clone Wars', 2008, '2008-10-03', 'Star Wars', 'Ahsokas historia'),
  show(60554, 'Star Wars Rebels', 2014, '2014-10-13', 'Star Wars', 'Ahsokas historia'),
  movie(330459, 'Rogue One: A Star Wars Story', 2016, '2016-12-14', 'Star Wars', 'Andor'),
  season(83867, 1, 'Andor · säsong 1', 2022, '2022-09-21', 'Star Wars', 'Andor'),
  show(203085, 'Star Wars: Tales of the Jedi', 2022, '2022-10-26', 'Star Wars', 'Ahsokas historia'),
  season(82856, 1, 'The Mandalorian · säsong 1', 2019, '2019-11-12', 'Star Wars', 'The Mandalorian', 8),
  season(82856, 2, 'The Mandalorian · säsong 2', 2020, '2020-10-30', 'Star Wars', 'The Mandalorian', 8),
  season(115036, 1, 'The Book of Boba Fett', 2021, '2021-12-29', 'Star Wars', 'The Mandalorian', 7),
  season(82856, 3, 'The Mandalorian · säsong 3', 2023, '2023-03-01', 'Star Wars', 'The Mandalorian'),
  season(114461, 1, 'Ahsoka · säsong 1', 2023, '2023-08-22', 'Star Wars', 'Ahsokas historia'),
];

const MANDO_S1 = k('tv', 82856, 1);
const MANDO_S2 = k('tv', 82856, 2);
const BOBA = k('tv', 115036, 1);

export const STAR_WARS_EDGES: Record<string, Need[]> = {
  [k('tv', 83867, 1)]: [
    { to: k('movie', 330459), tier: 'nice', reason: 'Serien är en förhistoria, men går att se utan filmen.' },
  ],
  [BOBA]: [
    { to: MANDO_S1, tier: 'must', reason: 'Introducerar huvudpersonerna.' },
    { to: MANDO_S2, tier: 'must', reason: 'Serien fortsätter direkt efter säsong 2.', continuation: true },
  ],
  [MANDO_S2]: [
    { to: MANDO_S1, tier: 'must', reason: 'Säsong 2 bygger direkt på säsong 1.', continuation: true },
  ],
  [k('tv', 82856, 3)]: [
    { to: MANDO_S2, tier: 'must', reason: 'Säsong 3 fortsätter där säsong 2 slutar.', continuation: true },
    { to: BOBA, tier: 'must', reason: 'Förklarar vad som hänt mellan säsongerna.', note: 'Avsnitt 5–7 räcker.', narrow: true },
  ],
  [k('tv', 114461, 1)]: [
    { to: MANDO_S2, tier: 'must', reason: 'Ahsokas debut i live action.', note: 'Avsnitt 5, "The Jedi", räcker.', narrow: true },
    { to: k('tv', 60554), tier: 'must', reason: 'Introducerar flera av figurerna.', note: 'Säsong 4 är minimum, resten ger mer bakgrund.', narrow: true },
    {
      to: k('tv', 4194), tier: 'must', reason: 'Ahsokas bakgrund.',
      note: 'Nyckelavsnitten räcker: filmen, "Cloak of Darkness", de sista bågarna i säsong 3, de sista fyra avsnitten i säsong 5 och de sista åtta i säsong 7.',
      narrow: true,
    },
    { to: k('tv', 203085), tier: 'nice', reason: 'Korta avsnitt om Ahsokas bakgrund.' },
    { to: BOBA, tier: 'nice', reason: 'Ett kort möte i avsnitt 6.', note: 'Avsnitt 6 räcker.', narrow: true },
  ],
};
