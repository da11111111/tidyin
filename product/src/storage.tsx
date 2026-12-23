import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';

import { reportException } from './diagnostics';
import { clearThumbnailCache, configureThumbnailQuality } from './rootFiles';
import { readStoragePreferences } from './storageSettings';

type StorageContextValue = {
  ready: boolean;
  pending: boolean;
  failed: boolean;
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
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      const next = await readStoragePreferences(db);
      if (!await configureThumbnailQuality(next.quality)) throw new Error('Cache configuration failed');
    })().catch((error) => {
      reportException('storage', 'initialize', error);
      if (active) setFailed(true);
    }).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, [db]);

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
  return <StorageContext.Provider value={{ ready, pending, failed, clear }}>
    {children}
  </StorageContext.Provider>;
}
