# Puna pa internet

Punon kur `VITE_FINANCE_V2=true` dhe migrimet janë kryer.

## Për përdoruesin
- Aplikacioni hapet pa internet dhe tregon të dhënat e fundit të ruajtura, me datën e tyre.
- Shpenzimet, ndryshimet, fshirjet, pagesat, buxhetet dhe planet ruhen në pajisje dhe dërgohen vetë kur kthehet interneti.
- Çdo ndryshim i padërguar shënohet **në pritje** dhe **nuk hyn në bilanc** derisa ta konfirmojë serveri.
- **Pagesat e borxhit** kontrollohen nga serveri me borxhin e çastit. Nëse borxhi ka ndryshuar, kërkohet konfirmim; asgjë nuk regjistrohet vetë.
- Nëse dikush tjetër e ka ndryshuar të njëjtin shpenzim, shfaqet konflikti dhe zgjidhni ju. Asgjë nuk mbishkruhet fshehurazi.
- Te **Cilësimet → Sinkronizimi** shihni gjithçka në pritje, të dështuar ose të dërguar (7 ditët e fundit).
- Dalja me ndryshime të padërguara pyet: sinkronizo, ruaji në pajisje, ose fshiji (me konfirmim të dytë).

## Si funksionon
| Pjesa | Zgjidhja |
|---|---|
| Ruajtja | IndexedDB, një bazë për çdo përdorues, e enkriptuar (AES-GCM, çelës që nuk nxirret nga shfletuesi) |
| Dublikatat | çelës unik për çdo veprim; serveri e kthen rezultatin e parë nëse vjen sërish |
| Disa skeda | vetëm njëra dërgon në një çast (Web Locks) |
| Riprovimi | 2 s, 4 s, 8 s … deri në 5 minuta |

## Kufizimet
- Në dritare private, ose kur shfletuesi e bllokon IndexedDB, puna pa internet nuk është e mundur.
- iPhone mund t'i fshijë të dhënat e faqeve të papërdorura; shtimi te Home Screen e zvogëlon rrezikun. Sinkronizoni rregullisht.
- Fshirja e të dhënave të shfletuesit fshin edhe ndryshimet e padërguara.
- Enkriptimi mbron nga llogaritë e tjera dhe nga leximi i skedarëve, jo nga dikush që e përdor pajisjen e zhbllokuar me llogarinë tuaj të hapur.
- Një pajisje pa internet për më shumë se 1 vit: serveri nuk i mban më çelësat e dublikatave.
