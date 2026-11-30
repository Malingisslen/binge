// Marvel: titles and what each needs, from published "what to watch before" guides read on
// 2026-11-30. An edge exists when a guide calls the earlier title needed (or the target is a
// direct sequel); titles a guide only mentions, or calls optional, are left out. Levels come
// from the rule in watchFirst.model.ts, so an edge lists the guides that call the title needed.
// Run `node scripts/verify-watch-first.mjs` after editing: ids, dates and episode counts are
// checked against TMDB there.
//
// What If...? has no list: the guides read name nothing a title needs.
// "Valfritt" recommendations come in OPTIONAL and mere mentions in MENTIONED: both are "Bra att
// ha sett". A guide that says a title can be skipped is left out.
import { k, movie, need, season, show, type Need, type Node } from './watchFirst.model';

export const MARVEL_NODES: Node[] = [
  movie(1726, 'Iron Man', 2008, '2008-04-30', 'Marvel', 'Iron Man'),
  movie(1724, 'The Incredible Hulk', 2008, '2008-06-12', 'Marvel', 'Hulk'),
  movie(10138, 'Iron Man 2', 2010, '2010-04-28', 'Marvel', 'Iron Man'),
  movie(10195, 'Thor', 2011, '2011-04-27', 'Marvel', 'Thor'),
  movie(1771, 'Captain America: The First Avenger', 2011, '2011-07-22', 'Marvel', 'Captain America'),
  movie(24428, 'The Avengers', 2012, '2012-04-25', 'Marvel', 'Avengers'),
  movie(68721, 'Iron Man 3', 2013, '2013-04-18', 'Marvel', 'Iron Man'),
  movie(76338, 'Thor: The Dark World', 2013, '2013-10-30', 'Marvel', 'Thor'),
  movie(100402, 'Captain America: The Winter Soldier', 2014, '2014-03-20', 'Marvel', 'Captain America'),
  movie(118340, 'Guardians of the Galaxy', 2014, '2014-07-30', 'Marvel', 'Guardians of the Galaxy'),
  movie(99861, 'Avengers: Age of Ultron', 2015, '2015-04-22', 'Marvel', 'Avengers'),
  movie(102899, 'Ant-Man', 2015, '2015-07-14', 'Marvel', 'Ant-Man'),
  movie(271110, 'Captain America: Civil War', 2016, '2016-04-27', 'Marvel', 'Captain America'),
  movie(284052, 'Doctor Strange', 2016, '2016-10-25', 'Marvel', 'Doctor Strange'),
  movie(283995, 'Guardians of the Galaxy Vol. 2', 2017, '2017-04-25', 'Marvel', 'Guardians of the Galaxy'),
  movie(315635, 'Spider-Man: Homecoming', 2017, '2017-07-05', 'Marvel', 'Spider-Man'),
  movie(284053, 'Thor: Ragnarok', 2017, '2017-10-24', 'Marvel', 'Thor'),
  movie(284054, 'Black Panther', 2018, '2018-02-13', 'Marvel', 'Black Panther'),
  movie(299536, 'Avengers: Infinity War', 2018, '2018-04-25', 'Marvel', 'Avengers'),
  movie(363088, 'Ant-Man and the Wasp', 2018, '2018-07-04', 'Marvel', 'Ant-Man'),
  movie(299537, 'Captain Marvel', 2019, '2019-03-06', 'Marvel', 'Captain Marvel'),
  movie(299534, 'Avengers: Endgame', 2019, '2019-04-24', 'Marvel', 'Avengers'),
  movie(429617, 'Spider-Man: Far From Home', 2019, '2019-06-28', 'Marvel', 'Spider-Man'),
  season(85271, 1, 'WandaVision', 2021, '2021-01-14', 'Marvel', 'WandaVision', 9),
  season(88396, 1, 'The Falcon and the Winter Soldier', 2021, '2021-03-19', 'Marvel', 'Captain America', 6),
  season(84958, 1, 'Loki · säsong 1', 2021, '2021-06-09', 'Marvel', 'Loki', 6),
  movie(497698, 'Black Widow', 2021, '2021-07-07', 'Marvel', 'Black Widow'),
  movie(566525, 'Shang-Chi and the Legend of the Ten Rings', 2021, '2021-09-01', 'Marvel', 'Nya hjältar'),
  movie(524434, 'Eternals', 2021, '2021-11-03', 'Marvel', 'Nya hjältar'),
  season(88329, 1, 'Hawkeye', 2021, '2021-11-24', 'Marvel', 'Hawkeye', 6),
  movie(634649, 'Spider-Man: No Way Home', 2021, '2021-12-15', 'Marvel', 'Spider-Man'),
  season(92749, 1, 'Moon Knight', 2022, '2022-03-30', 'Marvel', 'Moon Knight', 6),
  movie(453395, 'Doctor Strange in the Multiverse of Madness', 2022, '2022-05-04', 'Marvel', 'Doctor Strange'),
  season(114472, 1, 'Secret Invasion', 2023, '2023-06-21', 'Marvel', 'Secret Invasion', 6),
  season(138501, 1, 'Agatha All Along', 2024, '2024-09-18', 'Marvel', 'Agatha All Along', 9),
  season(114471, 1, 'Ironheart', 2025, '2025-06-24', 'Marvel', 'Ironheart', 6),
  season(198178, 1, 'Wonder Man', 2026, '2026-01-26', 'Marvel', 'Wonder Man', 8),
  season(92783, 1, 'She-Hulk: Attorney at Law', 2022, '2022-08-18', 'Marvel', 'She-Hulk', 9),
  season(122226, 1, 'Echo', 2024, '2024-01-09', 'Marvel', 'Echo', 5),
  show(61889, 'Daredevil (Netflix)', 2015, '2015-04-10', 'Marvel', 'Daredevil'),
  show(62285, 'The Defenders', 2017, '2017-08-18', 'Marvel', 'Daredevil'),
  show(67178, 'The Punisher', 2017, '2017-11-17', 'Marvel', 'Daredevil'),
  season(202555, 1, 'Daredevil: Born Again', 2025, '2025-03-04', 'Marvel', 'Daredevil', 9),
  season(92782, 1, 'Ms. Marvel', 2022, '2022-06-08', 'Marvel', 'Ms. Marvel', 6),
  movie(616037, 'Thor: Love and Thunder', 2022, '2022-07-06', 'Marvel', 'Thor'),
  movie(505642, 'Black Panther: Wakanda Forever', 2022, '2022-11-09', 'Marvel', 'Black Panther'),
  movie(640146, 'Ant-Man and the Wasp: Quantumania', 2023, '2023-02-15', 'Marvel', 'Ant-Man'),
  movie(447365, 'Guardians of the Galaxy Vol. 3', 2023, '2023-05-03', 'Marvel', 'Guardians of the Galaxy'),
  season(84958, 2, 'Loki · säsong 2', 2023, '2023-10-05', 'Marvel', 'Loki', 6),
  movie(609681, 'The Marvels', 2023, '2023-11-08', 'Marvel', 'Captain Marvel'),
  movie(533535, 'Deadpool & Wolverine', 2024, '2024-07-24', 'Marvel', 'Deadpool'),
  movie(822119, 'Captain America: Brave New World', 2025, '2025-02-12', 'Marvel', 'Captain America'),
  movie(986056, 'Thunderbolts*', 2025, '2025-04-30', 'Marvel', 'Black Widow'),
  movie(617126, 'The Fantastic Four: First Steps', 2025, '2025-07-23', 'Marvel', 'Fantastic Four'),
];

