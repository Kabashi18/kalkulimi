# Publikimi

Bëjeni së pari të gjithë në **staging** (projekt i dytë Supabase + Vercel Preview), pastaj në prodhim.

## Variablat te Vercel
| Emri | Vlera |
|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | nga Supabase → Project Settings → API |
| `VITE_VAPID_PUBLIC_KEY` | çelësi publik i njoftimeve |
| `VITE_FINANCE_V2` | `false` në fillim, `true` në hapin 5 |
| `VITE_MONITORING` | `true` për regjistrimin e gabimeve teknike (opsionale) |
| `VITE_ENVIRONMENT` | `staging` ose `production` |

Vlerat futen gjatë build-it: çdo ndryshim kërkon **Redeploy**. Vendosni vlera të ndryshme për Preview dhe Production, që prova të mos prekë të dhënat reale.

**Settings → General → Root Directory** duhet të mbetet `frontend`: aty është `vercel.json`, që përndryshe (siguria, cache-i) nuk zbatohet. Node.js Version: 22.x.

## Radha
1. **Supabase**: ndiqni [DATABASE_MIGRATIONS.md](DATABASE_MIGRATIONS.md), përfshirë `send-push` para 006 dhe `schedule.sql` në fund.
2. **Supabase → Authentication → URL Configuration**: Site URL = domain-i juaj; te Redirect URLs shtoni domain-in dhe atë të staging-ut (për rivendosjen e fjalëkalimit).
3. **Vercel** me `VITE_FINANCE_V2=false`. Aplikacioni punon si më parë; kontrolloni hyrjen dhe bilancet.
4. Ekzekutoni [PRODUCTION_CHECKLIST.md](PRODUCTION_CHECKLIST.md).
5. `VITE_FINANCE_V2=true` → Redeploy. Nëse migrimet mungojnë, aplikacioni e vëren dhe ndalon fshirjet në vend që të humbasë diçka.

## Versionet e reja
Përdoruesit shohin "Një version i ri është i disponueshëm." dhe **Përditëso tani**. Asnjë formular i hapur nuk ringarkohet vetë, dhe ndryshimet në pritje ruhen.
