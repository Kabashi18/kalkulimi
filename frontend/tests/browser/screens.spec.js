// Çdo ekran në madhësi të ndryshme, në temën e çelët dhe të errët: pa dalje anash, pa gabime, shiriti gjithmonë i dukshëm.
import { test, expect, login, seed, nav, tool, today } from './fixtures.js';

const SIZES = { 'telefon i vogël': [320, 568], telefon: [390, 844], tablet: [768, 1024], kompjuter: [1366, 768] };
const SHOTS = 'node_modules/.kalkulimi-tests/screens';
const check = async (page, name) => {
  await page.waitForTimeout(250);
  const wide = await page.evaluate(() => {
    const c = document.querySelector('[data-testid=content]');
    return [document.documentElement.scrollWidth - document.documentElement.clientWidth, c.scrollWidth - c.clientWidth];
  });
  expect(wide, `${name}: dalje anash`).toEqual([0, 0]);
  await expect(nav(page, 'Shto shpenzim')).toBeInViewport();
};

for (const [size, [width, height]] of Object.entries(SIZES)) {
  for (const theme of ['light', 'dark']) {
    test(`${size}, tema ${theme}`, async ({ page, db }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript((t) => t === 'dark' && localStorage.setItem('kalkulimi-theme', 'dark'), theme);
      const h = await db.household('Arta Çelikuvërtetigjatë', 'Beni', 'Cufë');
      await seed(db, h, 'Një titull shumë i gjatë që nuk duhet ta prishë rreshtin e listës', '12345.67');
      await seed(db, h, 'Qiraja', '300.00', { category: 'Banesë' });
      await db.op(h.users[0], 'budget.save', h.id, { scope: 'household', category: 'Ushqim', month: today(), amount: '500.00', threshold_pct: 80, auto_renew: true });
      await db.op(h.users[0], 'recurring.save', h.id, { title: 'Interneti', kind: 'internet', category: 'Internet', amount: '25.00', member_ids: h.users, split_mode: 'equal', frequency: 'monthly', every_n: 1, start_date: today(), auto_register: false, remind_days: 3 });
      await db.op(h.users[0], 'expense.archive', h.id, { id: (await seed(db, h, 'Gabim', '5.00')).result.id, base_version: 1 });
      await login(page, db, h.users[0]);
      // Shkronjat ndryshojnë sipas pajisjes: telefoni i vogël provohet me një font të gjerë
      if (width === 320) await page.addStyleTag({ content: 'body { font-family: Verdana, sans-serif !important }' });
      const shot = (name) => page.screenshot({ path: `${SHOTS}/${width}-${theme}-${name}.png` });
      await check(page, 'home');
      await shot('home');
      for (const [label, name] of [['Buxhetet', 'budgets'], ['Të rregullta', 'recurring'], ['Raportet', 'reports'], ['Historiku', 'history']]) {
        await tool(page, label).click();
        await expect(page.getByTestId({ budgets: 'budget', recurring: 'plan', reports: 'report', history: 'history-entry' }[name]).first()).toBeVisible();
        await check(page, name);
        await shot(name);
        if (name === 'history') {
          await page.getByRole('button', { name: 'Koshi' }).click();
          await expect(page.getByTestId('trash-item')).toBeVisible();
          await check(page, 'trash');
        }
        await page.goBack();
        await expect(tool(page, 'Buxhetet')).toBeVisible();
      }
      await page.getByRole('button', { name: /^Njoftimet/ }).click();
      await page.getByLabel('Preferencat e njoftimeve').click();
      await expect(page.getByText('Zona kohore')).toBeVisible();
      await check(page, 'preferences');
      await shot('preferences');
      await nav(page, 'Cilësimet').click();
      await check(page, 'settings');
      await shot('settings');
      await page.getByRole('button', { name: /^Sinkronizimi/ }).click();
      await check(page, 'sync');
      await page.getByLabel('Të gjitha shpenzimet').first().click();
      await check(page, 'expenses');
      await shot('expenses');
      await nav(page, 'Shto shpenzim').click();
      await page.waitForTimeout(200);
      await shot('add');
    });
  }
}

// Fusha e fshehur e fotos nuk guxon ta zgjasë ekranin: fokusi mbi të e shtynte lart gjithë formularin
test('fotoja e faturës nuk e zhvendos formularin', async ({ page, db }) => {
  const h = await db.household('Arta', 'Beni');
  await page.setViewportSize({ width: 390, height: 664 });
  await login(page, db, h.users[0]);
  await nav(page, 'Shto shpenzim').click();
  const save = page.getByRole('button', { name: /^Ruaj shpenzimin/ });
  const before = (await save.boundingBox()).y;
  const file = page.locator('input[type=file]').last();
  await file.focus();
  await file.setInputFiles('public/icon-512.png');
  await expect(page.getByLabel('Hiq faturën')).toBeVisible();
  await page.locator('input[type=file]').last().focus();
  expect((await save.boundingBox()).y).toBeCloseTo(before, 0);
});
