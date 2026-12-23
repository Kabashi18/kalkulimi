# Migrimet e databazës

Shtatë skedarë te `supabase/migrations/`. Secili është një transaksion i vetëm: ose kryhet i tëri, ose asgjë. Asnjëri nuk
fshin apo ndryshon shuma, ndarje, pagesa, llogari ose banesa ekzistuese, dhe versioni i vjetër i aplikacionit vazhdon të punojë pas tyre.

> **Gjendja:** të testuara në PostgreSQL 17 të izoluar. **Nuk janë ekzekutuar në Supabase-in real.**

| Skedari | Çfarë shton |
|---|---|
| `001_dashboard` | regjistrin e migrimeve, versionin e shpenzimeve, koshin, bilancet dhe raportet e llogaritura në databazë, kode ftese me 8 shifra |
| `002_operations` | `run_operation`: i njëjti veprim i dërguar dy herë regjistrohet vetëm një herë |
| `003_history` | historikun e pandryshueshëm, koshin, pastrimin e sigurt të fotove |
| `004_recurring` | shpenzimet e rregullta |
| `005_budgets` | buxhetet |
| `006_notifications` | qendrën e njoftimeve, preferencat, radhën e push-it |
| `007_maintenance` | punët e planifikuara dhe regjistrin e gabimeve teknike |

## Si ekzekutohen

Gjithmonë së pari në një projekt **prove** (staging), pastaj në prodhim. Te Supabase → **SQL Editor**:

1. **Kopje rezervë**: Database → Backups. Në planin falas nuk ka kopje automatike; bëjeni me `supabase db dump` (një herë skema, një herë `--data-only`).
2. Ekzekutoni `supabase/checks/preflight.sql`. Duhet: `migrations_table = false`, `unknown_objects` dhe `unknown_expense_columns` bosh,
   `unbalanced_expenses = 0`. **Nëse jo, ndaluni**: databaza ka diçka që ky version nuk e njeh.
3. Ekzekutoni `supabase/checks/balances.sql` dhe ruajeni rezultatin.
4. Publikoni versionin e ri të `send-push` (shih [NOTIFICATIONS.md](NOTIFICATIONS.md)). **Duhet para 006**, përndryshe njoftimet ndalen.
5. Ekzekutoni `001` … `007` me radhë, një nga një. Nëse njëri jep gabim, ndaluni; asgjë prej tij nuk është ruajtur.
6. Ekzekutoni sërish `balances.sql`. `fingerprint` duhet të jetë **identik** me hapin 3 (nëse askush s'ka shtuar gjë ndërkohë).
7. Ekzekutoni `supabase/schedule.sql` (punët automatike).

Kontrolli: `select version from app_migrations order by 1;` duhet të japë 001–007.

Pas migrimeve mos e ekzekutoni më `schema.sql`: do t'i kthente funksionet e vjetra, prandaj skedari ndalet vetë.
Përjashtimi i vetëm është kthimi i 001, shih [ROLLBACK.md](ROLLBACK.md).

## Çfarë është provuar

- Migrimi mbi një databazë me të dhëna ekzistuese: bilancet para dhe pas janë identike.
- Kthimi i plotë 007 → 001 dhe ri-migrimi.
- Versioni i vjetër i aplikacionit mbi databazën e migruar, në Chrome.
- Shkallëzimi deri në 50.000 shpenzime (shih [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md)).

Testet: `npm run test:db`.
