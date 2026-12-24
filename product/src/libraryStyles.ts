import { StyleSheet } from 'react-native';

export const libraryStyles = StyleSheet.create({
  page: { flex: 1, gap: 10, paddingHorizontal: 16, paddingTop: 8 },
  noticeHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  header: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  brand: { fontSize: 30, fontWeight: '700', letterSpacing: -0.7 },
  // The folder's name box, with the list's buttons beside it.
  folderRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  // The row slides up out of this box, and is cut off at the list's top edge.
  folderRowClip: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden' },
  // In line with the pictures: the list reaches the edge, and a cell keeps 1pt at each side.
  folderRowOver: { paddingHorizontal: 1, paddingBottom: 10 },
  breadcrumb: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, minHeight: 48,
    borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  breadcrumbText: { fontSize: 15, fontWeight: '600' },
  // Only as wide as the name, so the "›" sits right after it.
  rootName: { flexShrink: 1 },
  firstFolder: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  folderBack: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  rootLabel: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  searchBar: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, borderRadius: 11, paddingHorizontal: 10 },
  searchInput: { flex: 1, fontSize: 16, paddingVertical: 8 },
  searchCancel: { height: 44, justifyContent: 'center' },
  fileRow: { flexDirection: 'row', alignItems: 'center' },
  // Narrow, so the folder's name keeps room beside them.
  toolbarButton: { minHeight: 44, minWidth: 36, justifyContent: 'center', alignItems: 'center' },
  folderStats: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  folderStat: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  fileName: { flex: 1 },
  itemLabel: { fontSize: 14 },
  gridCell: { paddingHorizontal: 1, paddingBottom: 8 },
  gridItemLabel: { minWidth: 0, paddingTop: 2, paddingHorizontal: 2, textAlign: 'center' },
  contextOverlay: { flex: 1 },
  contextBackdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.42)' },
  contextTarget: { position: 'absolute',
    shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 12 },
  contextMenu: { position: 'absolute', width: 240, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16,
    paddingVertical: 6, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 }, elevation: 12 },
  contextAction: { minHeight: 46, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
});
