import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import { Pressable, Text, View } from 'react-native';

import { currentDirectoryName } from './directoryNavigation';
import { DirectoryTitle, type ScreenMotion } from './DirectoryTitle';
import type { useLabels } from './labels';
import { traceLibraryButton } from './libraryInteractionTrace';
import { libraryStyles as styles } from './libraryStyles';
import type { DirectoryListing } from './rootFiles';

/** The name of the folder on screen, what it holds, and the way back. */
export function LibraryBreadcrumb({ text, path, listing, loading, canReturn, screenMotion, swipedFrom, settleSwipe, chooseFolder, back }: {
  text: ReturnType<typeof useLabels>;
  path: readonly string[];
  listing: Extract<DirectoryListing, { status: 'complete' }>;
  loading: boolean;
  canReturn: boolean;
  screenMotion: ScreenMotion | null;
  swipedFrom: string | null;
  settleSwipe: () => void;
  chooseFolder: () => void;
  back: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.breadcrumb, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <DirectoryTitle path={path} motion={screenMotion} swiped={swipedFrom} onSettled={settleSwipe} cover={colors.card}
        counts={<View style={styles.folderStats}>
        {(['folder', 'video', 'photo'] as const).map((kind) => {
          const count = listing.entries.filter((item) => item.kind === kind).length;
          return count > 0 && <View key={kind} style={styles.folderStat}>
            <SymbolView name={kind} size={15} tintColor={colors.text} />
            <Text style={{ color: colors.text }}>{count}</Text>
          </View>;
        })}
      </View>}
        hasBack={path.length > 0 || canReturn} back={<Pressable accessibilityRole="button" accessibilityLabel={text.parentFolder}
        testID="library.back" disabled={loading} onPress={traceLibraryButton('buttonBack', () => { back(); })}
        style={styles.folderBack}>
        <SymbolView name="chevron.left" size={19} tintColor={colors.primary} />
      </Pressable>}>
      {path.length === 0 ? <Pressable accessibilityRole="button" accessibilityLabel={text.chooseFolder}
        disabled={loading} onPress={traceLibraryButton('buttonRoot', () => { chooseFolder(); })} style={styles.rootLabel}>
        <SymbolView name="folder" size={20} tintColor={colors.text} />
        <Text numberOfLines={2} style={[styles.breadcrumbText, styles.rootName, { color: colors.text }]}>{listing.label}</Text>
        <SymbolView name="chevron.right" size={13} tintColor={colors.text} />
      </Pressable> : <Text numberOfLines={2} style={[styles.breadcrumbText, { color: colors.text }]}>
        {listing.directoryLabel || currentDirectoryName(listing.label, path)}
      </Text>}
      </DirectoryTitle>
    </View>
  );
}
