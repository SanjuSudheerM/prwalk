// Keeps the open file in this browser, so reloading the page does not lose it.
// IndexedDB and not localStorage: a large pull request is several megabytes.
function store<T>(mode: IDBTransactionMode, ask: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const db = indexedDB.open('prwalk', 1)
    db.onupgradeneeded = () => db.result.createObjectStore('files')
    db.onerror = () => reject(db.error)
    db.onsuccess = () => {
      const tx = db.result.transaction('files', mode), request = ask(tx.objectStore('files'))
      tx.oncomplete = () => { db.result.close(); resolve(request.result) }
      tx.onabort = () => { db.result.close(); reject(tx.error) }
    }
  })
}

const available = () => typeof indexedDB !== 'undefined'
export const loadFile = async (): Promise<string | undefined> => (available() ? store('readonly', (s) => s.get('open')) : undefined)
/** Losing the saved copy only means choosing the file again, so a failure is not raised. */
export const saveFile = async (text: string | null) => {
  if (available()) await store<unknown>('readwrite', (s) => (text === null ? s.delete('open') : s.put(text, 'open')) as IDBRequest<unknown>).catch(() => {})
}
