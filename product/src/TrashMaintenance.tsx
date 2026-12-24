import { useEffect } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { AppState } from 'react-native';

import { fileQueue } from './fileQueue';
import { activeRootId } from './rootFiles';
import { reportException } from './diagnostics.ts';
import { purgeExpiredTrash } from './trash';
import { registerTrashBackground } from './trashBackground';

export function TrashMaintenance() {
  const db = useSQLiteContext();
  useEffect(() => {
    let active = true;
    let running = false;
    void registerTrashBackground();
    async function check() {
      if (!active || running || AppState.currentState !== 'active') return;
      running = true;
      try {
        await fileQueue.run('Expired', async () => {
          const root = await activeRootId();
          // What the user asks for goes first; the rest is found again a minute later.
          if (root && active) await purgeExpiredTrash(db, root, () => active && !fileQueue.waiting());
        });
      } catch (error) {
        reportException('trashMaintenance', 'purgeExpired', error);
        // Unavailable providers remain in the journal and can be checked again.
      } finally {
        running = false;
      }
    }
    void check();
    const listener = AppState.addEventListener('change', (state) => { if (state === 'active') void check(); });
    const timer = setInterval(() => { void check(); }, 60_000);
    return () => {
      active = false;
      listener.remove();
      clearInterval(timer);
    };
  }, [db]);
  return null;
}
