import fs from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { test, expect, login, addExpense, row, nav, tool, menu, seed, titles, today, url } from './fixtures.js';

const dialog = (page) => page.getByRole('dialog');

test('buxheti: krijohet, shihet nga shoku, ndryshohet, sinjalizon tejkalimin dhe fshihet', async ({ browser, page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await seed(db, h, 'Market', '90.00');
  await login(page, db, h.users[0]);
  await tool(page, 'Buxhetet').click();
  await page.getByRole('button', { name: 'Shto', exact: true }).click();
  await dialog(page).getByLabel('Shuma mujore').fill('100');
  await dialog(page).getByRole('button', { name: 'Ruaj' }).click();
  const card = page.getByTestId('budget');
  await expect(card).toContainText('90%');
  await expect(card).toContainText('Mbeten 10,00');

  const ctx = await browser.newContext();
  const friend = await ctx.newPage();
  await login(friend, db, h.users[1]);
  await tool(friend, 'Buxhetet').click();
  await expect(friend.getByTestId('budget')).toContainText('100,00');
  await seed(db, h, 'Tjetër', '30.00');
  for (const p of [page, friend]) await expect(p.getByTestId('budget')).toContainText('Tejkaluar me 20,00');
  await friend.getByLabel(/^Ndrysho buxhetin/).click();
  await dialog(friend).getByLabel('Shuma mujore').fill('200');
  await dialog(friend).getByRole('button', { name: 'Ruaj' }).click();
  await expect(card).toContainText('nga 200,00');
  await ctx.close();

  await page.getByLabel(/^Fshij buxhetin/).click();
  await dialog(page).getByRole('button', { name: 'Fshij' }).click();
  await expect(page.getByText('Asnjë buxhet për këtë muaj')).toBeVisible();
  expect(await titles(db, h)).toEqual(['Market', 'Tjetër']);
});

test('shpenzim i rregullt: krijohet, konfirmohet me shumë, kapërcehet, ndalet, vazhdon dhe anulohet', async ({ page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  await tool(page, 'Të rregullta').click();
  await page.getByRole('button', { name: 'Shto', exact: true }).click();
  await dialog(page).getByLabel('Lloji').selectOption('electricity');
  await dialog(page).getByRole('button', { name: 'E ndryshme' }).click();
  await dialog(page).getByRole('button', { name: 'Ruaj' }).click();
  const plan = page.getByTestId('plan');
  await expect(plan).toContainText('Rryma');
  await expect(plan).toContainText('me konfirmim');
  await expect(plan.getByTestId('due')).toBeVisible();
  expect(await titles(db, h)).toEqual([]); // asgjë pa konfirmim
  await plan.getByLabel('Shuma').fill('42,60');
  await plan.getByRole('button', { name: 'Konfirmo' }).click();
  await expect(plan.getByTestId('due')).toHaveCount(0);
  await expect.poll(() => titles(db, h)).toEqual(['Rryma']);
  await plan.getByLabel('Kapërce datën tjetër').click();
  await plan.getByText(/Historiku \(2\)/).click();
  await expect(plan).toContainText('Kapërcyer');
  await expect(plan).toContainText('42,60');
  await plan.getByLabel('Ndal përkohësisht').click();
  await expect(plan).toContainText('Në pauzë');
  await plan.getByLabel('Vazhdo planin').click();
  await expect(plan).toContainText('Data tjetër');
  await plan.getByLabel('Ndrysho planin').click();
  await dialog(page).getByLabel('Emri').fill('Rryma e re');
  await dialog(page).getByRole('button', { name: 'Ruaj' }).click();
  await expect(plan).toContainText('Rryma e re');
  expect(await titles(db, h)).toEqual(['Rryma']); // e kaluara nuk ndryshon
  await plan.getByLabel('Anulo planin').click();
  await dialog(page).getByRole('button', { name: 'Anulo planin' }).click();
  await expect(plan).toContainText('Anuluar');
});

test('koshi: fshirja, rikthimi dhe fshirja përfundimtare me konfirmim; historiku tregon ndryshimin', async ({ page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  await addExpense(page, 'Llampa', '10');
  await menu(page, 'Llampa', 'Ndrysho');
  await page.locator('#amount').fill('12');
  await page.getByRole('button', { name: /^Ruaj ndryshimet/ }).click();
  await expect(row(page, 'Llampa')).toContainText('12,00');
  await menu(page, 'Llampa', 'Fshij');
  await expect(dialog(page)).toContainText('kosh');
  await dialog(page).getByRole('button', { name: 'Fshij' }).click();
  await expect(row(page, 'Llampa')).toHaveCount(0);
  await expect.poll(() => db.balance(h.users[0])).toEqual({});

  await tool(page, 'Historiku').click();
  await expect(page.getByTestId('history-entry').filter({ hasText: 'ndryshoi' })).toContainText(/10,00.*12,00/);
  await page.getByRole('button', { name: 'Koshi' }).click();
  const item = page.getByTestId('trash-item');
  await item.getByRole('button', { name: 'Rikthe' }).click();
  await dialog(page).getByRole('button', { name: 'Rikthe' }).click();
  await expect(page.getByText('Koshi është bosh')).toBeVisible();
  expect(await db.balance(h.users[0])).toEqual({ [h.users[1]]: '6.00' });
  await nav(page, 'Dashboard').click();
  await menu(page, 'Llampa', 'Fshij');
  await dialog(page).getByRole('button', { name: 'Fshij' }).click();
  await expect(row(page, 'Llampa')).toHaveCount(0);
  await tool(page, 'Historiku').click();
  await page.getByRole('button', { name: 'Koshi' }).click();
  await item.getByRole('button', { name: 'Fshij' }).click();
  await expect(dialog(page)).toContainText('nuk mund të rikthehet');
  await dialog(page).getByRole('button', { name: 'Fshij' }).click();
  await expect(page.getByText('Koshi është bosh')).toBeVisible();
  expect(await db.sql('select id from expenses where household_id = $1', [h.id])).toEqual([]);
});

test('raportet: filtrat dhe eksportet PDF, Excel dhe CSV kanë të njëjtin total', async ({ page, db }) => {
  const h = await db.household('Arta Çeliku', 'Blerë');
  await seed(db, h, 'Bukë & qumësht', '1234.50');
  await seed(db, h, 'Rryma', '40.00', { category: 'Rrymë' });
  await login(page, db, h.users[0]);
  await tool(page, 'Raportet').click();
  await expect(page.getByTestId('report-total')).toContainText('1.274,50');
  const save = async (name) => {
    const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name, exact: true }).click()]);
    return new Uint8Array(fs.readFileSync(await d.path()));
  };
  const csv = strFromU8(await save('CSV'));
  expect(csv).toContain('Bukë & qumësht');
  expect(csv).toContain('1274,50');
  const xlsx = unzipSync(await save('Excel'));
  expect(Object.values(xlsx).map((f) => strFromU8(f)).join('')).toContain('<v>1234.5</v>');
  expect(strFromU8((await save('PDF')).slice(0, 5))).toBe('%PDF-');

  await page.getByLabel('Kategoria').selectOption('Rrymë');
  await expect(page.getByTestId('report-total')).toContainText('40,00');
  const filtered = strFromU8(await save('CSV'));
  expect(filtered).toContain('kategoria Rrymë');
  expect(filtered).not.toContain('qumësht');
  await page.getByLabel('Kategoria').selectOption('');
  await page.getByRole('button', { name: 'Vetëm unë' }).click();
  await expect(page.getByTestId('report-total')).toContainText('637,25');
  for (const p of ['Ditë', 'Javë', 'Vit', 'Tjetër']) {
    await page.getByRole('button', { name: p, exact: true }).click();
    await expect(page.getByTestId('report-total')).toContainText('637,25');
  }
});