const IRON_MAN = k('movie', 1726);
const HULK = k('movie', 1724);
const IRON_MAN_2 = k('movie', 10138);
const THOR = k('movie', 10195);
const AVENGERS = k('movie', 24428);
const IRON_MAN_3 = k('movie', 68721);
const DARK_WORLD = k('movie', 76338);
const WINTER_SOLDIER = k('movie', 100402);
const GUARDIANS = k('movie', 118340);
const ULTRON = k('movie', 99861);
const ANT_MAN = k('movie', 102899);
const CIVIL_WAR = k('movie', 271110);
const STRANGE = k('movie', 284052);
const GUARDIANS_2 = k('movie', 283995);
const HOMECOMING = k('movie', 315635);
const RAGNAROK = k('movie', 284053);
const BLACK_PANTHER = k('movie', 284054);
const INFINITY_WAR = k('movie', 299536);
const ANT_MAN_WASP = k('movie', 363088);
const CAPTAIN_MARVEL = k('movie', 299537);
const ENDGAME = k('movie', 299534);
const FAR_FROM_HOME = k('movie', 429617);
const WANDAVISION = k('tv', 85271, 1);
const FALCON_WINTER = k('tv', 88396, 1);
const LOKI_S1 = k('tv', 84958, 1);
const BLACK_WIDOW = k('movie', 497698);
const HAWKEYE = k('tv', 88329, 1);
const NO_WAY_HOME = k('movie', 634649);
const MS_MARVEL = k('tv', 92782, 1);
const QUANTUMANIA = k('movie', 640146);
const LOKI_S2 = k('tv', 84958, 2);
const BRAVE_NEW_WORLD = k('movie', 822119);
const FIRST_AVENGER = k('movie', 1771);
const SECRET_INVASION = k('tv', 114472, 1);
const SHE_HULK = k('tv', 92783, 1);
const ECHO = k('tv', 122226, 1);
const DAREDEVIL = k('tv', 61889);
const DEFENDERS = k('tv', 62285);
const PUNISHER = k('tv', 67178);
const SHANG_CHI = k('movie', 566525);
const MARVELS = k('movie', 609681);

// Guides, by the name an edge cites them under.
const TOMS = "Tom's Guide";
const WRAP = 'TheWrap';
const GAMES = 'GamesRadar';
const CINEMABLEND = 'CinemaBlend';

