import { describe, it, expect } from 'vitest';
import { useDatabase, rng } from './helpers.js';
import { MIGRATIONS, readSql, schemaSql } from './server.mjs';

const db = useDatabase('base_template');
const balancesCheck = readSql('checks/balances.sql');
const checksum = async () => (await db.sql(balancesCheck))[0];
const facts = async () =>
  (await db.sql(`select (select count(*) from profiles) users, (select count(*) from households) hh, (select md5(string_agg(e::text, ',' order by id)) from (select id, household_id, paid_by, created_by, title, total_amount, category, is_personal, expense_date, split_mode, receipt_url, created_at from expenses) e) expenses,
    (select md5(string_agg(s::text, ',' order by expense_id, user_id)) from expense_splits s) splits, (select md5(string_agg(s::text, ',' order by id)) from settlements s) settlements`))[0];

// Të dhëna sintetike: 5 banesa, 6 vjet, të krijuara me funksionet e VJETRA (si në prodhim sot)
const seed = async () => {
  const r = rng(99);
  const homes = [];
  for (let i = 0; i < 5; i++) homes.push(await db.household(...['Artan', 'Blerta', 'Drini', 'Era', 'Fatos'].slice(0, 2 + (i % 4))));
  for (const h of homes) {
    for (let i = 0; i < 240; i++) {
      const u = h.users[Math.floor(r() * h.users.length)];
      const day = `${2021 + Math.floor(r() * 6)}-${String(1 + Math.floor(r() * 12)).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`;
      if (r() > 0.12) await db.as(u, 'select save_expense(null, $1, $2, $3, $4, $5, null, least($6::date, current_date))', [`Shpenzim ${i}`, (1 + Math.floor(r() * 30000)) / 100, 'Ushqim', r() > 0.8, h.users, day]);
      else await db.as(u, 'insert into settlements (household_id, from_user, to_user, amount, created_by) values ($1, $2, $3, $4, $2)', [h.id, u, h.users.find((x) => x !== u), (1 + Math.floor(r() * 5000)) / 100]);
    }
  }
  return homes;
};

describe('migrimet mbi të dhëna ekzistuese', () => {
  it('ruajnë çdo rresht dhe çdo bilanc; kthimi mbrapsht dhe riekzekutimi gjithashtu', async () => {
    const homes = await seed();
    const before = [await checksum(), await facts()];
    const mine = await Promise.all(homes.flatMap((h) => h.users).map((u) => db.balance(u)));
    expect(Number(before[0].sum_of_nets)).toBe(0);
    const same = async () => {
      expect([await checksum(), await facts()]).toEqual(before);
      expect(await Promise.all(homes.flatMap((h) => h.users).map((u) => db.balance(u)))).toEqual(mine);
    };

    for (const m of MIGRATIONS) await db.sql(readSql(`migrations/${m}`));
    await same();
    // Riekzekutimi i të njëjtave skedarë nuk ndryshon asgjë
    for (const m of MIGRATIONS) await db.sql(readSql(`migrations/${m}`));
    await same();
    // schema.sql e vjetër refuzohet, që të mos i kthejë funksionet e borxheve
    await expect(db.sql(schemaSql())).rejects.toThrow(/Mos e ekzekutoni më schema\.sql/);
    await same();

    // Kthimi i plotë mbrapsht -> skema e vjetër punon -> migrim i dytë
    const [a, b] = homes[0].users;
    for (const m of [...MIGRATIONS].reverse()) await db.sql(readSql(`migrations/rollback/${m.slice(0, 3)}_rollback.sql`));
    await db.sql(schemaSql());
    await same();
    const e = (await db.as(a, 'select * from save_expense(null, $1, 10, $2, false, $3)', ['Pas kthimit', 'Ushqim', [a, b]]))[0];
    await db.as(a, 'delete from expenses where id = $1', [e.id]);
    await same();
    for (const m of MIGRATIONS) await db.sql(readSql(`migrations/${m}`));
    await same();
  }, 120000);

  it('kthimi i 001 ndalet kur ka shpenzime në kosh (përndryshe do të hynin sërish në bilance)', async () => {
    const h = await db.household('Kosh');
    const { result } = await db.op(h.users[0], 'expense.create', h.id, { title: 'X', total_amount: '5', member_ids: h.users });
    await db.op(h.users[0], 'expense.archive', h.id, { id: result.id });
    for (const m of [...MIGRATIONS].reverse().slice(0, -1)) await db.sql(readSql(`migrations/rollback/${m.slice(0, 3)}_rollback.sql`));
    await expect(db.sql(readSql('migrations/rollback/001_rollback.sql'))).rejects.toThrow(/në kosh/);
  });
});

describe('mbrojtja nga një version i panjohur', () => {
  const other = useDatabase('base_template');
  it('nuk prek asgjë nëse databaza ka tabela nga një fazë tjetër', async () => {
    await other.sql('create table public.recurring_expenses (id int)');
    await expect(other.sql(readSql('migrations/001_dashboard.sql'))).rejects.toThrow(/recurring_expenses/);
    expect((await other.sql("select to_regclass('public.app_migrations') t"))[0].t).toBeNull();
    expect((await other.sql(readSql('checks/preflight.sql')))[0].unknown_objects).toBe('recurring_expenses');
  });
});
