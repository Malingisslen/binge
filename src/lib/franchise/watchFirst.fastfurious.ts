// Fast & Furious: handwritten because release order is not story order (Tokyo Drift sits
// after Fast & Furious 6 in the story). The guides read 2026-12-04 (RT, SlashFilm, TheWrap)
// name titles in story order without calling any of them required, so only direct
// continuations are "Bör ses" and the rest are mentioned. Furious 7 continues on Fast & Furious 6;
// Tokyo Drift, which the story puts between them, is only mentioned. Hobbs & Shaw is left out: SlashFilm
// calls it mostly irrelevant and the guides disagree on where it goes.
import { k, movie, need, type Need, type Node } from './watchFirst.model';

const U = 'Fast & Furious';
const L = 'Fast & Furious';
const RT = 'Rotten Tomatoes';
const SLASH = 'SlashFilm';
const WRAP = 'TheWrap';

export const FAST_NODES: Node[] = [
  movie(9799, 'The Fast and the Furious', 2001, '2001-06-22', U, L),
  movie(584, '2 Fast 2 Furious', 2003, '2003-06-05', U, L),
  // Story order, not release order: the day after Fast & Furious 6, which all three guides place it behind.
  { ...movie(9615, 'The Fast and the Furious: Tokyo Drift', 2006, '2006-06-03', U, L), readOrder: '2013-05-22' },
  movie(13804, 'Fast & Furious', 2009, '2009-04-02', U, L),
  movie(51497, 'Fast Five', 2011, '2011-04-20', U, L),
  movie(82992, 'Fast & Furious 6', 2013, '2013-05-21', U, L),
  movie(168259, 'Furious 7', 2015, '2015-04-01', U, L),
  movie(337339, 'The Fate of the Furious', 2017, '2017-04-12', U, L),
  movie(385128, 'F9', 2021, '2021-05-19', U, L),
  movie(385687, 'Fast X', 2023, '2023-05-17', U, L),
];

const m = (to: number, guides: string[]): Need => need(k('movie', to), 'Nämns av guiderna som bakgrund.', { mentioned: guides });
const next = (to: number): Need => need(k('movie', to), 'Fortsätter direkt på förra filmen.', { continuation: true });

export const FAST_EDGES: Record<string, Need[]> = {
  [k('movie', 584)]: [m(9799, [RT, SLASH, WRAP])],
  [k('movie', 13804)]: [m(9799, [RT, SLASH, WRAP]), m(584, [RT, SLASH, WRAP])],
  [k('movie', 51497)]: [next(13804)],
  [k('movie', 82992)]: [next(51497)],
  [k('movie', 168259)]: [next(82992), m(9615, [RT, SLASH, WRAP])],
  [k('movie', 337339)]: [next(168259)],
  [k('movie', 385128)]: [next(337339)],
  [k('movie', 385687)]: [next(385128)],
};