/** What each title directly needs. The keys of this map are the titles that get a list. */
export const MARVEL_EDGES: Record<string, Need[]> = {
  [IRON_MAN_2]: [
    need(IRON_MAN, 'Filmen fortsätter direkt på första filmen om Tony Stark.', { continuation: true, guides: ['ComicBookWire'] }),
    need(HULK, 'Förklarar en referens mot slutet av filmen.', { guides: ['ComicBookWire'] }),
  ],
  [DARK_WORLD]: [
    need(THOR, 'Fortsätter direkt på första filmen om Thor.', { continuation: true, guides: ['SheKnows'] }),
  ],
  [ULTRON]: [
    need(AVENGERS, 'Gruppen introduceras i den första filmen.', { guides: ['Dallas Morning News'] }),
    need(WINTER_SOLDIER, 'Bakgrund till Captain America och Black Widow.', { guides: ['Dallas Morning News'] }),
  ],
  [CIVIL_WAR]: [
    need(WINTER_SOLDIER, 'Filmen är direkt kopplad till Civil War.', { continuation: true, guides: [WRAP, 'TIME'] }),
    need(ULTRON, 'Bakgrund till konflikten i gruppen.', { guides: [WRAP, 'TIME'] }),
    need(AVENGERS, 'Visar hur gruppen bildades.', { guides: [WRAP] }),
    need(IRON_MAN_3, 'Bakgrund till Tony Starks väg.', { guides: [WRAP] }),
  ],
  [k('movie', 283995)]: [
    need(GUARDIANS, 'Fortsätter direkt på första filmen.', { continuation: true, guides: ['D23'] }),
  ],
  [HOMECOMING]: [
    need(CIVIL_WAR, 'Utspelar sig strax efter Civil War.', { guides: [CINEMABLEND] }),
  ],
  [BLACK_PANTHER]: [
    need(CIVIL_WAR, 'Introducerar hjälten och gruppens läge.', { continuation: true, guides: ['Bustle'] }),
    need(RAGNAROK, 'Nämns för den som vill se allt.', { guides: ['Bustle'] }),
  ],
  [INFINITY_WAR]: [
    need(AVENGERS, 'Här möts hjältarna och gruppens ursprung berättas.', { guides: [GAMES, 'ET Online'] }),
    need(GUARDIANS, 'Förklarar vad Infinitystenarna är.', { guides: [GAMES, 'ET Online'] }),
    need(CIVIL_WAR, 'Förklarar varför gruppen är splittrad.', { guides: [GAMES, 'ET Online'] }),
    need(ULTRON, 'Bakgrund till hotet som växer.', { guides: [GAMES] }),
    need(STRANGE, 'Introducerar magin.', { guides: [GAMES] }),
    need(IRON_MAN, 'Där universumet börjar.', { guides: ['ET Online'] }),
    need(BLACK_PANTHER, 'Introducerar Wakanda.', { guides: ['ET Online'] }),
  ],
  [ANT_MAN_WASP]: [
    need(ANT_MAN, 'Fortsätter direkt på första filmen om Ant-Man.', { continuation: true }),
    need(INFINITY_WAR, 'Tidslinjen hänger ihop med Infinity War.', { guides: ['The Geek Twins'] }),
  ],
  [CAPTAIN_MARVEL]: [
    need(IRON_MAN, 'Bakgrund till universumet, om du vill ha detaljerna färska.', { guides: ['Deseret News'] }),
    need(AVENGERS, 'Gruppen som filmen knyter an till.', { guides: ['Deseret News'] }),
    need(THOR, 'Innehåller element som återkommer.', { guides: ['Deseret News'] }),
    need(INFINITY_WAR, 'Nämns som viktig före filmen.', { guides: ['Deseret News'] }),
    need(GUARDIANS, 'Rymdsidan av universumet.', { guides: ['The Cinemaholic'] }),
  ],
  [ENDGAME]: [
    need(INFINITY_WAR, 'Filmen är direkt fortsättning.', { continuation: true, guides: ['Good Morning America', 'GamesRadar (Russo)'] }),
    need(AVENGERS, 'Gruppens ursprung.', { guides: ['Good Morning America', 'GamesRadar (Russo)'] }),
    need(CIVIL_WAR, 'Förklarar relationerna i gruppen.', { guides: ['Good Morning America', 'GamesRadar (Russo)'] }),
    need(ULTRON, 'Bakgrund till gruppen.', { guides: ['GamesRadar (Russo)'] }),
    need(WINTER_SOLDIER, 'Bakgrund till Captain Americas del av berättelsen.', { guides: ['GamesRadar (Russo)'] }),
    need(GUARDIANS_2, 'Nämns som en av de viktiga filmerna.', { guides: ['Good Morning America'] }),
  ],
  [FAR_FROM_HOME]: [
    need(ENDGAME, 'Utspelar sig direkt efter Endgame.', { continuation: true }),
    need(HOMECOMING, 'Fortsätter på första filmen om Spider-Man.', { continuation: true }),
  ],
  [WANDAVISION]: [
    need(THOR, 'Grundfilmen om Thor och världen runt honom.', { guides: ['CBR'], note: 'Första filmen räcker.' }),
    need(ENDGAME, 'Händelserna där ligger före serien.', { guides: ['CBR'] }),
  ],
  [LOKI_S1]: [
    need(ENDGAME, 'Avgörande bakgrund till seriens start.', { guides: ['Bustle'] }),
  ],
  [BLACK_WIDOW]: [
    need(CIVIL_WAR, 'Utspelar sig efter Civil War.', { continuation: true, guides: ['Looper'] }),
    need(IRON_MAN_2, 'Natashas första framträdande.', { guides: ['Looper'] }),
    need(AVENGERS, 'Gruppfilmen där Natashas roll växer.', { guides: ['Looper'] }),
    need(WINTER_SOLDIER, 'Stilmässigt närmast Black Widow.', { guides: ['Looper'] }),
    need(ULTRON, 'Innehåller bakgrund om Natashas förflutna.', { guides: ['Looper'] }),
    need(ENDGAME, 'Avslutar Infinity-sagan.', { guides: ['Looper'] }),
    need(HULK, 'Introducerar en figur som syns i filmen.', { guides: ['Looper'] }),
  ],
  [k('movie', 566525)]: [
    need(IRON_MAN_3, 'Filmen som ligger närmast Shang-Chi.', { guides: ['Collider', 'Screen Rant'] }),
    need(INFINITY_WAR, 'Visar läget efter fas 3.', { guides: ['Collider'] }),
    need(ENDGAME, 'Visar läget efter fas 3.', { guides: ['Collider'] }),
  ],
  [k('movie', 524434)]: [
    need(ENDGAME, 'Handlingen tar vid efter Endgame.', { continuation: true, guides: [TOMS] }),
    need(GUARDIANS, 'Förklarar rymdens större sammanhang.', { guides: [TOMS] }),
    need(GUARDIANS_2, 'Viktigt kapitel i rymdsidan.', { guides: [TOMS] }),
    need(INFINITY_WAR, 'Förklarar Thanos.', { guides: [TOMS] }),
  ],
  [HAWKEYE]: [
    need(BLACK_WIDOW, 'Bara eftertextsscenen är kopplad till serien.', { guides: ['Pocket-lint'], note: 'Bara eftertextsscenen.', narrow: true }),
  ],
  [NO_WAY_HOME]: [
    need(HOMECOMING, 'Första filmen i Spider-Man-trilogin.', { continuation: true, guides: [GAMES, 'Inside the Magic'] }),
    need(FAR_FROM_HOME, 'Del två, direkt före.', { continuation: true, guides: [GAMES, 'Inside the Magic'] }),
  ],
  [k('movie', 453395)]: [
    need(STRANGE, 'Introducerar Doctor Strange och magin.', { continuation: true, guides: [GAMES, TOMS] }),
    need(WANDAVISION, 'Filmen bygger på det som händer i serien.', { guides: [GAMES] }),
  ],
  [k('movie', 616037)]: [
    need(RAGNAROK, 'Den viktigaste filmen att se före.', { continuation: true, guides: [WRAP, TOMS] }),
    need(INFINITY_WAR, 'Visar hur Thors liv påverkas.', { guides: [WRAP, TOMS] }),
    need(ENDGAME, 'Handlingen tar vid efter Endgame.', { guides: [TOMS] }),
    need(THOR, 'Introducerar figurer som återkommer.', { guides: [TOMS] }),
    need(DARK_WORLD, 'Bakgrund till en av huvudpersonerna.', { guides: [TOMS] }),
    need(GUARDIANS, 'Sätter upp relationerna i Thors nya grupp.', { guides: [TOMS] }),
    need(GUARDIANS_2, 'Viktigt kapitel för gruppen.', { guides: [TOMS] }),
  ],
  [k('movie', 505642)]: [
    need(BLACK_PANTHER, 'Fortsätter direkt på första filmen.', { continuation: true, guides: [WRAP, TOMS] }),
  ],
  [QUANTUMANIA]: [
    need(ANT_MAN_WASP, 'Fortsätter direkt på föregående film.', { continuation: true, guides: ['Den of Geek'] }),
    need(LOKI_S1, 'Ger bakgrund till filmens motståndare.', { guides: [WRAP, 'Den of Geek'] }),
    need(ANT_MAN, 'Introducerar huvudpersonen.', { guides: ['Den of Geek'] }),
    need(ENDGAME, 'Händelserna där påverkar huvudpersonen.', { guides: ['Den of Geek'] }),
  ],
  [k('movie', 447365)]: [
    need(GUARDIANS_2, 'Fortsätter direkt på föregående film.', { continuation: true, guides: [GAMES] }),
    need(GUARDIANS, 'Första filmen om gruppen.', { guides: [GAMES] }),
  ],
  [LOKI_S2]: [
    need(LOKI_S1, 'Säsong 2 fortsätter direkt där säsong 1 slutar.', { continuation: true, guides: [TOMS, 'The Mary Sue'] }),
  ],
  [k('movie', 609681)]: [
    need(CAPTAIN_MARVEL, 'Fortsätter direkt på första filmen.', { continuation: true, guides: [GAMES, TOMS, 'TechRadar'] }),
    need(MS_MARVEL, 'Serien leder in i filmen.', { guides: [GAMES, TOMS] }),
    need(WANDAVISION, 'Lägger grunden för en av figurerna.', { guides: [TOMS, 'TechRadar'] }),
  ],
  [k('movie', 533535)]: [
    need(LOKI_S1, 'Förklarar tidsbegreppen i filmen.', { guides: [WRAP, GAMES] }),
    need(LOKI_S2, 'Förklarar tidsbegreppen i filmen.', { guides: [WRAP, GAMES] }),
    need(INFINITY_WAR, 'Nämns som ett måste, tillsammans med Endgame.', { guides: [GAMES] }),
    need(ENDGAME, 'Nämns som ett måste, tillsammans med Infinity War.', { guides: [GAMES] }),
  ],
  [BRAVE_NEW_WORLD]: [
    need(FALCON_WINTER, 'Direkt uppföljare till serien.', { continuation: true, guides: [WRAP] }),
    need(HULK, 'Den viktigaste filmen att se före, enligt TheWrap.', { guides: [WRAP] }),
  ],
  [k('movie', 986056)]: [
    need(BLACK_WIDOW, 'Närmaste uppföljaren, enligt båda guiderna.', { guides: [GAMES, WRAP] }),
    need(HAWKEYE, 'Två avsnitt hänger ihop med filmen.', { guides: [GAMES], note: 'Avsnitt 4 och 5 räcker.', narrow: true }),
    need(ANT_MAN_WASP, 'Nämns som ett måste av TheWrap.', { guides: [WRAP] }),
  ],
  [k('tv', 114472, 1)]: [
    need(CAPTAIN_MARVEL, 'Figuren från filmen är med i serien.', { guides: [TOMS, WRAP] }),
  ],
  [k('tv', 138501, 1)]: [
    need(WANDAVISION, 'Serien fortsätter på en figur därifrån.', { guides: [GAMES] }),
  ],
  [k('tv', 114471, 1)]: [
    need(STRANGE, 'Introducerar magin som serien använder.', { guides: [GAMES, 'JustWatch'] }),
    need(k('movie', 453395), 'Fortsättningen på magin i filmen före.', { guides: [GAMES] }),
    need(BLACK_PANTHER, 'Bakgrund till seriens värld.', { guides: ['JustWatch'] }),
    need(k('movie', 505642), 'Fortsättningen på Wakanda-filmen.', { guides: ['JustWatch'] }),
  ],
  [k('tv', 198178, 1)]: [
    need(IRON_MAN_3, 'Nödvändig bakgrund enligt TechRadar.', { guides: ['TechRadar'] }),
    need(k('movie', 566525), 'Nödvändig bakgrund enligt TechRadar.', { guides: ['TechRadar'] }),
  ],
};

