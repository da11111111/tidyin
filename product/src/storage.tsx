import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';

import { saveSetting } from './database';
import { reportException } from './diagnostics';
import { clearThumbnailCache, configureThumbnailCache } from './rootFiles';
import { defaultStorage, readStoragePreferences, type StoragePreferences } from './storageSettings';

type StorageContextValue = {
  preference: StoragePreferences;
  ready: boolean;
  pending: boolean;
  failed: boolean;
  update: (next: StoragePreferences) => Promise<void>;
  clear: () => Promise<boolean>;
};
const StorageContext = createContext<StorageContextValue | null>(null);
export function useStorage() {
  const context = useContext(StorageContext);
  if (!context) throw new Error('Storage context is missing');
  return context;
}

export function StorageProvider({ children }: PropsWithChildren) {
  const db = useSQLiteContext();
  const [preference, setPreference] = useState(defaultStorage);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      const next = await readStoragePreferences(db);
      if (!await configureThumbnailCache(next.limit * 1_000_000, next.quality)) throw new Error('Cache configuration failed');
      if (active) setPreference(next);
    })().catch((error) => {
      reportException('storage', 'initialize', error);
      if (active) setFailed(true);
    }).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, [db]);

  const update = useCallback(async (next: StoragePreferences) => {
    if (busy.current || !ready) return;
    busy.current = true;
    setPending(true);
    setFailed(false);
    let configured = false;
    try {
      configured = await configureThumbnailCache(next.limit * 1_000_000, next.quality);
      if (!configured) throw new Error('Cache configuration failed');
      await db.withExclusiveTransactionAsync(async (tx) => {
        await saveSetting(tx, 'cacheLimitMb', next.limit);
        await saveSetting(tx, 'cacheQuality', next.quality);
      });
      setPreference(next);
    } catch (error) {
      reportException('storage', 'save', error);
      if (configured) {
        try {
          if (!await configureThumbnailCache(preference.limit * 1_000_000, preference.quality)) {
            throw new Error('Cache configuration rollback failed');
          }
        } catch (rollbackError) { reportException('storage', 'rollback', rollbackError); }
      }
      setFailed(true);
    } finally { busy.current = false; setPending(false); }
  }, [db, preference, ready]);

  const clear = useCallback(async () => {
    if (busy.current || !ready) return false;
    busy.current = true;
    setPending(true);
    setFailed(false);
    try {
      if (!await clearThumbnailCache()) throw new Error('Cache clearing failed');
      return true;
    } catch (error) {
      reportException('storage', 'clear', error);
      setFailed(true);
      return false;
    } finally { busy.current = false; setPending(false); }
  }, [ready]);
  return <StorageContext.Provider value={{ preference, ready, pending, failed, update, clear }}>
    {children}
  </StorageContext.Provider>;
}
