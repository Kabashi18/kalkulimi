// ==============================================================================
// RUAJTJA NË PAJISJE (IndexedDB, e enkriptuar, e ndarë për çdo përdorues)
// ==============================================================================
// Çdo llogari ka databazën e vet `kalkulimi-{userId}` me çelësin e vet AES-GCM. Çelësi krijohet si
// "non-extractable": as kodi i faqes nuk mund ta lexojë vlerën e tij. Kjo i mbron të dhënat nga një llogari
// tjetër në të njëjtin shfletues dhe nga leximi i skedarëve; nuk mbron nga dikush që e kontrollon
// plotësisht pajisjen e shkyçur (shih SECURITY.md).

const STORES = ['keys', 'snapshots', 'queue', 'blobs'];
const DB_PREFIX = 'kalkulimi-';
export const databaseName = (userId) => `${DB_PREFIX}${userId}`;

const request = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
const done = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('Ruajtja në pajisje u ndërpre.'));
});

const openDatabase = (userId) => {
  const r = indexedDB.open(databaseName(userId), 1);
  r.onupgradeneeded = () => STORES.forEach((s) => r.result.createObjectStore(s));
  return request(r);
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const seal = async (key, value) => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const isBlob = typeof Blob !== 'undefined' && value instanceof Blob;
  const bytes = isBlob ? new Uint8Array(await value.arrayBuffer()) : encoder.encode(JSON.stringify(value));
  return { iv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes), type: isBlob ? value.type : null };
};
const unseal = async (key, box) => {
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, key, box.data);
  return box.type === null ? JSON.parse(decoder.decode(bytes)) : new Blob([bytes], { type: box.type });
};

/**
 * Hap ruajtjen e një përdoruesi. Çdo rresht = { meta (e lexueshme: statusi, koha), box (e enkriptuar) }.
 * Nëse shfletuesi nuk e lejon (dritare private, pa HTTPS), kthen null: aplikacioni punon vetëm online.
 */
export const openUserStore = async (userId) => {
  if (!userId || typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return null;
  try {
    const db = await openDatabase(userId);
    let key = await request(db.transaction('keys').objectStore('keys').get('main'));
    if (!key) {
      const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      // `add` dështon nëse një skedë tjetër e krijoi çelësin ndërkohë -> përdorim atë të sajin
      const tx = db.transaction('keys', 'readwrite');
      const existing = await request(tx.objectStore('keys').get('main'));
      if (!existing) tx.objectStore('keys').add(fresh, 'main');
      await done(tx);
      key = existing || fresh;
    }
    db.onversionchange = () => db.close();

    const store = {
      userId,
      put: async (name, id, value, meta = {}) => {
        const box = await seal(key, value);
        const tx = db.transaction(name, 'readwrite');
        tx.objectStore(name).put({ meta, box }, id);
        await done(tx);
      },
      get: async (name, id) => {
        const row = await request(db.transaction(name).objectStore(name).get(id));
        return row ? { meta: row.meta, value: await unseal(key, row.box) } : null;
      },
      all: async (name) => {
        const os = db.transaction(name).objectStore(name);
        const [ids, rows] = await Promise.all([request(os.getAllKeys()), request(os.getAll())]);
        return Promise.all(rows.map(async (row, i) => ({ id: ids[i], meta: row.meta, value: await unseal(key, row.box) })));
      },
      keys: (name) => request(db.transaction(name).objectStore(name).getAllKeys()),
      remove: async (name, id) => {
        const tx = db.transaction(name, 'readwrite');
        tx.objectStore(name).delete(id);
        await done(tx);
      },
      /**
       * Ndryshim atomik: `guard(meta)` shikohet brenda të njëjtit transaksion me shkrimin, ndaj dy skeda
       * nuk mund ta marrin njëkohësisht të njëjtin veprim. Kthen false nëse kushti nuk plotësohet më.
       */
      update: async (name, id, guard, meta, value) => {
        const box = value === undefined ? null : await seal(key, value);
        const tx = db.transaction(name, 'readwrite');
        const os = tx.objectStore(name);
        const row = await request(os.get(id));
        const ok = !!row && guard(row.meta);
        if (ok) os.put({ meta: { ...row.meta, ...meta }, box: box || row.box }, id);
        await done(tx);
        return ok;
      },
      clear: async (name) => {
        const tx = db.transaction(name, 'readwrite');
        tx.objectStore(name).clear();
        await done(tx);
      },
      close: () => db.close()
    };
    return store;
  } catch (err) {
    console.warn('Ruajtja në pajisje nuk është e disponueshme:', err?.message || err);
    return null;
  }
};

export const deleteUserStore = (userId) =>
  new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve();
    const r = indexedDB.deleteDatabase(databaseName(userId));
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