test('njoftimet: numri, leximi, lidhja dhe preferencat', async ({ page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[1]);
  await seed(db, h, 'Pica', '20.00');
  const bell = page.getByRole('button', { name: /^Njoftimet/ });
  await expect(bell).toHaveAccessibleName(/palexuara/);
  await bell.click();
  const item = page.getByTestId('notification').filter({ hasText: 'Pica' });
  await expect(item).toBeVisible();
  await page.getByRole('button', { name: 'Lexo të gjitha' }).click();
  await expect(bell).toHaveAccessibleName('Njoftimet');
  await item.click();
  await expect(page.getByLabel('Kërko shpenzime')).toBeVisible();
  await page.goBack();
  await page.getByLabel('Preferencat e njoftimeve').click();
  await page.getByLabel('Shpenzim i ri, në aplikacion').uncheck();
  await page.getByRole('switch', { name: /Orët e qeta/ }).click();
  await expect.poll(async () => (await db.as(h.users[1], 'select get_notification_preferences() as p'))[0].p).toMatchObject({ in_app_categories: { expense_created: false }, quiet_start: null });
  await seed(db, h, 'E heshtur', '2.00');
  expect(await db.sql(`select 1 from notifications where user_id = $1 and in_app and (body like '%heshtur%' or detail like '%heshtur%')`, [h.users[1]])).toEqual([]);
  await page.goBack();
  await expect(item).toBeVisible();
  await expect(page.getByTestId('notification').filter({ hasText: 'E heshtur' })).toHaveCount(0);
});

