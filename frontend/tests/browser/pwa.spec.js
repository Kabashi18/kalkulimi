import { test, expect, login, loaded, shellReady, nav, url, control, PORTS } from './fixtures.js';

test.describe.configure({ mode: 'serial' });

test('i instalueshëm, me kokat e sigurisë dhe pa HTML në vend të skedarëve të munguar', async ({ page, db, request }) => {
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0]);
  await shellReady(page);
  const cdp = await page.context().newCDPSession(page);
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  expect(installabilityErrors.filter((e) => e.errorId !== 'in-incognito')).toEqual([]);
  const { errors } = await cdp.send('Page.getAppManifest');
  expect(errors).toEqual([]);
  // iPhone: pa këto, ikona në ekranin kryesor hapet si skedë e zakonshme dhe push-i nuk lejohet
  await expect(page.locator('link[rel=manifest]')).toHaveAttribute('crossorigin', 'use-credentials');
  await expect(page.locator('meta[name=apple-mobile-web-app-capable]')).toHaveAttribute('content', 'yes');
  const home = await request.get(url('app'));
  expect(home.headers()).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' });
  // Një "nuk u gjet" i përkohshëm (përditësim, kthim mbrapsht) nuk guxon të mbahet mend nga shfletuesi
  const missing = await request.get(`${url('app')}/assets/mungon.js`);
  expect(missing.status()).toBe(404);
  expect(missing.headers()['cache-control']).toBe('public, max-age=0, must-revalidate');
  expect((await request.get(`${url('app')}/sw.js`)).headers()['cache-control']).toBe('no-cache');
});

test('version i ri: njofton, nuk prek formularin e hapur dhe përditëson me një prekje', async ({ page, db }) => {
  await control('deploy', { next: false });
  const h = await db.household('Arta', 'Beni');
  await login(page, db, h.users[0], 'update');
  await shellReady(page);
  const version = () => page.evaluate(() => caches.keys().then((k) => k.at(-1)));
  const before = await version();
  await nav(page, 'Shto shpenzim').click();
  await page.locator('#title').fill('Në mes të punës');
  await control('deploy', { next: true });
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  const banner = page.getByRole('status').filter({ hasText: 'Një version i ri është i disponueshëm.' });
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: 'Përditëso tani' }).click();
  await expect(banner).toContainText('Ruajeni ose mbylleni formularin');
  await expect(page.locator('#title')).toHaveValue('Në mes të punës');
  await page.getByLabel('Kthehu').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Braktisi' }).click();
  await Promise.all([page.waitForEvent('load'), banner.getByRole('button', { name: 'Përditëso tani' }).click()]);
  await loaded(page);
  await expect(banner).toHaveCount(0);
  expect(await version()).not.toBe(before);
  // Versioni i ri hapet edhe pa internet
  await page.context().setOffline(true);
  await page.reload();
  await loaded(page);
  await control('deploy', { next: false });
});

test('lidhja e rivendosjes së fjalëkalimit hap formularin e ri', async ({ page, db }) => {
  const h = await db.household('Arta');
  const email = (await db.sql('select email from auth.users where id = $1', [h.users[0]]))[0].email;
  const s = await (await fetch(`http://127.0.0.1:${PORTS.api}/auth/v1/token?grant_type=password`, { method: 'POST', body: JSON.stringify({ email, password: 'Prove-lokale-1' }) })).json();
  await page.goto(`${url('app')}/#access_token=${s.access_token}&refresh_token=${s.refresh_token}&expires_in=3600&token_type=bearer&type=recovery`);
  const fields = page.locator('input[type=password]');
  await expect(fields.first()).toBeVisible();
  for (const f of await fields.all()) await f.fill('Prove-e-re-22');
  await page.locator('button[type=submit]').click();
  await expect.poll(async () => (await db.sql('select password from auth.users where id = $1', [h.users[0]]))[0].password).toBe('Prove-e-re-22');
  expect(page.url()).not.toContain('access_token');
});
