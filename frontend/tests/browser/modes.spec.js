// Përputhshmëria gjatë kalimit: kodi i ri mbi databazën e vjetër, dhe kodi i vjetër mbi databazën e migruar.
import { test, expect, login, addExpense, row, menu, seed, nav, tool, info, titles } from './fixtures.js';

test('funksionet e fikura, databaza e pamigruar: gjithçka punon si më parë', async ({ page, oldDb: db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0], 'legacy');
  await expect(tool(page, 'Buxhetet')).toHaveCount(0);
  await addExpense(page, 'Buka', '10');
  await expect(row(page, 'Buka')).toBeVisible();
  await menu(page, 'Buka', 'Ndrysho');
  await page.locator('#amount').fill('14');
  await page.getByRole('button', { name: /^Ruaj ndryshimet/ }).click();
  await expect(row(page, 'Buka')).toContainText('14,00');
  await page.getByRole('button', { name: 'Shëno të marrë' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Konfirmo' }).click();
  await expect(page.getByText('Je i barazuar me të gjithë')).toBeVisible();
  await menu(page, 'Buka', 'Fshij');
  await expect(page.getByRole('dialog')).toContainText('nuk mund të kthehet prapa');
  await page.getByRole('dialog').getByRole('button', { name: 'Fshij' }).click();
  await expect(row(page, 'Buka')).toHaveCount(0);
});

test('funksionet e ndezura para migrimit: paralajmërim, shtimi punon, fshirja ndalet pa humbur asgjë', async ({ page, oldDb: db }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0], 'missing');
  await expect(page.getByRole('alert')).toContainText('Databaza ende nuk është përditësuar');
  await addExpense(page, 'Vezë', '4');
  await expect(row(page, 'Vezë')).toBeVisible();
  await menu(page, 'Vezë', 'Fshij');
  await page.getByRole('dialog').getByRole('button', { name: 'Fshij' }).click();
  await expect(page.getByText(/Ky veprim është ndalur/).first()).toBeVisible();
  expect((await db.sql('select title from expenses where household_id = $1', [h.id])).length).toBe(1);
});

test('versioni i vjetër i aplikacionit mbi databazën e migruar', async ({ page, db, errors }) => {
  test.skip(!info.original, 'historiku i git-it mungon');
  const h = await db.household('Arta', 'Beni');
  const old = await seed(db, h, 'Para', '20.00');
  await db.op(h.users[0], 'expense.archive', h.id, { id: (await seed(db, h, 'Në kosh', '50.00')).result.id, base_version: 1 });
  await login(page, db, h.users[0], 'original').catch(() => {}); // versioni i vjetër nuk ka data-testid
  await expect(page.getByText('Para').first()).toBeVisible();
  await expect(page.getByText('Në kosh')).toHaveCount(0);
  await expect(page.getByText('Të ka 10,00')).toBeVisible();
  await page.getByRole('button', { name: 'Shto shpenzim' }).first().click();
  await page.locator('#amount').fill('6');
  await page.locator('#title').fill('Nga i vjetri');
  await page.getByRole('button', { name: /^Ruaj shpenzimin/ }).click();
  await expect(page.getByText('Të ka 13,00')).toBeVisible();
  expect(await titles(db, h)).toEqual(['Nga i vjetri', 'Para']);
  expect(old.result.version).toBe(1);
  errors.length = 0; // paralajmërimet e versionit të vjetër nuk maten këtu
});
