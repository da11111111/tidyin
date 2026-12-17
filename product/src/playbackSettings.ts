import type { SQLiteDatabase } from 'expo-sqlite';

import { readSetting } from './database.ts';

export const playbackDefaults = {
  autoPlay: true, resumePlayback: true, continuousPlayback: false, shufflePlayback: false,
  loopPlayback: false, recordHistory: true,
};

export const historyLimits = [50, 100, 500, 1000] as const;
export type PlaybackSwitch = keyof typeof playbackDefaults;
export const playbackSwitches = Object.keys(playbackDefaults) as PlaybackSwitch[];

export async function readPlaybackSettings(db: Pick<SQLiteDatabase, 'getFirstAsync'>) {
  const settings = { ...playbackDefaults, historyLimit: 500 as number };
  await Promise.all(playbackSwitches.map(async (key) => {
    const value = await readSetting(db, key);
    if (typeof value === 'boolean') settings[key] = value;
  }));
  const saved = await readSetting(db, 'historyLimit');
  settings.historyLimit = historyLimits.find((limit) => limit === saved) ?? settings.historyLimit;
  return settings;
}

export async function limitHistory(db: Pick<SQLiteDatabase, 'runAsync'>, count: number) {
  await db.runAsync(
    `DELETE FROM playback_histories WHERE item_id IN (
       SELECT item_id FROM playback_histories ORDER BY last_played_at DESC, item_id LIMIT -1 OFFSET ?
     );`,
    count,
  );
}
