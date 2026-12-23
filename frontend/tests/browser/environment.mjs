// Mjedisi i testeve të shfletuesit: databazë + Supabase i simuluar + ndërtimet e aplikacionit. Gjithçka te 127.0.0.1.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startServer, createDatabase } from '../db/server.mjs';
import { startBackend } from './backend.mjs';
import { startApp } from './app-server.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WORK = path.join(ROOT, 'node_modules', '.kalkulimi-tests');
// KALKULIMI_TEST_PORT zhvendos të gjitha portat, që dy mjedise të punojnë njëkohësisht (parazgjedhja: 4270)
const BASE = Number(process.env.KALKULIMI_TEST_PORT) || 4270;
export const PORTS = { api: BASE + 4, oldApi: BASE + 5, app: BASE + 10, legacy: BASE + 11, missing: BASE + 12, original: BASE + 13, update: BASE + 14, control: BASE + 20 };
const api = (port) => `http://127.0.0.1:${port}`;
// Versioni që ishte në prodhim para këtij rindërtimi: duhet të punojë edhe mbi databazën e migruar
const ORIGINAL = '31a1017';

const run = (args, env, cwd = ROOT) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), ...args], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (d) => (log += d));
    child.stderr.on('data', (d) => (log += d));
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(log))));
  });
const build = async (name, env, cwd) => {
  const out = path.join(WORK, name);
  await run(['build', '--outDir', out, '--emptyOutDir'], { VITE_SUPABASE_ANON_KEY: 'test-anon-key', VITE_VAPID_PUBLIC_KEY: '', VITE_FINANCE_V2: '', VITE_MONITORING: '', VITE_ENVIRONMENT: 'test', ...env }, cwd);
  // Mbrojtje: një ndërtim testesh nuk guxon të përmbajë adresën e projektit të vërtetë
  for (const f of fs.readdirSync(path.join(out, 'assets'))) {
    if (/https:\/\/[a-z0-9]{20}\.supabase\.co/.test(fs.readFileSync(path.join(out, 'assets', f), 'utf8'))) throw new Error(`Ndërtimi "${name}" përmban një adresë të vërtetë Supabase.`);
  }
  return out;
};
const extractOriginal = () => {
  const dir = path.join(WORK, 'original-src');
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const files = execFileSync('git', ['ls-tree', '-r', '--name-only', ORIGINAL, '.'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => f && !f.startsWith('tests/'));
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), execFileSync('git', ['show', `${ORIGINAL}:./${f}`], { cwd: ROOT, maxBuffer: 1e8 }));
    }
    return dir;
  } catch {
    return null; // p.sh. kopje e cekët në CI
  }
};

export const start = async () => {
  fs.mkdirSync(WORK, { recursive: true });
  const original = extractOriginal();
  const V2 = { VITE_FINANCE_V2: 'true', VITE_MONITORING: 'true', VITE_SUPABASE_URL: api(PORTS.api) };
  const [pg, appDir, nextDir, legacyDir, missingDir, originalDir] = await Promise.all([
    startServer(),
    build('app', V2),
    build('next', { ...V2, VITE_ENVIRONMENT: 'test-2' }),
    build('legacy', { VITE_SUPABASE_URL: api(PORTS.oldApi) }),
    build('missing', { ...V2, VITE_SUPABASE_URL: api(PORTS.oldApi) }),
    original && build('original', { VITE_SUPABASE_URL: api(PORTS.api) }, original)
  ]);
  const db = await createDatabase(pg.connection);
  const oldDb = await createDatabase(pg.connection, 'base_template');
  const backend = await startBackend(db, PORTS.api);
  const oldBackend = await startBackend(oldDb, PORTS.oldApi);
  const apps = {};
  for (const [name, dir] of Object.entries({ app: appDir, legacy: legacyDir, missing: missingDir, update: appDir, ...(originalDir && { original: originalDir }) })) apps[name] = await startApp(dir, PORTS[name]);

  const info = { connection: pg.connection, db: db.name, oldDb: oldDb.name, original: Boolean(originalDir) };
  // Komandat e testeve (humbja e përgjigjes, vonesa, numri i kërkesave, versioni i ri)
  const control = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
    if (req.url === '/set') Object.assign(backend.control, body);
    if (req.url === '/sockets') backend.dropSockets();
    if (req.url === '/deploy') apps.update.state.dir = body.next ? nextDir : appDir;
    let out = {};
    if (req.url === '/info') out = info;
    if (req.url === '/rebuild') await Promise.all([build('app', V2), build('next', { ...V2, VITE_ENVIRONMENT: 'test-2' }), build('legacy', { VITE_SUPABASE_URL: api(PORTS.oldApi) }), build('missing', { ...V2, VITE_SUPABASE_URL: api(PORTS.oldApi) })]).catch((e) => (out = { error: e.message }));
    const since = body.since || 0;
    res.end(JSON.stringify(req.url !== '/requests' ? out : backend.control.requests.filter((r) => r.at >= since && (!body.user || r.user === body.user))));
  });
  await new Promise((resolve) => control.listen(PORTS.control, '127.0.0.1', resolve));

  return {
    info,
    stop: async () => {
      control.closeAllConnections();
      control.close();
      Object.values(apps).forEach((a) => a.close());
      await backend.close();
      await oldBackend.close();
      await pg.stop();
    }
  };
};
