# Lista para dhe pas publikimit

**Para**
- [ ] CI e gjelbër (logjika, databaza, shfletuesi, build)
- [ ] E gjithë rrjedha e provuar në staging
- [ ] Telefonat e provuar ([TESTING.md](TESTING.md))
- [ ] Kopje rezervë e databazës, e ruajtur jashtë Supabase
- [ ] `preflight.sql` pa probleme; rezultati i `balances.sql` i ruajtur
- [ ] Sekretet që kanë qenë në git janë ndërruar
- [ ] `send-push` i publikuar para 006, me "Verify JWT" të fikur
- [ ] Çelësa VAPID dhe `PUSH_WEBHOOK_SECRET` **krejt të rinj** (të vjetrit janë publikuar); `VITE_VAPID_PUBLIC_KEY` te Vercel **para** publikimit, përndryshe butoni i push-it nuk shfaqet
- [ ] Pas ndërrimit të çelësave, secili i riaktivizon njoftimet te Cilësimet

**Menjëherë pas**
- [ ] `balances.sql` identik
- [ ] `select version from app_migrations` jep 001–007
- [ ] `select jobname, active from cron.job` jep 4 punë
- [ ] Hyrja, bilanci dhe lista e një banese reale janë si më parë
- [ ] Një shpenzim prove: shtoni, fshini, rikthejeni, fshijeni përfundimisht
- [ ] `https://domain-i/sw.js` jep JavaScript, jo faqen
- [ ] `curl -I https://domain-i` tregon `content-security-policy` (përndryshe `vercel.json` nuk po zbatohet)
- [ ] Rivendosja e fjalëkalimit hapet në domain-in e duhur

**Pas 24 orësh**
- [ ] `select kind, message, count(*) from client_events group by 1,2 order by 3 desc;` (me diagnostikim të ndezur)
- [ ] `select status, count(*) from cron.job_run_details group by 1;`
- [ ] Kodet e vjetra të ftesës të rifreskuara

Nëse diçka shkon keq: [ROLLBACK.md](ROLLBACK.md).
