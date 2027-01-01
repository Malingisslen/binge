#!/usr/bin/env node
// Klicktest av appen mot lokala Firebase-emulatorer. Körs av färdigheten klicktest.
// Usage: node .claude/skills/klicktest/run.mjs [--paths add,seen,streaming] [--shots <dir>] [--keep]
//
// Säkerhetsmodellen i tre lager, så ett fel i ett lager aldrig når produktionsdatan:
//   1. Källkoden granskas först: config.ts och db.ts måste koppla emulatorerna.
//   2. Appen startas med ett påhittat Firebase-projekt (demo-…), så även utan emulator-
//      kopplingen finns ingen riktig databas att nå.
//   3. Webbläsaren blockerar alla anrop till Googles riktiga Firebase-adresser och
//      avbryter körningen om ett försöks görs.
import { spawn, execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import net from 'node:net';

const REPO = resolve(import.meta.dirname, '../../..');
const PROJECT = 'demo-binge-verify';
const PORT = 3199;
const BASE = `http://localhost:${PORT}`;
const USER = { name: 'Testa Verify', email: 'verify@example.test', password: 'Verify-Pass-2026!' };
const ALL_PATHS = ['add', 'seen', 'streaming'];
// Körs bara när ändringen rör sortering av titlar; ingår inte i standardurvalet.
// 'tjanster' körs bara när ändringen rör discover-frågorna mot TMDB.
// 'forsvinner' körs bara när ändringen rör försvinner-listan.
// 'avsnittidag' körs bara när ändringen rör avsnittsraderna.
const EXTRA_PATHS = ['saknadtitel', 'aterfyll', 'tjanster', 'forsvinner', 'avsnittidag'];
// Serie som finns förrenderad i dev (en serie utanför urvalet ger 500 med output: export).
const STREAMING_TITLE = { path: '/tv/1399/', name: 'Game of Thrones' };
// Allt Google-/Firebase-värdat utom typsnitt. Emulatorerna går mot 127.0.0.1 och berörs inte.
const FORBIDDEN_HOSTS = /(^|\.)((?!fonts\.)[a-z0-9-]*\.?googleapis\.com|firebaseio\.com|firebaseapp\.com|cloudfunctions\.net|run\.app)$/;

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const paths = opt('paths', ALL_PATHS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
const shotDir = resolve(opt('shots', join(tmpdir(), 'binge-verify')));
const t0 = Date.now();
const secs = () => Math.round((Date.now() - t0) / 1000);
const log = (m) => console.log(`[verify ${secs()}s] ${m}`);

class Abort extends Error {}
const abort = (m) => { throw new Abort(m); };

// --- Lager 1: källkodsgranskning --------------------------------------------------
function guardSource() {
  const need = [
    ['src/lib/firebase/config.ts', ['NEXT_PUBLIC_FIREBASE_USE_EMULATOR', 'connectAuthEmulator(auth, \'http://127.0.0.1:9099\'']],
    ['src/lib/firebase/db.ts', ['NEXT_PUBLIC_FIREBASE_USE_EMULATOR', 'connectFirestoreEmulator(db, \'127.0.0.1\', 8080)']],
  ];
  for (const [file, needles] of need) {
    const src = readFileSync(join(REPO, file), 'utf8');
    for (const n of needles) if (!src.includes(n)) abort(`${file} kopplar inte längre emulatorn (saknar: ${n}). Avbryter, appen kan peka på produktion.`);
  }
  log('källkoden kopplar Auth :9099 och Firestore :8080 när NEXT_PUBLIC_FIREBASE_USE_EMULATOR=true');
}

const portBusy = (port) => new Promise((ok) => {
  const s = net.connect(port, '127.0.0.1');
  s.on('connect', () => { s.destroy(); ok(true); });
  s.on('error', () => ok(false));
});

async function waitFor(url, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.status < 500 || url.includes('3199')) return; } catch { /* inte uppe än */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  abort(`${what} svarade inte inom ${Math.round(ms / 1000)} s`);
}

const children = [];
function start(cmd, argv, env, label) {
  const child = spawn(cmd, argv, { cwd: REPO, env: { ...process.env, ...env }, shell: process.platform === 'win32', detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.tail = () => out.slice(-600);
  child.label = label;
  child.on('error', (e) => { out += `\nkunde inte starta ${label}: ${e.message}`; child.failed = true; });
  children.push(child);
  return child;
}
function stopAll() {
  for (const c of children) {
    try {
      if (process.platform === 'win32') execSync(`taskkill /pid ${c.pid} /T /F`, { stdio: 'ignore' });
      else process.kill(-c.pid, 'SIGTERM');
    } catch { /* redan stoppad */ }
  }
}

async function loadPlaywright() {
  const roots = [() => createRequire(join(REPO, 'package.json')), () => createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))];
  for (const make of roots) {
    try { const mod = await import(pathToFileURL(make().resolve('playwright')).href); return mod.default ?? mod; } catch { /* prova nästa */ }
  }
  return abort('Playwright saknas. Kör: npm i -g playwright && npx playwright install chromium');
}

// --- Vägarna ---------------------------------------------------------------------
async function signUp(page) {
  await page.goto(`${BASE}/login/?skapa=1`, { timeout: 180000 });
  await page.getByLabel('Namn').waitFor({ timeout: 30000 });
  await page.getByLabel('Namn').fill(USER.name);
  await page.getByLabel('E-post').fill(USER.email);
  await page.getByLabel('Lösenord').fill(USER.password);
  await page.getByRole('checkbox').nth(0).check();
  await page.getByRole('checkbox').nth(1).check();
  await page.getByRole('button', { name: 'Skapa konto' }).click();
  await page.waitForURL(/onboarding/, { timeout: 30000 });
  await page.getByText('Hoppa över').first().click();
  await page.waitForURL((u) => u.pathname === '/', { timeout: 30000 });
}

async function addFromSearch(page, query, menuLabel) {
  await page.goto(`${BASE}/search/?q=${encodeURIComponent(query)}`, { timeout: 60000 });
  const add = page.getByRole('button', { name: 'Lägg till' });
  await add.first().waitFor({ timeout: 30000 });
  await add.first().click();
  await page.getByRole('button', { name: menuLabel, exact: true }).click();
  await page.waitForTimeout(1500); // skrivningen går asynkront mot emulatorn
}

// Ny webbläsarkontext = tom IndexedDB-cache, så raden måste komma från emulatorn och inte
// från en köad lokal skrivning som aldrig nådde servern.
async function freshRow(env, url, text) {
  const { ctx, page } = await env.newContext();
  try {
    await page.goto(`${BASE}/login/`, { timeout: 60000 });
    await page.getByLabel('E-post').fill(USER.email);
    await page.getByLabel('Lösenord').fill(USER.password);
    await page.getByRole('button', { name: /^Logga in$/ }).last().click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
    await page.goto(`${BASE}${url}`, { timeout: 60000 });
    const row = page.locator('tr', { hasText: text }).first();
    await row.waitFor({ timeout: 20000 });
    return { cells: await row.locator('td').allInnerTexts(), shot: await page.screenshot() };
  } finally {
    await ctx.close();
  }
}

const PATHS = {
  async add(page, env) {
    await addFromSearch(page, 'Ahsoka', 'Följ');
    const { shot } = await freshRow(env, '/my/all/', 'Ahsoka');
    env.lastShot = shot;
    return 'sökte Ahsoka, valde Följ, titeln fanns i Mitt Binge för en ny inloggad webbläsare (sparad i databasen, inte bara lokalt)';
  },
  async seen(page, env) {
    await addFromSearch(page, "Ahsoka: Sabine's Loth-Cat", 'Sedd');
    // /my/films/ är sedda filmer: Tillagd-kolumnen är dold där, så en datumcell är sedd-datumet.
    const { cells, shot } = await freshRow(env, '/my/films/', 'Loth-Cat');
    env.lastShot = shot;
    if (!cells.some((c, i) => i > 0 && /\d{1,2} \p{L}{3}/u.test(c.trim()))) abort(`titeln står i Filmer men saknar sedd-datum: ${cells.join(' | ')}`);
    return 'markerade filmen Sabine\'s Loth-Cat som sedd, den stod i Filmer med sedd-datum för en ny inloggad webbläsare';
  },
  // Ett watchlist-dokument utan title (äldre eller importerat) ska inte fälla sorteringen på titel.
  async saknadtitel(page, env) {
    await addFromSearch(page, 'Ahsoka', 'Följ');
    const fs = 'http://127.0.0.1:8080/v1/projects/' + PROJECT + '/databases/(default)/documents';
    const auth = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key';
    const uid = (await (await fetch(auth, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: USER.email, password: USER.password, returnSecureToken: true }) })).json()).localId;
    if (!uid) abort('hittade inte testanvändaren i Auth-emulatorn');
    const headers = { Authorization: 'Bearer owner', 'content-type': 'application/json' }; // emulatorns admin, kringgår reglerna
    const list = await (await fetch(`${fs}/users/${uid}/watchlist`, { headers })).json();
    const src = list.documents?.[0];
    if (!src) abort('Ahsoka låg inte i databasen att kopiera från');
    const fields = { ...src.fields };
    delete fields.title;
    const id = 'movie_999999';
    if (fields.tmdbId) fields.tmdbId = { integerValue: '999999' };
    const res = await fetch(`${fs}/users/${uid}/watchlist/${id}`, { method: 'PATCH', headers, body: JSON.stringify({ fields }) });
    if (!res.ok) abort(`kunde inte skriva dokumentet utan titel: ${res.status}`);
    await page.goto(`${BASE}/my/all/`, { timeout: 60000 });
    await page.getByText('Ahsoka').first().waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: /^Titel/ }).first().click();
    await page.waitForTimeout(1500);
    await page.getByText('Ahsoka').first().waitFor({ timeout: 5000 });
    env.lastShot = await page.screenshot();
    return 'lade till ett dokument utan titel, sorterade Mitt Binge på titel och sidan visade listan utan fel';
  },
  // Svepet har tömt titlarna: flera hundra rader ska fyllas i igen
  // när biblioteket öppnas, synas utan omladdning och utan att TMDB stryper.
  async aterfyll(page, env) {
    const key = process.env.NEXT_PUBLIC_TMDB_API_KEY ?? readFileSync(join(REPO, '.env.local'), 'utf8').match(/^NEXT_PUBLIC_TMDB_API_KEY=(\S+)/m)[1];
    const popular = async (type) => (await Promise.all(Array.from({ length: 10 }, (_, i) =>
      fetch(`https://api.themoviedb.org/3/${type}/popular?api_key=${key}&language=sv-SE&page=${i + 1}`).then((r) => r.json()))))
      .flatMap((p) => p.results);
    const unique = (rows) => [...new Map(rows.map((r) => [r.id, r])).values()];
    const seed = [...unique(await popular('tv')).map((r) => ['tv', r.id]), ...unique(await popular('movie')).map((r) => ['movie', r.id])];
    const fs = 'http://127.0.0.1:8080/v1/projects/' + PROJECT + '/databases/(default)/documents';
    const auth = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key';
    const uid = (await (await fetch(auth, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: USER.email, password: USER.password, returnSecureToken: true }) })).json()).localId;
    if (!uid) abort('hittade inte testanvändaren i Auth-emulatorn');
    const headers = { Authorization: 'Bearer owner', 'content-type': 'application/json' };
    // Svepet har gått medan appen var stängd, så inget får lyssna medan testraderna skrivs.
    await page.goto('about:blank');
    const int = (n) => ({ integerValue: String(n) });
    const str = (v) => ({ stringValue: v });
    const updated = '2026-06-01T00:00:00Z';
    for (const [i, [type, id]] of seed.entries()) {
      const fields = {
        tmdbId: int(id), mediaType: str(type), status: str(type === 'tv' ? 'mina' : 'vill_se'), rating: int(4),
        releaseYear: int(2020), addedAt: { timestampValue: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString() },
        updatedAt: { timestampValue: updated }, effectiveVisibility: str('private'), isPublic: { booleanValue: false },
      };
      const res = await fetch(`${fs}/users/${uid}/watchlist/${type}_${id}`, { method: 'PATCH', headers, body: JSON.stringify({ fields }) });
      if (!res.ok) abort(`kunde inte skriva testraden: ${res.status}`);
    }
    let limited = 0;
    page.on('response', (r) => { if (r.status() === 429) limited++; });
    const started = Date.now();
    await page.goto(`${BASE}/my/all/`, { timeout: 60000 });
    const docs = async () => {
      const out = [];
      for (let token = ''; ;) {
        const res = await (await fetch(`${fs}/users/${uid}/watchlist?pageSize=300&pageToken=${token}`, { headers })).json();
        out.push(...(res.documents ?? []));
        if (!res.nextPageToken) return out;
        token = res.nextPageToken;
      }
    };
    let all = await docs();
    while (all.filter((d) => !d.fields.title).length > 0) {
      if (Date.now() - started > 120000) abort(`${all.filter((d) => !d.fields.title).length} av ${all.length} rader saknar fortfarande titel efter 120 s (429: ${limited})`);
      await page.waitForTimeout(2000);
      all = await docs();
    }
    const filled = Math.round((Date.now() - started) / 1000);
    const seeded = new Set(seed.map(([type, id]) => `${type}_${id}`));
    const rows = all.filter((d) => seeded.has(d.name.split('/').pop()));
    if (rows.length !== seed.length) abort(`testrader försvann: ${rows.length} av ${seed.length}`);
    const moved = rows.filter((d) => d.fields.updatedAt?.timestampValue !== updated && d.fields.releaseYear?.integerValue === '2020').length;
    if (moved) abort(`${moved} rader fick nytt updatedAt av reparationen`);
    if (rows.some((d) => d.fields.rating?.integerValue !== '4')) abort('ett betyg ändrades');
    // Samma sida, ingen omladdning: raderna på skärmen ska ha namn och omslag.
    const visible = page.locator('tbody tr');
    const blankOnScreen = async () => visible.evaluateAll((trs) => trs.slice(0, 20).filter((tr) => !tr.querySelector('td:nth-child(3)')?.textContent.trim() || !tr.querySelector('img')).length);
    for (let i = 0; i < 20 && (await blankOnScreen()) > 0; i++) await page.waitForTimeout(500);
    if ((await visible.count()) < 10 || (await blankOnScreen()) > 0) abort('rader på skärmen saknar fortfarande namn eller omslag');
    const strip = page.locator('.topbar-week').first();
    const stripDone = await strip.getByText('…').first().waitFor({ state: 'detached', timeout: 90000 }).then(() => `${Math.round((Date.now() - started) / 1000)} s`, () => 'inte klar efter 90 s');
    env.lastShot = await page.screenshot();
    return `${seed.length} tomma rader fylldes på ${filled} s (429-svar: ${limited}), namn och omslag syntes utan omladdning; veckoremsan klar: ${stripDone}`;
  },
  // Tjänster vars TMDB-id skiljer sig från appens: Serier-fliken ska ha serier.
  async tjanster(page, env) {
    const seen = [];
    for (const id of [384, 431, 520, 489]) {
      await page.goto(`${BASE}/provider/${id}/`, { timeout: 180000 });
      await page.locator('main').getByRole('button', { name: 'Serier', exact: true }).or(page.locator('main').getByRole('tab', { name: 'Serier', exact: true })).first().click();
      await page.locator('main a[href^="/tv/"]').first().waitFor({ timeout: 60000 });
      seen.push(`${id}: ${await page.locator('main a[href^="/tv/"]').count()}`);
    }
    env.lastShot = await page.screenshot();
    return `serier på tjänstesidorna HBO Max, SkyShowtime, SVT Play och TV4 Play (${seen.join(', ')})`;
  },
  // En avkortad lista säger hur långt den går, och påstår inte att inget försvinner.
  async forsvinner(page, env) {
    const doc = 'http://127.0.0.1:8080/v1/projects/' + PROJECT + '/databases/(default)/documents/streamingLeaving/current';
    const res = await fetch(doc, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer owner', 'content-type': 'application/json' },
      body: JSON.stringify({ fields: { byProvider: { mapValue: { fields: {} } }, coveredUntil: { stringValue: '2099-01-15' }, today: { stringValue: '2099-01-01' } } }),
    });
    if (!res.ok) abort(`kunde inte skriva listan i emulatorn: ${res.status}`);
    await page.goto(`${BASE}/forsvinner/8/`, { timeout: 180000 });
    await page.getByText('Vi vet inte allt som försvinner').waitFor({ timeout: 60000 });
    await page.getByText(/går just nu bara till 15 jan/).waitFor({ timeout: 5000 });
    env.lastShot = await page.screenshot();
    return 'en avkortad lista utan titlar för Netflix säger att den bara går till 15 jan';
  },
  // Ett avsnitt som släpps i dag ska gå att bocka av på en telefon. TMDB-svaret skrivs om
  // så att avsnitt 1 har dagens datum.
  async avsnittidag(page, env) {
    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(/api\.themoviedb\.org\/3\/tv\/1399\/season\/1\?/, async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      body.episodes[0].air_date = today;
      await route.fulfill({ response: res, json: body });
    });
    await page.goto(`${BASE}${STREAMING_TITLE.path}`, { timeout: 180000 });
    await page.getByRole('button', { name: /Säsong 1 \(/ }).click({ timeout: 60000 });
    const row = page.locator('.ep.tonight').first();
    await row.waitFor({ timeout: 30000 });
    await row.getByText('nu', { exact: true }).waitFor({ timeout: 5000 });
    await row.locator('label.check').click({ timeout: 5000 });
    await row.getByRole('checkbox', { name: 'Markera som osedd' }).waitFor({ timeout: 10000 });
    await page.waitForTimeout(1500);
    await row.scrollIntoViewIfNeeded();
    env.lastShot = await page.screenshot();
    const auth = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key';
    const uid = (await (await fetch(auth, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: USER.email, password: USER.password, returnSecureToken: true }) })).json()).localId;
    const doc = await (await fetch(`http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents/users/${uid}/episodeProgress/tv_1399`, { headers: { Authorization: 'Bearer owner' } })).json();
    if (doc.fields?.seasons?.mapValue.fields['1']?.mapValue.fields['1']?.mapValue.fields.watched?.booleanValue !== true) abort('bocken syntes men sparades inte i databasen');
    return 'bockade av ett avsnitt med dagens datum i mobilbredd, det sparades i databasen';
  },
  async streaming(page) {
    await page.goto(`${BASE}${STREAMING_TITLE.path}`, { timeout: 180000 });
    const body = page.locator('body');
    await body.getByText(/streamas just nu på .+ i Sverige/).waitFor({ timeout: 30000 });
    const line = (await body.getByText(/streamas just nu på .+ i Sverige/).first().innerText()).trim();
    await body.getByText('FINNS PÅ').first().waitFor({ timeout: 5000 });
    return `${STREAMING_TITLE.name}: "${line}"`;
  },
};

