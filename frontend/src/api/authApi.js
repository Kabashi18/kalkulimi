// ==============================================================================
// AUTENTIFIKIMI ME SUPABASE AUTH (sesioni sinkronizohet në çdo pajisje)
// ==============================================================================

import { supabase, toAppError } from '../lib/supabaseClient';
import { isNetworkError } from '../lib/errors';

const storageKey = () => supabase?.auth?.storageKey;
const readStoredSession = () => {
  try {
    const session = JSON.parse(localStorage.getItem(storageKey()));
    return session?.user?.id && session?.refresh_token ? session : null;
  } catch {
    return null;
  }
};
const forgetStoredSession = () => {
  try {
    localStorage.removeItem(storageKey());
  } catch {
    /* localStorage i bllokuar */
  }
};

export const authApi = {
  // 1. Regjistrimi. `household_code` (opsional) e bashkon përdoruesin direkt me banesën.
  register: async ({ name, email, password, household_code = '' }) => {
    if (!name || !name.trim()) throw new Error('Ju lutem vendosni emrin dhe mbiemrin tuaj.');
    if (!email || !email.trim()) throw new Error('Ju lutem vendosni email-in.');
    if (!password || password.length < 6) throw new Error('Fjalëkalimi duhet të ketë të paktën 6 karaktere.');

    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password,
      options: {
        data: {
          name: name.trim(),
          household_code: household_code.trim().toUpperCase()
        }
      }
    });
    if (error) throw toAppError(error, 'Dështoi regjistrimi i llogarisë.');

    // Supabase kthen një përdorues pa identitete kur email-i ekziston (për të mos zbuluar llogaritë)
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('Ky email është i regjistruar tashmë!');
    }

    const needsConfirmation = !data.session;
    return {
      success: true,
      needsConfirmation,
      session: data.session,
      message: needsConfirmation
        ? 'Llogaria u krijua! Konfirmoni email-in nga inbox-i juaj, pastaj kyçuni këtu.'
        : 'Llogaria u krijua me sukses!'
    };
  },

  // 2. Kyçja
  login: async ({ email, password }) => {
    if (!email || !email.trim() || !password) {
      throw new Error('Ju lutem shkruani email-in dhe fjalëkalimin.');
    }
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password
    });
    if (error) throw toAppError(error);
    return { success: true, session: data.session, user: data.user };
  },

  // 3. Dalja. Pa internet Supabase nuk e heq dot sesionin në server, ndaj hiqet të paktën nga kjo pajisje
  //    (përndryshe "Dil" nuk do të bënte asgjë dhe llogaria do të mbetej e hapur).
  logout: async () => {
    const { error } = await supabase.auth.signOut({ scope: 'local' }).catch((e) => ({ error: e }));
    if (error) {
      forgetStoredSession();
      return { local: true };
    }
    return { local: false };
  },

  // 4. Sesioni aktual. Kur token-i ka skaduar dhe s'ka internet, Supabase provon gjatë ta rifreskojë dhe kthen null;
  //    atëherë përdorim sesionin e ruajtur që aplikacioni të hapet me të dhënat e fundit. Serveri e verifikon gjithsesi.
  getSession: async () => {
    const stored = readStoredSession();
    if (stored && globalThis.navigator?.onLine === false) return stored;
    const result = await Promise.race([
      supabase.auth.getSession().then(({ data, error }) => ({ session: data?.session || null, error })),
      new Promise((resolve) => setTimeout(() => resolve({ session: null, timedOut: true }), 6000))
    ]);
    if (result.session) return result.session;
    const transient = result.timedOut || isNetworkError(result.error) || result.error?.name === 'AuthRetryableFetchError';
    return transient ? readStoredSession() : null;
  },

  // 5. Dëgjon ndryshimet e sesionit (kyçje / dalje / skadim i token-it).
  //    `event` është p.sh. 'SIGNED_IN', 'SIGNED_OUT' ose 'PASSWORD_RECOVERY' (lidhja nga email-i i rivendosjes)
  onAuthChange: (callback) => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => callback(session, event));
    return () => data.subscription.unsubscribe();
  },

  // 6. "Keni harruar fjalëkalimin?": dërgon email me lidhje rivendosjeje.
  //    `redirectTo` = faqja web ku hapet lidhja (pa të përdoret "Site URL" e projektit në Supabase).
  requestPasswordReset: async (email, redirectTo) => {
    if (!email || !email.trim()) throw new Error('Ju lutem shkruani email-in e llogarisë.');
    const { error } = await supabase.auth.resetPasswordForEmail(
      email.trim().toLowerCase(),
      redirectTo ? { redirectTo } : undefined
    );
    if (error) throw toAppError(error, 'Dështoi dërgimi i email-it.');
    return { success: true };
  },

  // 7. Vendos fjalëkalimin e ri (pasi përdoruesi ka hapur lidhjen nga email-i)
  updatePassword: async (password) => {
    if (!password || password.length < 6) throw new Error('Fjalëkalimi duhet të ketë të paktën 6 karaktere.');
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw toAppError(error, 'Dështoi ndryshimi i fjalëkalimit.');
    return { success: true };
  }
};
