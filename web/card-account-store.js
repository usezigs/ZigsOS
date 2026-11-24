// Card signer records are separate from the wallet's group shares and backups.
export function openCardAccountStore(indexedDB = globalThis.indexedDB) {
  const unavailable = () => new Error('Card account storage is unavailable. Allow site storage and try again.');
  if (!indexedDB) throw unavailable();
  let database;
  function connect() {
    database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('zigs-card-accounts', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('accounts');
      request.onerror = request.onblocked = () => reject(unavailable());
      request.onsuccess = () => {
        request.result.onversionchange = () => { request.result.close(); database = undefined; };
        resolve(request.result);
      };
    }).catch((error) => { database = undefined; throw error; });
    return database;
  }
  async function transaction(mode, run) {
    const db = await connect();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('accounts', mode), accounts = tx.objectStore('accounts');
      let value;
      const changed = () => {
        reject(new Error('This device’s card account changed. Reopen Cards and try again.'));
        tx.abort();
      };
      tx.oncomplete = () => resolve(value);
      tx.onabort = (event) => reject(event.target.error?.name === 'ConstraintError'
        ? new Error('This device already has a card account for this owner.') : unavailable());
      run(accounts, (result) => { value = result; }, changed);
    });
  }
  function read(key) {
    return transaction('readonly', (accounts, done) => {
      const request = accounts.get(key);
      request.onsuccess = () => done(request.result ?? null);
    });
  }
  function replace(ownerId, expected, next, retainDraft) {
    return transaction('readwrite', (accounts, _, changed) => {
      const request = accounts.get(ownerId);
      request.onsuccess = () => {
        const current = request.result;
        if (!current || current.kind !== expected.kind || current.payer !== expected.payer
          || current.backupChecked !== expected.backupChecked || !['v', 'cred', 'salt', 'iv', 'box']
            .every((key) => current.vault?.[key] === expected.vault[key])) return changed();
        // Retain the sealed unlinked draft before switching to the server's linked address.
        if (retainDraft) accounts.add(current, [ownerId, current.payer]);
        accounts.put(next, ownerId);
      };
    });
  }
  return Object.freeze({
    get: read,
    getRetainedDraft(ownerId, payer) { return read([ownerId, payer]); },
    add(ownerId, record) {
      return transaction('readwrite', (accounts) => { accounts.add(record, ownerId); });
    },
    replace(ownerId, expected, next) {
      return replace(ownerId, expected, next, false);
    },
    retainDraftAndReplace(ownerId, expected, next) {
      return replace(ownerId, expected, next, true);
    },
  });
}
