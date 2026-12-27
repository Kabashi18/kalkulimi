# Njoftimet

Çdo njoftim ruhet te **qendra e njoftimeve** (zilja lart) dhe, sipas preferencave, dërgohet si push.

**Cilësimet → Qendra e njoftimeve → Preferencat**: kategoritë (aplikacion / push), ora dhe ditët e kujtesave, orët e qeta
(parazgjedhje 22:00–08:00), push menjëherë ose përmbledhje, zona kohore. Shumat në push janë të **fikura** si parazgjedhje, sepse push-i shihet në ekranin e kyçur.
Shpenzimet personale nuk u njoftohen kurrë të tjerëve. I njëjti njoftim nuk krijohet dy herë.

## Konfigurimi (pronari)
Çelësat krijohen dhe vendosen si te [supabase/README.md](supabase/README.md), seksioni 3. Për këtë version:

1. Publikoni funksionin **para** migrimit 006 (e kupton edhe formatin e vjetër):
   ```bash
   supabase functions deploy send-push --no-verify-jwt
   ```
2. Pas 007 ekzekutoni `supabase/schedule.sql`. Punët: çdo orë (plane, buxhete, kujtesa), çdo 5 minuta (push), çdo natë (kosh, fotot, pastrim).
3. `VITE_VAPID_PUBLIC_KEY` te Vercel duhet të jetë çifti i çelësit privat te Supabase. Çelësi privat dhe `PUSH_WEBHOOK_SECRET` **kurrë** në kod ose Vercel.

## Nëse push nuk vjen
- iPhone: vetëm nga faqja e shtuar te Home Screen (iOS 16.4+), jo nga skeda e Safarit ose Chrome. Ikona kërkon kyçje të veten.
- `select push_state, count(*) from notifications group by 1;`
- Edge Functions → send-push → Logs. `401` = `PUSH_WEBHOOK_SECRET` ndryshon nga ai te Vault.

> Provuar më 2026-12-27 në staging: një shpenzim i ri arriti si push në një iPhone (nga ikona e ekranit kryesor), një herë. Android dhe hapja e ekranit nga njoftimi **nuk janë provuar** në pajisje. Radha, orët e qeta dhe dublikatat janë testuar automatikisht.