const HDD = 'High Def Digest';
const GEEK = 'The Geek Twins';
const COMICBOOK = 'Comicbook.com';
const ITM = 'Inside the Magic';
const GMA = 'Good Morning America';
const BUSTLE = 'Bustle';
const MARY_SUE = 'The Mary Sue';
const TECHRADAR = 'TechRadar';

/** Titles a guide recommends as optional, added to a target's list unless it already has the edge. */
const OPTIONAL: Record<string, Need[]> = {
  [CIVIL_WAR]: [
    need(FIRST_AVENGER, 'Bakgrund till Captain America.', { optional: ['TIME'] }),
    need(IRON_MAN, 'Ger sammanhang till gruppen.', { optional: ['TIME'] }),
    need(IRON_MAN_2, 'Ger sammanhang till gruppen.', { optional: ['TIME'] }),
    need(ANT_MAN, 'Introducerar en av figurerna.', { optional: ['TIME'] }),
  ],
  [HOMECOMING]: [need(AVENGERS, 'Bakgrund till världen.', { optional: ['CinemaBlend'] }), need(IRON_MAN_3, 'Bakgrund till Tony Stark.', { optional: ['CinemaBlend'] })],
  [ULTRON]: [need(GUARDIANS, 'Gruppen nämns i filmen.', { optional: ['Dallas Morning News'] })],
  [BLACK_PANTHER]: [need(ULTRON, 'Bakgrund.', { optional: [HDD] }), need(GUARDIANS_2, 'Bakgrund.', { optional: [BUSTLE] })],
  [ANT_MAN_WASP]: [
    need(CIVIL_WAR, 'Förklarar läget för huvudpersonen.', { optional: [GEEK, COMICBOOK] }),
    need(ULTRON, 'Bakgrund.', { optional: [GEEK] }),
    need(FIRST_AVENGER, 'Bakgrund.', { optional: [COMICBOOK] }),
  ],
  [ENDGAME]: [need(STRANGE, 'Bonus inför filmen.', { optional: [GMA] }), need(BLACK_PANTHER, 'Bonus inför filmen.', { optional: [GMA] })],
  [BLACK_WIDOW]: [
    need(INFINITY_WAR, 'Bakgrund.', { optional: [TOMS, 'Looper'] }),
    need(CAPTAIN_MARVEL, 'Bakgrund.', { optional: ['Looper'] }),
    need(RAGNAROK, 'Bakgrund.', { optional: ['Looper'] }),
  ],
  [SHANG_CHI]: [
    need(IRON_MAN, 'Bakgrund.', { optional: ['Collider', 'Screen Rant'] }),
    need(STRANGE, 'Bakgrund.', { optional: ['Collider', 'Screen Rant'] }),
    need(HULK, 'Bakgrund.', { optional: ['Collider', 'Screen Rant'] }),
    need(FAR_FROM_HOME, 'Bakgrund.', { optional: ['Collider'] }),
  ],
  [NO_WAY_HOME]: [
    need(CIVIL_WAR, 'Bakgrund.', { optional: [GAMES, ITM] }),
    need(INFINITY_WAR, 'Bakgrund.', { optional: [GAMES, ITM] }),
    need(ENDGAME, 'Bakgrund.', { optional: [GAMES, ITM] }),
    need(STRANGE, 'Bakgrund.', { optional: [GAMES, ITM] }),
    need(LOKI_S1, 'Bakgrund.', { optional: [GAMES, ITM] }),
  ],
  [k('movie', 453395)]: [
    need(NO_WAY_HOME, 'Där Strange senast sågs.', { optional: [TOMS] }),
    need(LOKI_S1, 'Bakgrund.', { optional: [GAMES, TOMS] }),
    need(ENDGAME, 'Bakgrund.', { optional: [TOMS] }),
    need(INFINITY_WAR, 'Bakgrund.', { optional: [TOMS] }),
    need(ULTRON, 'Bakgrund.', { optional: [TOMS] }),
  ],
  [k('movie', 616037)]: [
    need(AVENGERS, 'Bakgrund.', { optional: [WRAP, TOMS] }),
    need(ULTRON, 'Bakgrund.', { optional: [WRAP, TOMS] }),
    need(WANDAVISION, 'Bakgrund.', { optional: [WRAP, TOMS] }),
    need(LOKI_S1, 'Bakgrund.', { optional: [WRAP, TOMS] }),
  ],
  [k('movie', 505642)]: [
    need(ULTRON, 'Bakgrund.', { optional: [WRAP] }),
    need(CIVIL_WAR, 'Bakgrund.', { optional: [WRAP, TOMS] }),
    need(INFINITY_WAR, 'Bakgrund.', { optional: [WRAP] }),
    need(ENDGAME, 'Bakgrund.', { optional: [WRAP] }),
    need(FALCON_WINTER, 'Bakgrund.', { optional: [WRAP, TOMS] }),
    need(BLACK_WIDOW, 'Bakgrund.', { optional: [WRAP, TOMS] }),
  ],
  [QUANTUMANIA]: [
    need(INFINITY_WAR, 'Bakgrund.', { optional: ['Den of Geek'] }), need(CIVIL_WAR, 'Bakgrund.', { optional: ['Den of Geek'] }),
    need(k('movie', 453395), 'Bonus inför filmen.', { optional: [WRAP] }),
  ],
  [MARVELS]: [
    need(SECRET_INVASION, 'Bakgrund.', { optional: [TECHRADAR] }),
    need(ENDGAME, 'Bakgrund.', { optional: [TOMS, TECHRADAR] }),
    need(SHANG_CHI, 'Bakgrund.', { optional: [TECHRADAR] }),
    need(FAR_FROM_HOME, 'Bakgrund.', { optional: [GAMES] }),
  ],
  [k('movie', 533535)]: [need(AVENGERS, 'Bakgrund.', { optional: [GAMES] })],
  [BRAVE_NEW_WORLD]: [need(WINTER_SOLDIER, 'Bakgrund.', { optional: [WRAP] }), need(CIVIL_WAR, 'Bakgrund.', { optional: [WRAP] })],
  [k('movie', 986056)]: [
    need(FALCON_WINTER, 'Bakgrund.', { optional: [WRAP] }),
    need(FIRST_AVENGER, 'Bakgrund.', { optional: [GAMES] }),
    need(WINTER_SOLDIER, 'Bakgrund.', { optional: [GAMES] }),
    need(CIVIL_WAR, 'Bakgrund.', { optional: [GAMES] }),
    need(ENDGAME, 'Bakgrund.', { optional: [GAMES] }),
  ],
  [WANDAVISION]: [need(CIVIL_WAR, 'Bakgrund.', { optional: ['CBR'] }), need(CAPTAIN_MARVEL, 'Bakgrund.', { optional: ['CBR'] })],
  [LOKI_S1]: [
    need(AVENGERS, 'Bakgrund.', { optional: [BUSTLE, 'Pocket-lint'] }),
    need(DARK_WORLD, 'Bakgrund.', { optional: [BUSTLE] }),
    need(RAGNAROK, 'Bakgrund.', { optional: [BUSTLE] }),
    need(ANT_MAN_WASP, 'Bakgrund.', { optional: [BUSTLE] }),
    need(WANDAVISION, 'Bakgrund.', { optional: [BUSTLE] }),
  ],
  [LOKI_S2]: [
    need(AVENGERS, 'Bakgrund.', { optional: [MARY_SUE] }),
    need(THOR, 'Bakgrund.', { optional: [MARY_SUE] }),
    need(DARK_WORLD, 'Bakgrund.', { optional: [MARY_SUE] }),
    need(RAGNAROK, 'Bakgrund.', { optional: [MARY_SUE] }),
    need(INFINITY_WAR, 'Bakgrund.', { optional: [MARY_SUE] }),
    need(ENDGAME, 'Bakgrund.', { optional: [MARY_SUE] }),
    need(QUANTUMANIA, 'Bara eftertextsscenen hör till säsongen.', { optional: [MARY_SUE], note: 'Bara eftertextsscenen.', narrow: true }),
  ],
  [SECRET_INVASION]: [need(INFINITY_WAR, 'Bakgrund.', { optional: [WRAP] })],
  [k('tv', 138501, 1)]: [need(k('movie', 453395), 'Bakgrund.', { optional: [WRAP] })],
  [SHE_HULK]: [need(AVENGERS, 'Bakgrund.', { optional: ['Android Authority'] }), need(ULTRON, 'Bakgrund.', { optional: ['Android Authority'] })],
  [ECHO]: [need(HAWKEYE, 'Seriens direkta föregångare.', { optional: ['Inverse', 'Gizmodo'] }), need(DAREDEVIL, 'Bakgrund.', { optional: ['Gizmodo'] })],
  [k('tv', 202555, 1)]: [
    need(DAREDEVIL, 'Den mest uppenbara förberedelsen.', { guides: [GAMES], optional: [WRAP] }),
    need(DEFENDERS, 'Bakgrund.', { optional: [GAMES] }),
    need(PUNISHER, 'Bakgrund.', { optional: [GAMES] }),
    need(HAWKEYE, 'Bakgrund.', { optional: [WRAP, GAMES] }),
    need(ECHO, 'Bakgrund.', { optional: [WRAP, GAMES] }),
    need(NO_WAY_HOME, 'Bakgrund.', { optional: [WRAP, GAMES] }),
    need(SHE_HULK, 'Bakgrund.', { optional: [WRAP, GAMES] }),
  ],
  [k('tv', 114471, 1)]: [
    need(IRON_MAN, 'Bakgrund.', { optional: [GAMES, 'JustWatch'] }),
    need(IRON_MAN_2, 'Bakgrund.', { optional: [GAMES, 'JustWatch'] }),
    need(IRON_MAN_3, 'Bakgrund.', { optional: [GAMES, 'JustWatch'] }),
  ],
  [k('tv', 198178, 1)]: [
    need(HOMECOMING, 'Bakgrund.', { optional: [TECHRADAR] }),
    need(NO_WAY_HOME, 'Bakgrund.', { optional: [TECHRADAR] }),
    need(MS_MARVEL, 'Bakgrund.', { optional: [TECHRADAR] }),
    need(SHE_HULK, 'Bakgrund.', { optional: [TECHRADAR] }),
  ],
};

