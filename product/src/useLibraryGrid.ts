import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { HostInstance } from 'react-native';

import type { PopoverAnchor } from './AnchoredPopover';
import { readSetting, saveSetting } from './database';
import { reportException } from './diagnostics.ts';
import type { useLabels } from './labels';
import { gridColumns, type GridColumns } from './LibraryGridPopover';

/** How many columns the library shows, and the popover that changes it. */
export function useLibraryGrid({ db, text, path, setNotice, beginDisplayMeasurement }: {
  db: SQLiteDatabase;
  text: ReturnType<typeof useLabels>;
  path: readonly string[];
  setNotice: (value: string) => void;
  beginDisplayMeasurement: (stage: string, target: readonly string[], columns?: GridColumns) => void;
}) {
  const [columns, setColumns] = useState<GridColumns>(3);
  const [gridAnchor, setGridAnchor] = useState<PopoverAnchor | null>(null);
  const gridButton = useRef<HostInstance>(null);
  const savingGrid = useRef(false);

  // Favorites and history change this setting too.
  useFocusEffect(useCallback(() => {
    let active = true;
    void readSetting(db, 'libraryColumns').then((value) => {
      const saved = gridColumns.find((choice) => choice === value);
      if (active && saved) setColumns(saved);
    }).catch((error) => { reportException('index', 'readLayout', error);});
    return () => { active = false; };
  }, [db]));

  function chooseGrid() {
    gridButton.current?.measureInWindow((x, y, width, height) => setGridAnchor({ x, y, width, height }));
  }

  function saveGrid(next: GridColumns) {
    if (savingGrid.current) return;
    if (next === columns) { setGridAnchor(null); return; }
    savingGrid.current = true;
    void saveSetting(db, 'libraryColumns', next).then(() => {
      beginDisplayMeasurement('grid', path, next);
      setColumns(next); setGridAnchor(null);
    })
      .catch((error) => { reportException('index', 'saveLayout', error); setNotice(text.saveError); })
      .finally(() => { savingGrid.current = false; });
  }

  return { columns, gridAnchor, setGridAnchor, gridButton, chooseGrid, saveGrid };
}
