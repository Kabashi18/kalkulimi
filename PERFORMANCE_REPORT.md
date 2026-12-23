# Raporti i performancës

Matur më 23 dhjetor 2026 në Chrome me CPU **4 herë më të ngadaltë** dhe madhësi Pixel 7, në një kompjuter Windows me 8 GB memorie, me databazë lokale.
**Nuk janë matje në telefona të vërtetë** dhe nuk përfshijnë vonesën e internetit. Çdo rresht është një matje e vetme, ndaj ndryshimet nën rreth 20% mund të jenë rastësi.
"Më parë" është versioni `31a1017`, i matur njësoj mbi të njëjtat të dhëna.

## Më parë dhe tani

| Shpenzime | | Hapja (ms) | LCP (ms) | Ngrirja më e gjatë (ms) | INP (ms) | Elemente në listë | Të dhëna (kB) | Kërkesa në hapje |
|---|---|---|---|---|---|---|---|---|
| 100 | më parë | 449 | 452 | 119 | 136 | 733 | 57 | 4 |
| | **tani** | 660 | 636 | 181 | 160 | 757 | 17 | 11 |
| 1.000 | më parë | 1.152 | 844 | 100 | 136 | 733 | 571 | 4 |
| | **tani** | 726 | 736 | 144 | 176 | 757 | 17 | 11 |
| 5.000 | më parë | 1.142 | 916 | 256 | 168 | 3.272 | 573 | 4 |
| | **tani** | 741 | 740 | 194 | 168 | 1.533 | 87 | 11 |
| 10.000 | më parë | 1.147 | 984 | 622 | 184 | 6.441 | 573 | 4 |
| | **tani** | 1.167 | 828 | 259 | 184 | 1.516 | 175 | 11 |
| 50.000 | më parë | 1.506 | 1.456 | 2.914 | 336 | 27.830 | 576 | 4 |
| | **tani** | 2.393 | 2.244 | 254 | 192 | 1.920 | 810 | 13 |

Çdo rresht përfshin 100 kalime mes ekraneve, 50 ndryshime muaji dhe 100 hapje/mbyllje dritareje. CLS ishte 0 kudo.

**Më mirë**: ngrirjet në historikë të mëdhenj (2,9 s → 0,25 s) dhe të dhënat e shkarkuara deri në 10.000 shpenzime.
Mbi 1.000 shpenzime versioni i mëparshëm ishte "i shpejtë" sepse merrte vetëm 1.000 të parat: **borxhet dilnin gabim**.

**Më keq**
- Hapja me 100 shpenzime (rreth 0,2 s) dhe me 50.000 (rreth 0,9 s): më shumë kërkesa, dhe bilanci llogaritet mbi gjithë historikun.
- Muajt e pahapur më parë kërkohen nga serveri (rreth 1 kërkesë për kalim muaji); më parë ishin në memorie, por të paplotë.
- Memoria me 50.000 shpenzime rritet 5 → 36 MB kur hapen 25 muaj. Mbahen më së shumti 24.
- INP me 50.000 ndryshoi 192–368 ms mes matjeve (më parë 336), ndaj aty nuk pretendohet përmirësim.
- INP me 100 dhe 1.000 shpenzime është pak më i lartë.

## Përdorimi i vazhdueshëm
30 minuta pa ndërprerje me 5.000 shpenzime (CPU 2 herë më i ngadaltë): 1.436 cikle, 5.744 kalime ekranesh, 5.744 ndryshime muaji, 1.436 dritare,
144 shkëputje interneti dhe 96 kalime në sfond. **Asnjë gabim**; 144 nga 144 shpenzimet e shtuara pa internet mbërritën, secili një herë.
Memoria 5,3 → 7,4 MB (e qëndrueshme rreth 7 MB pas minutës 14), rreth 1.000 elemente në faqe, përgjigjja 32–87 ms pa rritje me kohën.

Kjo është provë e fortë, por jo e plotë, që ngrirja nuk përsëritet: nuk është provuar në telefon të vërtetë.

## Databaza (50.000 shpenzime, ms)
bilancet 845 · raporti vjetor 260 · historia e borxhit 624 · bilanci i banesës 133 · lista e muajit 46

## Madhësia
Kodi kryesor 366 → 411 kB (112 kB i ngjeshur). Buxhetet, planet, raportet etj. ngarkohen vetëm kur hapen (5–15 kB secila).

## Të pazgjidhura
- **Një rrëzim i faqes** me 50.000 shpenzime në 10 matje ("Target crashed"). Nuk u përsërit në 9 të tjerat, përfshirë 4 me të njëjtën renditje.
  Kompjuteri kishte pak memorie të lirë, por ky shkak **nuk është vërtetuar**. Nuk ndodhi me 10.000 ose më pak.
- E pamatur: telefona të vërtetë, Safari, Firefox, Lighthouse.

Përsëritja: `npm --prefix frontend run test:perf`.
