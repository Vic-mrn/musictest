/* ==========================================================================
   AURA · Storage Module (IndexedDB Persistence)
   Guarda las pistas subidas localmente en el navegador del usuario
   para que sobrevivan recargas en GitHub Pages sin necesidad de servidor.
   ========================================================================== */

(function (global) {
  "use strict";

  const DB_NAME = "AURA_LiquidGlass_MusicDB";
  const DB_VERSION = 1;
  const STORE_NAME = "tracks";

  let dbInstance = null;
  let memoryFallback = [];
  let useMemoryOnly = false;

  function openDatabase() {
    if (dbInstance) return Promise.resolve(dbInstance);
    if (useMemoryOnly || !("indexedDB" in global)) {
      useMemoryOnly = true;
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      try {
        const request = global.indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event) => {
          const db = event.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
            store.createIndex("addedAt", "addedAt", { unique: false });
          }
        };

        request.onsuccess = (event) => {
          dbInstance = event.target.result;
          dbInstance.onclose = () => {
            dbInstance = null;
          };
          resolve(dbInstance);
        };

        request.onerror = () => {
          useMemoryOnly = true;
          resolve(null);
        };
      } catch (_err) {
        useMemoryOnly = true;
        resolve(null);
      }
    });
  }

  async function getAllTracks() {
    const db = await openDatabase();
    if (!db) {
      return [...memoryFallback].sort((a, b) => a.addedAt - b.addedAt);
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();

      req.onsuccess = () => {
        const tracks = Array.isArray(req.result) ? req.result : [];
        tracks.sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
        resolve(tracks);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function saveTrack(track) {
    const db = await openDatabase();
    if (!db) {
      memoryFallback.push(track);
      return track;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(track);

      req.onsuccess = () => resolve(track);
      req.onerror = () => reject(req.error);
    });
  }

  async function deleteTrack(id) {
    const db = await openDatabase();
    if (!db) {
      memoryFallback = memoryFallback.filter((t) => t.id !== id);
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(id);

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  async function clearAll() {
    const db = await openDatabase();
    if (!db) {
      memoryFallback = [];
      return;
    }

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.clear();

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  global.AURAStorage = {
    openDatabase,
    getAllTracks,
    saveTrack,
    deleteTrack,
    clearAll,
    isMemoryFallback: () => useMemoryOnly,
  };
})(window);
