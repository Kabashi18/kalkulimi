# Shpenzimet e rregullta

Qira, rrymë, internet: **Dashboard → Të rregullta → Shto**. Asnjë kartë apo llogari bankare nuk preket kurrë; regjistrohet vetëm shpenzimi në aplikacion.

- **Me konfirmim** (parazgjedhje): në datën e caktuar aplikacioni kujton; shuma mund të ndryshohet para konfirmimit, ose hera të kapërcehet.
- **Automatik**: shpenzimi regjistrohet vetë me shumën e planit.
- Përsëritja: ditore, javore, mujore ose vjetore, edhe "çdo N". Data 31 në një muaj më të shkurtër bëhet dita e fundit e tij.
- Plani mund të ndryshohet, pezullohet, vazhdohet ose anulohet. Shpenzimet e regjistruara mbeten.
- E njëjta datë nuk regjistrohet kurrë dy herë, edhe kur puna automatike dhe një telefon e përpunojnë njëkohësisht.
- Nëse paguesi ose dikush nga ndarja largohet nga banesa, plani ndalet dhe kërkon ndryshim, në vend që të regjistrojë gabim.

## Kush i përpunon datat
`supabase/schedule.sql` e nis punën çdo orë (`pg_cron`), sipas zonës kohore të banesës. Pa të, datat përpunohen kur dikush hap aplikacionin.

Kontrolli: `select * from cron.job_run_details order by start_time desc limit 10;`
