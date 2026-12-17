import * as BackgroundTask from 'expo-background-task';
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { migrate } from './database';
import { reportException } from './diagnostics.ts';
import { activeRootId } from './rootFiles';
import { purgeExpiredTrash } from './trash';

const taskName = 'tidyin-trash-maintenance';

// The task must be defined when the JavaScript bundle loads, including background launches.
TaskManager.defineTask(taskName, async ({ error }) => {
  if (error) {
    reportException('trashBackground', 'dispatch', error);
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
  let expired = false;
  let db: SQLiteDatabase | undefined;
  let listener: { remove: () => void } | undefined;
  try {
    listener = BackgroundTask.addExpirationListener(() => { expired = true; });
    db = await openDatabaseAsync('tidyin.db', { useNewConnection: true });
    await migrate(db);
    const root = await activeRootId();
    const complete = !root || await purgeExpiredTrash(db, root, () => !expired);
    return complete && !expired ? BackgroundTask.BackgroundTaskResult.Success : BackgroundTask.BackgroundTaskResult.Failed;
  } catch (failure) {
    reportException('trashBackground', 'purge', failure);
    return BackgroundTask.BackgroundTaskResult.Failed;
  } finally {
    listener?.remove();
    if (db) {
      try { await db.closeAsync(); }
      catch (failure) { reportException('trashBackground', 'closeDatabase', failure); }
    }
  }
});

export async function registerTrashBackground() {
  if (Platform.OS !== 'ios') return;
  try {
    if (await BackgroundTask.getStatusAsync() !== BackgroundTask.BackgroundTaskStatus.Available) return;
    if (!await TaskManager.isTaskRegisteredAsync(taskName)) {
      await BackgroundTask.registerTaskAsync(taskName, { minimumInterval: 12 * 60 });
    }
  } catch (error) {
    reportException('trashBackground', 'register', error);
  }
}
