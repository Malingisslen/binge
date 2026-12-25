#!/usr/bin/env node
// Klicktest av appen mot lokala Firebase-emulatorer. Körs av färdigheten verify.
// Usage: node .claude/skills/verify/run.mjs [--paths add,seen,streaming] [--shots <dir>] [--keep]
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
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import net from 'node:net';

const REPO = resolve(import.meta.dirname, '../../..');
const PROJECT = 'demo-binge-verify';
const PORT = 3199;
const BASE = `http://localhost:${PORT}`;
const USER = { name: 'Testa Verify', email: 'verify@example.test', password: 'Verify-Pass-2026!' };
const ALL_PATHS = ['add', 'seen', 'streaming'];
// Serie som finns förrenderad i dev (en serie utanför urvalet ger 500 med output: export).
const STREAMING_TITLE = { path: '/tv/1399/', name: 'Game of Thrones' };
const FORBIDDEN_HOSTS = /(^|\.)(firestore\.googleapis\.com|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|firebaseio\.com|cloudfunctions\.net|run\.app)$/;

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
  const req = createRequire(join(REPO, 'package.json'));
  for (const resolver of [() => req.resolve('playwright'), () => createRequire(join(execSync('npm root -g').toString().trim(), 'x.js')).resolve('playwright')]) {
    try { return (await import(`file://${resolver().replace(/\\/g, '/')}`)).default ?? (await import(`file://${resolver().replace(/\\/g, '/')}`)); } catch { /* prova nästa */ }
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

async function libraryRow(page, text) {
  await page.goto(`${BASE}/my/all/`, { timeout: 60000 });
  await page.reload();
  const row = page.locator('tr', { hasText: text });
  await row.first().waitFor({ timeout: 20000 });
  return row.first();
}

const PATHS = {
  async add(page) {
    await addFromSearch(page, 'Ahsoka', 'Följ');
    await libraryRow(page, 'Ahsoka');
    return 'sökte Ahsoka, valde Följ, titeln fanns kvar i Mitt Binge efter omladdning';
  },
  async seen(page) {
    await addFromSearch(page, "Ahsoka: Sabine's Loth-Cat", 'Sedd');
    const row = await libraryRow(page, 'Loth-Cat');
    const cells = await row.locator('td').allInnerTexts();
    if (!cells.some((c) => /\d{1,2} \p{L}{3}/u.test(c.trim()) && c !== cells[0])) abort(`titeln saknar sedd-datum efter omladdning: ${cells.join(' | ')}`);
    return 'markerade filmen Sabine\'s Loth-Cat som sedd, markeringen med datum fanns kvar efter omladdning';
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
  for (const p of paths) if (!PATHS[p]) abort(`okänd väg "${p}" (finns: ${ALL_PATHS.join(', ')})`);
  mkdirSync(shotDir, { recursive: true });
  guardSource();

  for (const port of [8080, 9099, PORT]) if (await portBusy(port)) abort(`port ${port} är upptagen. Stoppa det som kör där först, så vi vet att testet går mot en tom emulator.`);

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
    if (!process.env.NEXT_PUBLIC_TMDB_API_KEY) abort('NEXT_PUBLIC_TMDB_API_KEY saknas i miljön (sök och streamingdata hämtas från TMDB).');
    log('startar appen (next dev) mot emulatorerna');
    const dev = start('npx', ['next', 'dev', '-p', String(PORT)], guardEnv, 'appen');
    await waitFor(`${BASE}/login/`, 240000, 'appen').catch((e) => abort(`${e.message}\n${dev.tail()}`));

    const { chromium } = await loadPlaywright();
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const logs = [];
    const blocked = [];
    page.on('console', (m) => logs.push(m.text()));
    page.on('pageerror', (e) => logs.push(`PAGEERROR ${e.message}`));
    await page.route('**/*', (route) => {
      const host = new URL(route.request().url()).hostname;
      if (FORBIDDEN_HOSTS.test(host)) { blocked.push(host); return route.abort(); }
      return route.continue();
    });
    const done = [];
    const shots = [];
    try {
      const needsLogin = paths.some((p) => p !== 'streaming');
      if (needsLogin) {
        await signUp(page);
        if (blocked.length) abort(`appen försökte nå ${blocked[0]} (produktion). Avbryter.`);
        const seenAuth = logs.some((l) => l.includes('emulator mode — auth:9099'));
        const seenFs = logs.some((l) => l.includes('emulator mode — firestore:8080'));
        if (!seenAuth || !seenFs) abort(`webbläsaren bekräftar inte emulatorläget (auth: ${seenAuth}, firestore: ${seenFs}). Avbryter innan något klickas vidare.`);
        log('bekräftat i webbläsaren: Auth :9099 och Firestore :8080, inga anrop till Googles Firebase');
      }
      for (const p of paths) {
        const what = await PATHS[p](page);
        if (blocked.length) abort(`appen försökte nå ${blocked[0]} (produktion). Avbryter.`);
        const shot = join(shotDir, `verify-${p}.png`);
        await page.screenshot({ path: shot });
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

main().catch((e) => {
  stopAll();
  console.log(`VERIFY FAIL · ${e.message} · ${secs()} s`);
  process.exit(1);
});
