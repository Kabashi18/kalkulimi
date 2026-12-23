// PostgreSQL i vërtetë, i izoluar: krijohet në një dosje të përkohshme dhe fshihet në fund.
// Nuk lidhet kurrë me Supabase-in e prodhimit.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';
import { fileURLToPath } from 'url';

pg.types.setTypeParser(1082, (v) => v); // date -> "YYYY-MM-DD"
pg.types.setTypeParser(20, Number);
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SUPABASE_DIR = path.resolve(HERE, '../../../supabase');
export const MIGRATIONS = fs.readdirSync(path.join(SUPABASE_DIR, 'migrations')).filter((f) => f.endsWith('.sql')).sort();
export const readSql = (file) => fs.readFileSync(path.join(SUPABASE_DIR, file), 'utf8');
// pg_net nuk ekziston lokalisht; e zëvendëson supabase-stub.sql
export const schemaSql = () => readSql('schema.sql').replace('create extension if not exists pg_net;', '');

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

export const startServer = async () => {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kalkulimi-pg-'));
  const server = new EmbeddedPostgres({
    databaseDir: dir, user: 'postgres', password: 'local-test-only', port, persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'], postgresFlags: ['-c', 'fsync=off', '-c', 'synchronous_commit=off'],
    onLog: () => {}, onError: () => {}
  });
  await server.initialise();
  await server.start();
  const connection = { host: '127.0.0.1', port, user: 'postgres', password: 'local-test-only' };
  const admin = new pg.Client({ ...connection, database: 'postgres' });
  await admin.connect();
  await admin.query('create database base_template');
  await admin.query('create database full_template');
  for (const [db, migrations] of [['base_template', []], ['full_template', MIGRATIONS]]) {
    const c = new pg.Client({ ...connection, database: db });
    await c.connect();
    try {
      const stub = fs.readFileSync(path.join(HERE, 'supabase-stub.sql'), 'utf8');
      await c.query(db === 'base_template' ? stub : stub.replace(/^create role.*$/m, ''));
      await c.query(schemaSql());
      for (const m of migrations) {
        try {
          await c.query(readSql(`migrations/${m}`));
        } catch (e) {
          throw new Error(`${m}: ${e.message} (pozicioni ${e.position}) ${e.where || ''}`);
        }
      }
    } finally {
      await c.end();
    }
  }
  await admin.end();
  const stop = async () => {
    await server.stop();
    // Windows i mban skedarët të bllokuar për pak çaste; një dosje e përkohshme e mbetur nuk është dështim i testeve
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (e) {
      console.warn(`Dosja e përkohshme nuk u fshi: ${dir} (${e.code})`);
    }
  };
  return { connection, stop };
};

let counter = 0;
/** Databazë e re për një skedar testesh. `template`: 'full_template' (me migrime) ose 'base_template' (vetëm schema.sql). */
export const createDatabase = async (connection, template = 'full_template') => {
  const name = `t_${process.pid}_${Date.now()}_${counter++}`;
  const admin = new pg.Client({ ...connection, database: 'postgres' });
  await admin.connect();
  await admin.query('select pg_advisory_lock(1)'); // një template kopjohet vetëm nga një lidhje njëkohësisht
  await admin.query(`create database ${name} template ${template}`);
  await admin.end();
  return openDatabase(connection, name);
};

/** Lidhje me një databazë testesh ekzistuese (testet e shfletuesit e ndajnë me serverin e simuluar). */
export const openDatabase = (connection, name) => {
  const pool = new pg.Pool({ ...connection, database: name, max: 20 });
  pool.on('error', () => {});

  const sql = (text, params) => pool.query(text, params).then((r) => (Array.isArray(r) ? r : r.rows));
  // Ekzekuton si përdorues i kyçur, me RLS (si PostgREST): çdo thirrje është një transaksion
  const as = async (userId, text, params, role = userId ? 'authenticated' : 'anon') => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(userId ? { sub: userId, role } : { role })]);
      await c.query(`set local role ${role}`);
      const r = await c.query(text, params);
      await c.query('commit');
      return r.rows;
    } catch (e) {
      await c.query('rollback');
      throw e;
    } finally {
      c.release();
    }
  };
  const op = async (userId, type, household, payload, key = crypto.randomUUID()) =>
    (await as(userId, 'select public.run_operation($1, $2, $3, $4) as r', [key, type, household, JSON.stringify(payload)]))[0].r;
  const user = async (name, code = '') =>
    (await sql('insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id', [`${name.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}.${process.pid}.${counter++}@test.local`, JSON.stringify({ name, household_code: code })]))[0].id;
  // Banesë me n anëtarë: { id, code, users: [...] }
  const household = async (...names) => {
    const first = await user(names[0]);
    const h = (await as(first, 'select * from public.create_household($1)', ['Banesa Test']))[0];
    const users = [first];
    for (const n of names.slice(1)) users.push(await user(n, h.code));
    return { id: h.id, code: h.code, users };
  };
  const balance = async (userId) =>
    Object.fromEntries((await as(userId, 'select other_user, net::text from public.my_balances()')).map((r) => [r.other_user, r.net]));
  return { pool, sql, as, op, user, household, balance, name, close: () => pool.end() };
};
