# Siguria dhe privatësia

## Ku mbrohen të dhënat
- **RLS** është aktiv në çdo tabelë. Tabelat e reja nuk shkruhen dot drejtpërdrejt; gjithçka kalon nga funksione që kontrollojnë përdoruesin.
- Banesat nuk e shohin njëra-tjetrën. Shpenzimet dhe buxhetet personale i sheh vetëm pronari.
- `run_operation` kontrollon te serveri anëtarësinë, ndarjen, versionin dhe borxhin; nuk i beson shfletuesit.
- Kodet e reja të ftesës kanë 8 shifra (ishin 4) dhe rifreskohen te Cilësimet. **Kodet e vjetra mbeten derisa t'i rifreskoni.**
- Të dhënat në pajisje janë të enkriptuara dhe të ndara për çdo llogari ([OFFLINE_MODE.md](OFFLINE_MODE.md)).
- `frontend/vercel.json` vendos Content-Security-Policy (vetëm kodi i faqes dhe `*.supabase.co`), ndalon futjen në iframe, etj.
  Nëse përdorni domain të personalizuar për Supabase, shtojeni aty, përndryshe lidhja bllokohet.

## Sekretet
Repo është **publik**. Te Vercel (publike nga natyra): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_VAPID_PUBLIC_KEY`.
Vetëm te Supabase secrets / Vault: `service_role`, `VAPID_PRIVATE_KEY`, `PUSH_WEBHOOK_SECRET`.
Një sekret që ka qenë ndonjëherë në git duhet **ndërruar**, jo vetëm fshirë: historiku mbetet publik.

## Diagnostikimi (`VITE_MONITORING=true`, i fikur si parazgjedhje)
Dërgon llojin e gabimit, mesazhin e pastruar, versionin dhe ekranin. Hiqen fjalëkalimet, token-at, email-et, shumat, titujt, kodet e ftesës dhe id-të.
Ruhet 30 ditë te `client_events`, me kuotë për përdorues; përdoruesit nuk e lexojnë dot. Dështimi i tij nuk e prek aplikacionin.

## Kufizime të njohura
- Bashkimi me kod nuk ka kufi përpjekjesh; mbrojtja është gjatësia e kodit.
- Versioni i vjetër i aplikacionit mund të fshijë ende drejtpërdrejt shpenzimet e veta; kopja e plotë ruhet te historiku.
- Disa vegla zhvillimi (Vite 5 / esbuild, Vitest 2 / tinypool) kanë njoftime sigurie, disa kritike, që zgjidhen vetëm me version të ri madhor.
  Nuk hyjnë në faqen e publikuar (`npm audit --omit=dev` jep 0). Përditësimi i tyre rekomandohet si punë më vete.
