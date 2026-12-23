// Zëvendësues lokal i Supabase për testet e shfletuesit: Auth, PostgREST, Storage dhe Realtime mbi një PostgreSQL
// të vërtetë me skemën dhe migrimet tona. RLS zbatohet nga databaza, si në prodhim. Dëgjon vetëm te 127.0.0.1.
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';

const MAX_ROWS = 1000; // si cilësimi fillestar i Supabase
const SECRET = crypto.randomBytes(32);
export const TEST_PASSWORD = 'Prove-lokale-1';
const b64 = (v) => Buffer.from(v).toString('base64url');
const sign = (text) => crypto.createHmac('sha256', SECRET).update(text).digest('base64url');
const makeToken = (user, ttl) => {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + ttl }))}`;
  return `${body}.${sign(body)}`;
};
const readToken = (token) => {
  const [h, p, s] = (token || '').split('.');
  if (!s || sign(`${h}.${p}`) !== s) return null;
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  return claims.exp > Date.now() / 1000 ? claims : { expired: true };
};
const ident = (s) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw Object.assign(new Error(`emër i pavlefshëm: ${s}`), { code: 'PGRST100' });
  return `"${s}"`;
};

export const startBackend = async (db, port) => {
  const control = { drop: {}, latency: 0, tokenTtl: 3600, requests: [], refreshFails: false };
  const files = new Map();
  const functions = Object.fromEntries(
    (
      await db.sql(`select p.proname as name, p.proretset as is_set, t.typtype as kind, t.typname as returns,
        coalesce((select json_agg(json_build_object('name', a.name, 'type', format_type(a.type, null)) order by a.ord)
          from unnest(p.proargnames, coalesce(p.proallargtypes, p.proargtypes::oid[]), coalesce(p.proargmodes, array_fill('i'::"char", array[coalesce(cardinality(p.proargnames), 0)]))) with ordinality a(name, type, mode, ord)
          where a.mode in ('i', 'b')), '[]') as args
        from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace`)
    ).map((f) => [f.name, f])
  );

  const session = (user) => ({ access_token: makeToken(user, control.tokenTtl), token_type: 'bearer', expires_in: control.tokenTtl, expires_at: Math.floor(Date.now() / 1000) + control.tokenTtl, refresh_token: `${user.id}.${crypto.randomUUID()}`, user: publicUser(user) });
  const publicUser = (u) => ({ id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: u.raw_user_meta_data || {}, identities: [{ id: u.id }], created_at: u.created_at });
  const userBy = async (column, value) => (await db.sql(`select * from auth.users where ${column} = $1`, [value]))[0];

  const auth = async (path, url, body, claims) => {
    if (path === '/token' && url.searchParams.get('grant_type') === 'password') {
      const user = await userBy('email', body.email);
      if (!user || (user.password || TEST_PASSWORD) !== body.password) return [400, { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' }];
      return [200, session(user)];
    }
    if (path === '/token') {
      const user = control.refreshFails ? null : await userBy('id', body.refresh_token.split('.')[0]);
      return user ? [200, session(user)] : [400, { error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' }];
    }
    if (path === '/signup') {
      const [user] = await db.sql('insert into auth.users (email, password, raw_user_meta_data) values ($1, $2, $3) returning *', [body.email, body.password, JSON.stringify(body.data || {})]);
      return [200, session(user)];
    }
    if (path === '/recover') return [200, {}];
    if (path === '/logout') return [204, null];
    if (path === '/user') {
      if (!claims?.sub) return [401, { msg: 'invalid JWT' }];
      if (body?.password) await db.sql('update auth.users set password = $2 where id = $1', [claims.sub, body.password]);
      return [200, publicUser(await userBy('id', claims.sub))];
    }
    return [404, { msg: 'not found' }];
  };

  const rpc = async (name, body, userId) => {
    const f = functions[name];
    if (!f || Object.keys(body).some((k) => !f.args.some((a) => a.name === k))) return [404, { code: 'PGRST202', message: `Could not find the function public.${name} in the schema cache` }];
    const args = f.args.filter((a) => a.name in body);
    const call = `public.${ident(name)}(${args.map((a) => `${ident(a.name)} => x.${ident(a.name)}`).join(', ')})`;
    const from = args.length ? `json_to_record($1::json) as x(${args.map((a) => `${ident(a.name)} ${a.type}`).join(', ')}), lateral ${call} as r` : `${call} as r`;
    const rows = await db.as(userId, `select to_json(r) as r from ${from}`, args.length ? [JSON.stringify(body)] : []);
    if (f.returns === 'void') return [204, null];
    return [200, f.is_set ? rows.map((r) => r.r).slice(0, MAX_ROWS) : rows[0]?.r ?? null];
  };

  const OPS = { eq: '=', gte: '>=', lte: '<=', lt: '<', gt: '>', ilike: 'ilike', is: 'is' };
  const table = async (method, name, url, body, userId, headers) => {
    const params = [];
    const where = [];
    let columns = '*';
    let order = '';
    let limit = MAX_ROWS;
    let offset = 0;
    const embeds = [];
    for (const [k, v] of url.searchParams) {
      if (k === 'select') {
        columns = v
          .replace(/(\w+):(\w+)\(([^)]*)\)/g, (_, alias, target, cols) => (embeds.push({ alias, target, cols: cols.split(',') }), ''))
          .split(',')
          .filter(Boolean)
          .map((c) => (c === '*' ? 't.*' : `t.${ident(c)}`))
          .join(', ');
        for (const e of embeds) {
          const cols = e.cols.map((c) => `'${c}', e.${ident(c)}`).join(', ');
          columns +=
            e.target === 'expense_splits'
              ? `, (select coalesce(json_agg(json_build_object(${cols})), '[]') from public.expense_splits e where e.expense_id = t.id) as ${ident(e.alias)}`
              : `, (select json_build_object(${cols}) from public.${ident(e.target)} e where e.id = t.household_id) as ${ident(e.alias)}`;
        }
      } else if (k === 'order') order = ` order by ${v.split(',').map((o) => `t.${ident(o.split('.')[0])} ${o.includes('.desc') ? 'desc' : 'asc'}`).join(', ')}`;
      else if (k === 'limit') limit = Math.min(MAX_ROWS, Number(v));
      else if (k === 'offset') offset = Number(v);
      else if (k === 'on_conflict' || k === 'columns') continue;
      else {
        const [op, ...rest] = v.split('.');
        if (!OPS[op]) throw Object.assign(new Error(`filtër i panjohur: ${v}`), { code: 'PGRST100' });
        params.push(rest.join('.'));
        where.push(`t.${ident(k)} ${OPS[op]} $${params.length}`);
      }
    }
    const filter = where.length ? ` where ${where.join(' and ')}` : '';
    const wantsRows = (headers.prefer || '').includes('return=representation');
    if (method === 'GET') {
      const rows = (await db.as(userId, `select row_to_json(q) as r from (select ${columns} from public.${ident(name)} t${filter}${order} limit ${limit} offset ${offset}) q`, params)).map((r) => r.r);
      return [200, (headers.accept || '').includes('vnd.pgrst.object') ? rows[0] ?? null : rows];
    }
    if (method === 'DELETE') {
      const rows = await db.as(userId, `delete from public.${ident(name)} t${filter} returning ${columns}`, params);
      return [wantsRows ? 200 : 204, wantsRows ? rows : null];
    }
    if (method === 'POST') {
      const keys = Object.keys(body);
      const conflict = url.searchParams.get('on_conflict');
      const upsert = conflict ? ` on conflict (${ident(conflict)}) do update set ${keys.map((k) => `${ident(k)} = excluded.${ident(k)}`).join(', ')}` : '';
      const rows = await db.as(userId, `insert into public.${ident(name)} (${keys.map(ident).join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})${upsert}${wantsRows ? ' returning *' : ''}`, Object.values(body));
      return [201, wantsRows ? rows : null];
    }
    return [405, { message: 'method' }];
  };

  const storage = async (method, path, raw, headers, userId, url) => {
    if (path.startsWith('/object/sign/')) {
      const file = decodeURIComponent(path.slice('/object/sign/'.length));
      const [bucket, ...rest] = file.split('/');
      if (method === 'GET') return files.has(file) && url.searchParams.get('token') === sign(file) ? [200, files.get(file)] : [400, { message: 'invalid' }];
      const rows = await db.as(userId, 'select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, rest.join('/')]);
      return rows.length ? [200, { signedURL: `/object/sign/${file}?token=${sign(file)}` }] : [400, { statusCode: '404', error: 'not_found', message: 'Object not found' }];
    }
    const [bucket, ...rest] = decodeURIComponent(path.replace('/object/', '').replace('public/', '')).split('/');
    if (method === 'DELETE') {
      const { prefixes } = JSON.parse(raw.toString());
      await db.as(userId, 'delete from storage.objects where bucket_id = $1 and name = any($2)', [bucket, prefixes]);
      return [200, []];
    }
    const name = rest.join('/');
    if (method === 'GET') return files.has(`${bucket}/${name}`) ? [200, files.get(`${bucket}/${name}`)] : [404, {}];
    // supabase-js dërgon multipart; përmbajtja ruhet pa kokat e formularit
    const boundary = (headers['content-type'] || '').match(/boundary=(.+)$/)?.[1];
    let bytes = raw;
    if (boundary) {
      const at = raw.lastIndexOf('\r\n\r\n');
      bytes = raw.subarray(raw.indexOf('\r\n\r\n', raw.indexOf('name=""')) + 4 || at + 4, raw.lastIndexOf(`\r\n--${boundary}`));
    }
    await db.as(userId, `insert into storage.objects (bucket_id, name) values ($1, $2)${headers['x-upsert'] === 'true' ? ' on conflict (bucket_id, name) do nothing' : ''}`, [bucket, name]);
    files.set(`${bucket}/${name}`, bytes);
    return [200, { Key: `${bucket}/${name}`, Id: crypto.randomUUID() }];
  };

  const statusOf = (e) => (e.code === '42501' ? 403 : e.code === '23505' ? 409 : e.code ? 400 : 500);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, apikey, content-type, x-client-info, prefer, x-upsert, accept-profile, content-profile, cache-control, x-supabase-api-version, x-retry-count, range', 'access-control-allow-methods': '*', 'access-control-max-age': '600' };
    if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const claims = readToken((req.headers.authorization || '').replace('Bearer ', ''));
    const [, area, , ...rest] = url.pathname.split('/');
    const path = `/${rest.join('/')}`;
    const started = performance.now();
    let status;
    let out;
    let failed;
    try {
      if (control.latency) await new Promise((r) => setTimeout(r, control.latency));
      const json = () => (raw.length ? JSON.parse(raw.toString()) : {});
      if (area === 'auth') [status, out] = await auth(path, url, json(), claims);
      else if (claims?.expired) [status, out] = [401, { code: 'PGRST301', message: 'JWT expired' }];
      else if (area === 'storage') [status, out] = await storage(req.method, path, raw, req.headers, claims?.sub, url);
      else if (path.startsWith('/rpc/')) [status, out] = await rpc(path.slice(5), json(), claims?.sub);
      else [status, out] = await table(req.method, path.slice(1), url, json(), claims?.sub, req.headers);
    } catch (e) {
      failed = e;
      status = area === 'storage' && e.code === '23505' ? 400 : statusOf(e);
      out = area === 'storage' ? { statusCode: e.code === '23505' ? '409' : '403', error: e.code === '23505' ? 'Duplicate' : 'Unauthorized', message: e.code === '23505' ? 'The resource already exists' : e.message } : { code: e.code || 'XX000', message: e.message, details: e.detail || null, hint: null };
    }
    const what = area === 'rest' ? path.replace('/rpc/', '').replace('/', '') : area;
    const type = what === 'run_operation' && raw.length ? JSON.parse(raw.toString()).p_type : undefined;
    control.requests.push({ at: Date.now(), user: claims?.sub, method: req.method, what, type, status, ms: Math.round((performance.now() - started) * 10) / 10, bytes: out ? JSON.stringify(out).length : 0, error: failed?.message });
    if (control.requests.length > 20000) control.requests.splice(0, 10000);
    // Përgjigjja humbet PASI serveri e ka kryer veprimin (rasti më i rrezikshëm për dublikata)
    if (control.drop[what] > 0) {
      control.drop[what]--;
      return req.socket.destroy();
    }
    if (Buffer.isBuffer(out)) return res.writeHead(status, { ...cors, 'content-type': 'image/jpeg' }).end(out);
    res.writeHead(status, { ...cors, 'content-type': (req.headers.accept || '').includes('vnd.pgrst.object') ? 'application/vnd.pgrst.object+json' : 'application/json' });
    return res.end(out === null && status === 204 ? undefined : JSON.stringify(out));
  });

  // Realtime: protokolli Phoenix 2.0.0 ([join_ref, ref, topic, event, payload])
  const wss = new WebSocketServer({ server });
  const joined = new Set(); // { ws, topic, joinRef, bindings }
  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(data);
      const reply = (response = {}) => ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response }]));
      if (event === 'phx_join') {
        const bindings = (payload.config?.postgres_changes || []).map((b, i) => ({ ...b, id: i + 1 }));
        joined.add({ ws, topic, joinRef, bindings });
        reply({ postgres_changes: bindings });
        ws.send(JSON.stringify([null, null, topic, 'system', { status: 'ok', extension: 'postgres_changes', message: 'Subscribed to PostgreSQL', channel: topic }]));
      } else if (event === 'phx_leave') {
        for (const j of joined) if (j.ws === ws && j.topic === topic) joined.delete(j);
        reply();
      } else if (event === 'heartbeat') reply();
    });
    ws.on('close', () => joined.forEach((j) => j.ws === ws && joined.delete(j)));
  });
  await db.sql(`create or replace function public._test_notify() returns trigger language plpgsql security definer as $$
    declare r jsonb := to_jsonb(coalesce(new, old));
    begin perform pg_notify('rt', json_build_object('table', tg_table_name, 'type', tg_op, 'row', jsonb_build_object('household_id', r ->> 'household_id', 'scope_id', r ->> 'scope_id'))::text); return null; end $$`);
  for (const t of ['sync_state', 'expenses', 'settlements', 'profiles'])
    await db.sql(`do $$ begin if to_regclass('public.${t}') is not null then create trigger _test_rt after insert or update or delete on public.${t} for each row execute function public._test_notify(); end if; end $$`);
  const listener = await db.pool.connect();
  await listener.query('listen rt');
  listener.on('notification', ({ payload }) => {
    const change = JSON.parse(payload);
    for (const j of joined) {
      const ids = j.bindings.filter((b) => b.table === change.table && (b.event === '*' || b.event === change.type) && (!b.filter || b.filter === `${b.filter.split('=')[0]}=eq.${change.row[b.filter.split('=')[0]]}`)).map((b) => b.id);
      if (ids.length) j.ws.send(JSON.stringify([null, null, j.topic, 'postgres_changes', { ids, data: { schema: 'public', table: change.table, type: change.type, commit_timestamp: new Date().toISOString(), columns: [], record: {}, old_record: {}, errors: null } }]));
    }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

  return {
    control,
    files,
    dropSockets: () => wss.clients.forEach((c) => c.terminate()),
    close: async () => {
      wss.clients.forEach((c) => c.terminate());
      server.closeAllConnections();
      server.close();
      listener.release(true);
      await db.close();
    }
  };
};
