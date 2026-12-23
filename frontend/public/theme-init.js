// Tema e errët (opsion i përdoruesit, src/lib/theme.js) aplikohet para ngarkimit, pa "blic" të bardhë.
// Skedar më vete, jo brenda HTML-së: politika e sigurisë (CSP te vercel.json) ndalon kodin inline.
try {
  if (localStorage.getItem('kalkulimi-theme') === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
} catch (e) {
  /* localStorage i bllokuar */
}
