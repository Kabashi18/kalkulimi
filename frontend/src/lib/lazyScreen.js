import { lazy } from 'react';

/** Ngarkon një ekran kur hapet; një dështim i përkohshëm i rrjetit provohet edhe një herë para se të shfaqet gabimi. */
export const lazyScreen = (load) => lazy(() => load().catch(() => new Promise((r) => setTimeout(r, 800)).then(load)));