test('kërkimi në gjithë muajt dhe ndërrimi i kodit të ftesës', async ({ page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await seed(db, h, 'Pushimet e verës', '300.00', { expense_date: '2025-07-10' });
  await login(page, db, h.users[0]);
  await page.getByLabel('Të gjitha shpenzimet').first().click();
  await page.getByLabel('Kërko shpenzime').fill('verës');
  await expect(page.getByText('Asnjë shpenzim nuk përputhet')).toBeVisible();
  await page.getByRole('button', { name: /filtra/i }).click();
  await page.getByLabel('Kërko në të gjithë muajt').check();
  await expect(row(page, 'Pushimet e verës')).toBeVisible();
  await nav(page, 'Cilësimet').click();
  await page.getByRole('button', { name: 'Krijo një kod të ri' }).click();
  await dialog(page).getByRole('button').last().click();
  await expect.poll(async () => (await db.sql('select code from households where id = $1', [h.id]))[0].code).not.toBe(h.code);
});

test('butoni "prapa" mbyll modalin, ruan formularin dhe kthen te lista', async ({ page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await seed(db, h, 'Sapun', '3.00');
  await login(page, db, h.users[0]);
  await page.getByLabel('Të gjitha shpenzimet').first().click();
  await menu(page, 'Sapun', 'Fshij');
  await page.goBack();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByLabel('Kërko shpenzime')).toBeVisible();
  await nav(page, 'Shto shpenzim').click();
  await page.locator('#title').fill('E papërfunduar');
  await page.goBack();
  await expect(dialog(page)).toContainText('Të braktisen');
  await dialog(page).getByRole('button', { name: 'Vazhdo' }).click();
  await expect(page.locator('#title')).toHaveValue('E papërfunduar');
  await page.goBack();
  await dialog(page).getByRole('button', { name: 'Braktisi' }).click();
  await expect(page.locator('#title')).toHaveCount(0);
  await expect(page.getByLabel('Kërko shpenzime')).toBeVisible();
  await page.goBack();
  await expect(tool(page, 'Buxhetet')).toBeVisible();
  expect(new URL(page.url()).origin).toBe(url('app'));
  expect(today()).toMatch(/^\d{4}-/);
});
