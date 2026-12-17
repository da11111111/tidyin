import { StyleSheet } from 'react-native';

export const libraryStyles = StyleSheet.create({
  page: { flex: 1, gap: 10, paddingHorizontal: 16, paddingTop: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brand: { flex: 1 },
  breadcrumb: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, minHeight: 48,
    borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  breadcrumbText: { flex: 1, fontSize: 15, fontWeight: '600' },
  selectionBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', borderRadius: 14, padding: 8,
    borderWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 24, fontWeight: '600' },
  search: { borderWidth: 1, borderRadius: 8, minHeight: 44, paddingHorizontal: 12 },
  row: { minHeight: 48, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth },
  fileRow: { flexDirection: 'row', alignItems: 'center' },
  toolbar: { flexWrap: 'wrap' },
  missingNames: { maxHeight: 136 },
  fileName: { flex: 1 },
  caption: { minWidth: 0, gap: 6 },
  cardAction: { position: 'absolute', right: 4, bottom: 3, width: 28, height: 28, borderRadius: 8,
    justifyContent: 'center', alignItems: 'center' },
  mark: { position: 'absolute', top: 8, right: 8 },
  selectBox: { minHeight: 44, minWidth: 56, justifyContent: 'center', alignItems: 'center' },
});