// --- Huvudflöde ------------------------------------------------------------------
async function main() {
  for (const p of paths) if (!PATHS[p]) abort(`okänd väg "${p}" (finns: ${[...ALL_PATHS, ...EXTRA_PATHS].join(', ')})`);
  mkdirSync(shotDir, { recursive: true });
  guardSource();

  for (const port of [8080, 9099, PORT]) {
    // En just stoppad körning kan hålla porten några sekunder till.
    for (let i = 0; i < 15 && (await portBusy(port)); i++) await new Promise((r) => setTimeout(r, 1000));
    if (await portBusy(port)) abort(`port ${port} är upptagen. Stoppa det som kör där först, så vi vet att testet går mot en tom emulator.`);
  }

  const agents = join(REPO, 'AGENTS.md');
  const agentsBefore = existsSync(agents) ? readFileSync(agents, 'utf8') : null; // next dev skriver om den

  const fb = process.env.FIREBASE_BIN
    ? [process.env.FIREBASE_BIN, []]
    : existsSync(join(REPO, 'node_modules/.bin/firebase')) ? [join(REPO, 'node_modules/.bin/firebase'), []] : ['npx', ['-y', 'firebase-tools@14']];
  log('startar emulatorer (Auth + Firestore, tom data, projekt ' + PROJECT + ')');
  const emu = start(fb[0], [...fb[1], 'emulators:start', '--only', 'auth,firestore', '--project', PROJECT], {}, 'emulatorer');
  const guardEnv = {
    NEXT_PUBLIC_FIREBASE_USE_EMULATOR: 'true',
    NEXT_PUBLIC_FIREBASE_API_KEY: 'demo-key',
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'localhost',
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: PROJECT,
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: `${PROJECT}.appspot.com`,
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '1',
    NEXT_PUBLIC_FIREBASE_APP_ID: '1:1:web:1',
  };
  try {
    await waitFor('http://127.0.0.1:8080/', 90000, 'Firestore-emulatorn').catch((e) => abort(`${e.message}\n${emu.tail()}`));
    await waitFor('http://127.0.0.1:9099/', 30000, 'Auth-emulatorn');
    const envFile = existsSync(join(REPO, '.env.local')) ? readFileSync(join(REPO, '.env.local'), 'utf8') : '';
    if (!process.env.NEXT_PUBLIC_TMDB_API_KEY && !/^NEXT_PUBLIC_TMDB_API_KEY=\S+/m.test(envFile)) abort('NEXT_PUBLIC_TMDB_API_KEY saknas i miljön och i .env.local (sök och streamingdata hämtas från TMDB).');
    log('startar appen (next dev) mot emulatorerna');
    const dev = start('npx', ['next', 'dev', '-p', String(PORT)], guardEnv, 'appen');
    await waitFor(`${BASE}/login/`, 240000, 'appen').catch((e) => abort(`${e.message}\n${dev.tail()}`));

    const { chromium } = await loadPlaywright();
    const browser = await chromium.launch();
    const logs = [];
    const blocked = [];
    // Spärren sitter på kontexten, så den gäller varje flik och popup i den.
    const env = {
      lastShot: null,
      async newContext() {
        const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
        await ctx.route('**/*', (route) => {
          const host = new URL(route.request().url()).hostname;
          if (FORBIDDEN_HOSTS.test(host)) { blocked.push(host); return route.abort(); }
          return route.continue();
        });
        const page = await ctx.newPage();
        page.on('console', (m) => logs.push(m.text()));
        page.on('pageerror', (e) => logs.push(`PAGEERROR ${e.message}`));
        return { ctx, page };
      },
    };
    const { page } = await env.newContext();
    const done = [];
    const shots = [];
    try {
      const needsLogin = paths.some((p) => !['streaming', 'tjanster', 'forsvinner'].includes(p));
      if (needsLogin) {
        await signUp(page);
        if (blocked.length) abort(`appen försökte nå ${blocked[0]} (produktion). Avbryter.`);
        const seenAuth = logs.some((l) => l.includes('emulator mode — auth:9099'));
        const seenFs = logs.some((l) => l.includes('emulator mode — firestore:8080'));
        if (!seenAuth || !seenFs) abort(`webbläsaren bekräftar inte emulatorläget (auth: ${seenAuth}, firestore: ${seenFs}). Avbryter innan något klickas vidare.`);
        log('bekräftat i webbläsaren: Auth :9099 och Firestore :8080, inga anrop till Googles Firebase');
      }
      for (const p of paths) {
        env.lastShot = null;
        const what = await PATHS[p](page, env);
        const crash = logs.filter((l) => l.startsWith('PAGEERROR')).pop();
        if (p === 'saknadtitel' && crash) abort(`sidan kraschade: ${crash.slice(0, 200)}`);
        if (blocked.length) abort(`appen försökte nå ${blocked[0]} (produktion). Avbryter.`);
        const shot = join(shotDir, `verify-${p}.png`);
        if (env.lastShot) writeFileSync(shot, env.lastShot);
        else await page.screenshot({ path: shot });
        shots.push(shot);
        done.push(`${p}: ${what}`);
        log(`OK ${p}`);
      }
    } catch (err) {
      const shot = join(shotDir, 'verify-fel.png');
      await page.screenshot({ path: shot }).catch(() => {});
      const jsErrors = logs.filter((l) => l.startsWith('PAGEERROR')).slice(-2);
      throw new Abort(`${err.message.split('\n')[0]}${jsErrors.length ? ` | sidfel: ${jsErrors.join(' ; ').slice(0, 200)}` : ''} | skärmbild ${shot} | klart före felet: ${done.length}/${paths.length}`);
    } finally {
      await browser.close();
    }
    console.log(`VERIFY PASS · ${done.join(' · ')} · skärmbilder: ${shots.join(', ')} · ${secs()} s`);
  } finally {
    stopAll();
    if (agentsBefore !== null && readFileSync(agents, 'utf8') !== agentsBefore) writeFileSync(agents, agentsBefore);
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopAll(); process.exit(130); });

main().catch((e) => {
  stopAll();
  console.log(`VERIFY FAIL · ${e.message} · ${secs()} s`);
  process.exit(1);
});