for (const [target, extra] of Object.entries(OPTIONAL)) {
  const list = (MARVEL_EDGES[target] ??= []);
  for (const e of extra) if (!list.some((x) => x.to === e.to)) list.push(e);
}

/** Background that guides only name, without a level: "Bra att ha sett" (decided with Malin 2026-11-30). */
const m = (to: string, guides: string[], extra: { note?: string; narrow?: true } = {}): Need =>
  need(to, 'Nämns av guiderna som bakgrund.', { mentioned: guides, ...extra });
const FALCON_GUIDES = [TOMS, 'The Ringer'];
const HAWKEYE_GUIDES = ['Screen Rant', 'Pocket-lint'];
const SHE_HULK_GUIDES = ['Android Authority', 'The Week'];

const MENTIONED: Record<string, Need[]> = {
  [THOR]: [m(IRON_MAN, ['CinemaBlend']), m(IRON_MAN_2, ['CinemaBlend']), m(HULK, ['CinemaBlend'])],
  [AVENGERS]: [
    m(IRON_MAN, ['Philadelphia Magazine']), m(IRON_MAN_2, ['Philadelphia Magazine']), m(HULK, ['Philadelphia Magazine']),
    m(THOR, ['Philadelphia Magazine']), m(FIRST_AVENGER, ['Philadelphia Magazine']),
  ],
  [IRON_MAN_3]: [m(IRON_MAN_2, ['CinemaBlend']), m(IRON_MAN, ['CinemaBlend']), m(AVENGERS, ['CinemaBlend'])],
  [WINTER_SOLDIER]: [m(AVENGERS, ['HuffPost'])],
  [ULTRON]: [m(FIRST_AVENGER, [WRAP, 'Dallas Morning News']), m(IRON_MAN_3, [WRAP]), m(DARK_WORLD, [WRAP, 'Dallas Morning News'])],
  [RAGNAROK]: [
    m(THOR, ['Gizmodo', 'CinemaBlend', BUSTLE, 'GameSpot']), m(AVENGERS, ['Gizmodo', 'CinemaBlend', BUSTLE, 'GameSpot']),
    m(ULTRON, ['Gizmodo', 'CinemaBlend', BUSTLE, 'GameSpot']), m(DARK_WORLD, ['Gizmodo', 'CinemaBlend', BUSTLE, 'GameSpot']),
  ],
  [ANT_MAN_WASP]: [m(WINTER_SOLDIER, [COMICBOOK])],
  [FALCON_WINTER]: [
    m(FIRST_AVENGER, FALCON_GUIDES), m(WINTER_SOLDIER, FALCON_GUIDES), m(ULTRON, FALCON_GUIDES), m(ANT_MAN, FALCON_GUIDES),
    m(CIVIL_WAR, FALCON_GUIDES), m(BLACK_PANTHER, FALCON_GUIDES), m(INFINITY_WAR, FALCON_GUIDES), m(ENDGAME, FALCON_GUIDES),
  ],
  [LOKI_S1]: [
    m(THOR, [BUSTLE, 'Pocket-lint']),
    m(INFINITY_WAR, [BUSTLE, 'Pocket-lint'], { note: 'De första 15 minuterna räcker.', narrow: true }),
  ],
  [HAWKEYE]: [
    m(THOR, HAWKEYE_GUIDES), m(AVENGERS, HAWKEYE_GUIDES), m(ULTRON, HAWKEYE_GUIDES), m(WINTER_SOLDIER, HAWKEYE_GUIDES),
    m(CIVIL_WAR, HAWKEYE_GUIDES), m(ENDGAME, HAWKEYE_GUIDES),
  ],
  [MS_MARVEL]: [
    m(ENDGAME, ['Time', 'The Popverse']), m(WANDAVISION, ['Time']), m(CAPTAIN_MARVEL, ['Time', 'The Popverse']), m(SHANG_CHI, ['The Popverse']),
  ],
  [SHE_HULK]: [
    m(HULK, SHE_HULK_GUIDES), m(RAGNAROK, SHE_HULK_GUIDES), m(DAREDEVIL, SHE_HULK_GUIDES), m(INFINITY_WAR, SHE_HULK_GUIDES),
    m(ENDGAME, SHE_HULK_GUIDES), m(SHANG_CHI, SHE_HULK_GUIDES),
    m(STRANGE, ['The Week']), m(NO_WAY_HOME, ['The Week']), m(HAWKEYE, ['The Week']),
  ],
  [SECRET_INVASION]: [m(WINTER_SOLDIER, [TOMS]), m(ENDGAME, [TOMS]), m(FAR_FROM_HOME, [TOMS, WRAP])],
  [ECHO]: [m(ENDGAME, ['Time']), m(k('movie', 524434), ['Time']), m(NO_WAY_HOME, ['Inverse']), m(SHE_HULK, ['Inverse'])],
  [k('tv', 138501, 1)]: [m(ULTRON, [GAMES]), m(INFINITY_WAR, [GAMES]), m(ENDGAME, [GAMES])],
  [k('tv', 114471, 1)]: [m(SHE_HULK, ['JustWatch'], { note: 'Avsnitt 4 räcker.', narrow: true })],
  [k('tv', 198178, 1)]: [m(ECHO, ['The Ringer']), m(k('tv', 114471, 1), ['The Ringer'])],
  [BRAVE_NEW_WORLD]: [m(BLACK_WIDOW, [TOMS]), m(WINTER_SOLDIER, [TOMS]), m(CIVIL_WAR, [TOMS])],
  [k('movie', 986056)]: [m(BRAVE_NEW_WORLD, [GAMES]), m(HOMECOMING, [WRAP]), m(k('movie', 505642), [WRAP])],
  [MARVELS]: [m(GUARDIANS, [GAMES])],
  [k('movie', 447365)]: [m(INFINITY_WAR, [GAMES]), m(ENDGAME, [GAMES])],
};

for (const [target, extra] of Object.entries(MENTIONED)) {
  if (extra.length === 0) continue;
  const list = (MARVEL_EDGES[target] ??= []);
  for (const e of extra) if (!list.some((x) => x.to === e.to)) list.push(e);
}
