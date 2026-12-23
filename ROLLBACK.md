# Kthimi mbrapsht

Zgjidhni hapin më të vogël që e zgjidh problemin. Hapat 1 dhe 2 nuk prekin asnjë të dhënë.

## 1. Fikni funksionet e reja (minuta)
Vercel → Environment Variables → `VITE_FINANCE_V2=false` → **Redeploy**. Buxhetet, planet, koshi dhe historiku fshihen nga ekrani,
por të dhënat e tyre mbeten. Shpenzimet në kosh mbeten jashtë bilanceve.

Kini parasysh: ndryshimet që një pajisje i ka ruajtur pa internet mbeten të enkriptuara aty dhe dërgohen vetëm kur funksionet ndizen sërish.
Prandaj, para fikjes, kërkojuni anëtarëve të hapin aplikacionin me internet.

Kujdes me planet dhe buxhetet: punët automatike vazhdojnë. Ndalini me hapin 3 nëse nuk i doni.

## 2. Ktheni versionin e mëparshëm të faqes
Vercel → Deployments → deploy-i i mëparshëm → **Promote to Production**. Versioni i vjetër punon mbi databazën e migruar (i testuar).
Aty fshirja është sërish përfundimtare; kopja e plotë mbetet te `audit_log`.

## 3. Ndalni punët automatike
```sql
select cron.unschedule(jobname) from cron.job where jobname like 'kalkulimi-%';
```

## 4. Ktheni migrimet (vetëm nëse databaza vetë ka problem)
Bëni kopje rezervë dhe `checks/balances.sql`, ndaloni punët (hapi 3), kaloni te hapi 2, pastaj ekzekutoni nga `supabase/migrations/rollback/`,
**nga 007 drejt 001**. Mund të ndaleni te cilido.

- Tabelat me të dhëna (buxhete, plane, historik, njoftime) nuk fshihen.
- `001_rollback` **ndalet nëse ka shpenzime në kosh**, sepse pa të do të riktheheshin fshehurazi në borxhe. Rikthejini ose fshijini së pari.
- Pas `001_rollback` ekzekutoni `supabase/schema.sql`.
- Krahasoni `balances.sql`: `fingerprint` duhet të jetë i njëjtë.

Kopja rezervë rikthehet vetëm si zgjidhja e fundit: humbet gjithçka e shtuar pas saj.
