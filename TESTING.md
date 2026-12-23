# Testet

Asnjë nga këto nuk prek Supabase-in real.

| Komanda (nga rrënja) | Çfarë provon |
|---|---|
| `npm test` | llogaritjet, radha pa internet, eksportet, pastrimi i diagnostikës |
| `npm run test:db` | migrimet, kthimi, RLS, veprimet, planet, buxhetet, njoftimet, raportet në PostgreSQL të izoluar |
| `npm run test:browser` | aplikacioni i ndërtuar në Chrome (madhësi Pixel 7) me Supabase të simuluar |
| `npm --prefix frontend run test:perf` | performanca 100–50.000 shpenzime; `-- --soak 30` për 30 minuta |

Kërkohet Node 22 (≥ 20) dhe Google Chrome. Testi i përputhshmërisë ndërton edhe versionin e vjetër nga git, ndaj duhet historiku i plotë.

> **`npm run test:e2e` është ndryshe**: krijon llogari në projektin real të `frontend/.env.local`. Përdoreni vetëm me projekt prove.

## Çfarë është e simuluar
Databaza është PostgreSQL i vërtetë me migrimet e vërteta. Auth, PostgREST, Realtime dhe Storage janë zëvendësues të shkruar për teste
(`frontend/tests/browser/backend.mjs`), ndaj duhet edhe një provë në staging.

## Prova me dorë në telefona (ende e pabërë)
Për iPhone (Safari dhe Home Screen) dhe Android (Chrome dhe i instaluar):
- [ ] Hyrja, shtimi, ndryshimi, fshirja dhe rikthimi i një shpenzimi
- [ ] Modaliteti avion: shtoni dy shpenzime, mbyllni aplikacionin, hapeni, kthejeni internetin: secili shfaqet **një herë**
- [ ] Dy telefona ndryshojnë të njëjtin shpenzim: shfaqet konflikti
- [ ] Fatura nga kamera; PDF, Excel dhe CSV hapen
- [ ] Njoftimi push vjen dhe hap ekranin e duhur
- [ ] 10 minuta përdorim pa ngecje; aplikacioni lihet në sfond dhe rihapet
- [ ] Rivendosja e fjalëkalimit nga email-i
