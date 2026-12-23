# Kalkulimi: Ndarja e Shpenzimeve të Banesës

Aplikacion për shokët e banesës që ndajnë faturat (si Splitwise). Të dhënat sinkronizohen në kohë reale
mes të gjitha pajisjeve përmes [Supabase](https://supabase.com).

- **Banesa me kod ftese**: njëri krijon banesën (p.sh. `BANESA-48213097`) dhe të tjerët bashkohen me kod.
- **Shpenzime të përbashkëta ose personale**: të përbashkëtat ndahen mes anëtarëve të zgjedhur, kurse personalet i sheh vetëm pronari.
- **Kush e pagoi?**: shpenzimin mund ta regjistrojë kushdo në emër të shokut që e pagoi.
- **Kush i ka borxh kujt**: borxhet dypalëshe dhe butoni **Laje Borxhin** për pagesat e kthyera.
- **Raporte**: ditë, javë, muaj, vit ose periudhë e lirë, me PDF, Excel dhe CSV.
- **Buxhete, shpenzime të rregullta, qendër njoftimesh, historik dhe kosh** (`VITE_FINANCE_V2=true`, pas migrimeve).
- **Punon pa internet**: ndryshimet ruhen të enkriptuara në pajisje dhe dërgohen vetë.

## Dokumentet

| Dua të... | Dokumenti |
|---|---|
| publikoj | [DEPLOYMENT.md](DEPLOYMENT.md), [PRODUCTION_CHECKLIST.md](PRODUCTION_CHECKLIST.md) |
| përditësoj databazën | [DATABASE_MIGRATIONS.md](DATABASE_MIGRATIONS.md) |
| kthehem mbrapsht | [ROLLBACK.md](ROLLBACK.md) |
| kuptoj një funksion | [OFFLINE_MODE.md](OFFLINE_MODE.md), [RECURRING_EXPENSES.md](RECURRING_EXPENSES.md), [NOTIFICATIONS.md](NOTIFICATIONS.md) |
| provoj | [TESTING.md](TESTING.md), [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md) |
| di për sigurinë dhe ndryshimet | [SECURITY.md](SECURITY.md), [CHANGELOG.md](CHANGELOG.md) |

## Struktura

```text
kalkulimi/
├── frontend/          # Web app (React + Vite + Tailwind), deploy në Vercel
│   ├── public/        # manifest, ikonat
│   ├── tests/         # db (PostgreSQL), browser (Playwright), unit; e2e.mjs prek projektin real
│   └── src/
│       ├── api/       # thirrjet drejt Supabase
│       ├── services/  # radha pa internet, të dhënat e banesës, eksportet, përditësimi
│       ├── lib/       # klienti, ruajtja e enkriptuar, diagnostikimi, tema
│       ├── utils/     # llogaritje të pastra (borxhe, periudha, eksporte)
│       ├── screens/   # ekranet; tabs/ janë seksionet e Dashboard-it
│       └── sw.js      # service worker (ndërtohet nga vite.config.js)
└── supabase/
    ├── schema.sql     # baza
    ├── migrations/    # 001-007 dhe rollback/
    ├── checks/        # kontrolle vetëm-lexim
    ├── schedule.sql   # punët automatike
    └── functions/     # send-push
```

## Arkitektura dhe performanca (web)

- **Të dhënat**: gjithçka kalon përmes `src/api/*` → Supabase; siguria zbatohet në databazë (RLS). Queries marrin vetëm
  kolonat e nevojshme, dhe Dashboard-i rifreskohet vetë përmes Realtime.
- **Logjika e pastër** (`utils/balances.js`) është e ndarë nga UI-ja dhe mbulohet nga testet Vitest.
- **Ngarkimi**: `App.jsx` ngarkohet dinamikisht nga `main.jsx`; eksportet krijohen
  në një Web Worker vetëm kur kërkohen, ndaj ekrani nuk ngec.
- **Render-at**: përbërësit e listës dhe kartelat e Dashboard-it janë me `React.memo`, me callback-e të qëndrueshme
  (`useCallback`), që scroll-i dhe njoftimet (toast) të mos rivizatojnë listën.

## Nisja e shpejtë

1. Konfiguroni Supabase sipas [supabase/README.md](supabase/README.md): ekzekutoni `schema.sql` dhe merrni URL-në dhe çelësin.
2. Web:
   ```bash
   cd frontend
   cp .env.example .env.local   # plotësoni VITE_SUPABASE_URL dhe VITE_SUPABASE_ANON_KEY
   npm install
   npm run dev
   ```

## Testet

```bash
npm test                 # logjika
npm run test:db          # databaza, në PostgreSQL të izoluar
npm run test:browser     # aplikacioni në Chrome
```

Hollësitë te [TESTING.md](TESTING.md). GitHub Actions i ekzekuton të tria dhe build-in. `npm run test:e2e` krijon llogari
në projektin real, ndaj nuk ekzekutohet në CI.

## Deploy (Vercel)

Vendosni `VITE_SUPABASE_URL` dhe `VITE_SUPABASE_ANON_KEY` te **Settings → Environment Variables**, pastaj bëni **Redeploy**.
Variablat futen në kod gjatë build-it, prandaj çdo ndryshim i tyre kërkon një deploy të ri.

> Ndani me shokët domain-in e **produksionit** (Vercel → Settings → Domains). Adresat e deploy-eve individuale
> (`...-projects.vercel.app`) kërkojnë kyçje në Vercel.
