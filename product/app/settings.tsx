import { useStorage } from '../src/storage';
import { reportException } from '../src/diagnostics.ts';
import { beginFolderSelectionMeasurement, cancelFolderSelectionMeasurement } from '../src/folderSelectionPerformance';
import { openFolder, pickFolder } from '../src/selectFolder';
import { handoffPartialSelection } from '../src/selectionListing';
import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { ActionSheetIOS, Alert, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { appLinks } from '../src/appInfo';
import { LinkNoticeModal } from '../src/LinkNoticeModal';
import { formatBytes } from '../src/storageFormat';

import { useAppearance } from '../src/appearance';
import { themePreferences } from '../src/database';
import { useLanguage } from '../src/language';
import { adTrigger, useMonetization } from '../src/monetization';
import { useLabels } from '../src/labels';
import { languages } from '../src/localization';
import { activeRootId, clearDiagnostics, exportDiagnostics, selectRoot, storageStats, watchDirectoryProgress } from '../src/rootFiles';
import { optimizeSelectedDirectory, reuseSelectedDirectory } from '../src/optimizeSelectedDirectory';
import { FolderOptimizationModal, type OptimizationProgress } from '../src/FolderOptimizationModal';
import { ActionButton as Button, SettingsGroup, SettingsRow, ui } from '../src/ui';
import { checkBackup, type BackupCheck } from '../src/backupCheck';
import { sendDevelopmentDiagnostics } from '../src/sendDevelopmentDiagnostics';
import { statusDemo } from '../src/statusDemo';
import { useSQLiteContext } from 'expo-sqlite';
import { trashBytes } from '../src/trash';

export default function Screen() {
  const text = useLabels();
  const { language, pending: languagePending, failed: languageFailed, update: updateLanguage } = useLanguage();
  const { colors } = useTheme();
  const { preference, pending, failed, update } = useAppearance();
  const db = useSQLiteContext();
  const router = useRouter();
  const [folderName, setFolderName] = useState('');
  const [linkNotice, setLinkNotice] = useState<{ title: string; address: string } | null>(null);
  const [logError, setLogError] = useState(false);
  const [logEmpty, setLogEmpty] = useState(false);
  const [logSent, setLogSent] = useState<'sent' | 'partial' | null>(null);
  const [logBusy, setLogBusy] = useState(false);
  const [folderError, setFolderError] = useState(false);
  const [optimization, setOptimization] = useState<OptimizationProgress | null>(null);
  const [optimizationCancellable, setOptimizationCancellable] = useState(false);
  const selectingFolder = useRef(false);
  const folderRequest = useRef<AbortController | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    void (async () => {
      const root = await activeRootId();
      const row = root ? await db.getFirstAsync<{ label: string }>('SELECT label FROM roots WHERE id = ?;', root) : null;
      if (active) setFolderName(row?.label ?? '');
    })().catch((error) => { reportException('settings', 'folderName', error); });
    return () => { active = false; };
  }, [db]));
  useFocusEffect(useCallback(() => () => {
    folderRequest.current?.abort();
    folderRequest.current = null;
    selectingFolder.current = false;
  }, []));
  const [backupResult, setBackupResult] = useState<BackupCheck | 'failed'>();
  const [checkingBackup, setCheckingBackup] = useState(false);
  const storage = useStorage();
  const [cacheBytes, setCacheBytes] = useState<number>();
  const readCacheBytes = useCallback(() => {
    void storageStats().then((stats) => setCacheBytes(stats?.cache))
      .catch((error) => { reportException('settings', 'cacheSize', error); });
  }, []);
  useFocusEffect(readCacheBytes);
  const [trashSize, setTrashSize] = useState<number>();
  useFocusEffect(useCallback(() => {
    void activeRootId().then(async (root) => setTrashSize(root ? await trashBytes(db, root) : undefined))
      .catch((error) => { reportException('settings', 'trashSize', error); });
  }, [db]));
  const monetization = useMonetization();
  const [purchaseNotice, setPurchaseNotice] = useState('');
  async function purchase(restore: boolean) {
    const result = await (restore ? monetization.restore() : monetization.purchase());
    setPurchaseNotice(result === 'owned' ? text.adsRemoved : result === 'pending' ? text.purchasePending
      : result === 'none' ? text.purchaseNone : result === 'unverified' ? text.purchaseUnverified
        : result === 'cancelled' ? '' : text.purchaseUnavailable);
  }
  function reportAd() {
    const reasons = [text.adInappropriate, text.adMisleading, text.adOther];
    ActionSheetIOS.showActionSheetWithOptions({
      title: text.reportAd, options: [...reasons, text.cancel], cancelButtonIndex: reasons.length,
    }, (index) => {
      if (reasons[index]) void monetization.report(reasons[index], text.reportAd).then((ok) => {
        if (!ok) setPurchaseNotice(text.adReportUnavailable);
      });
    });
  }
  function choose<T>(choices: readonly T[], current: T, label: (choice: T) => string, select: (choice: T) => Promise<void>) {
    ActionSheetIOS.showActionSheetWithOptions({
      options: [...choices.map(label), text.cancel],
      cancelButtonIndex: choices.length,
    }, (index) => {
      const choice = choices[index];
      if (choice !== undefined && choice !== current) void select(choice);
    });
  }
  function openLink(title: string, address: string) {
    if (!address) { Alert.alert(title, text.comingSoon); return; }
    setLinkNotice({ title, address });
  }
  function followLink() {
    const address = linkNotice?.address;
    setLinkNotice(null);
    if (address) void Linking.openURL(address).catch((error) => { reportException('settings', 'openLink', error); });
  }
  const languageLabel = (choice: typeof languages[number]) => choice === 'ja' ? text.japanese : text.english;

  async function chooseFolder() {
    if (selectingFolder.current) return;
    selectingFolder.current = true;
    setOptimizationCancellable(false);
    const request = new AbortController();
    folderRequest.current = request;
    setFolderError(false);
    let selectionWaiting = true;
    const progress = watchDirectoryProgress((event) => {
      if (request.signal.aborted) return;
      if (event.stage === 'select' && selectionWaiting) { beginFolderSelectionMeasurement(); setOptimization({}); }
      if (event.stage === 'read' && event.request === 'settings' && event.total !== undefined && event.completed !== undefined) {
        setOptimization({ completed: event.completed, total: event.total });
      }
    });
    try {
      const choice = await pickFolder({ activeRoot: activeRootId, select: selectRoot }, () => { selectionWaiting = false; });
      if (!choice) return;
      const { previous, root } = choice;
      if (!root) { cancelFolderSelectionMeasurement(); setFolderError(true); return; }
      if (request.signal.aborted) return;
      setOptimizationCancellable(true);
      setOptimization({});
      const { root: result, complete, returned } = await openFolder(previous, root, {
        reuse: (next) => reuseSelectedDirectory(db, next, request.signal),
        organize: (next) => optimizeSelectedDirectory(db, next, { progressId: 'settings', signal: request.signal }),
        advertise: () => adTrigger('organize'),
      });
      if (request.signal.aborted) return;
      if (result.listing.status !== 'complete' || (!result.indexed && !result.listing.partial)) {
        cancelFolderSelectionMeasurement(); setFolderError(true); return;
      }
      handoffPartialSelection(result.listing);
      router.navigate({ pathname: '/', params: { rootChanged: '1', ...(returned ? { savedFolder: '1' } : {}), ...(!complete ? { optimizationIncomplete: '1' } : {}) } });
    } catch (error) {
      cancelFolderSelectionMeasurement();
      if (request.signal.aborted) return;
      reportException('settings', 'selectRoot', error);
      setFolderError(true);
    } finally {
      progress?.remove();
      if (folderRequest.current === request) {
        folderRequest.current = null;
        if (!request.signal.aborted) setOptimization(null);
        selectingFolder.current = false;
      }
    }
  }

  function cancelOptimization() {
    cancelFolderSelectionMeasurement();
    folderRequest.current?.abort();
    folderRequest.current = null;
    selectingFolder.current = false;
    setOptimization(null);
  }

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.content}
    >
      <FolderOptimizationModal progress={optimization} title={text.optimizingFolder} checking={text.checkingFolder}
        cancelLabel={text.cancel} onCancel={optimizationCancellable ? cancelOptimization : undefined} />
      <LinkNoticeModal visible={linkNotice !== null} title={linkNotice?.title ?? ''}
        before={text.linkNoticeBefore.replace('{name}', linkNotice?.title ?? '')} link={text.linkNoticeLink}
        after={text.linkNoticeAfter} closeLabel={text.close} onOpen={followLink} onClose={() => setLinkNotice(null)} />
      <View style={ui.screenTitle}>
        <Text accessibilityRole="header" testID="screen.settings" style={[ui.heading, { color: colors.text }]}>{text.settings}</Text>
      </View>
      <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.managedFolder}</Text>
      <SettingsGroup>
        <SettingsRow symbol="folder" title={folderName || text.chooseFolder} testID="settings.folder"
          onPress={() => { void chooseFolder(); }} />
      </SettingsGroup>
      {folderError && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.folderUnavailable}</Text>}
      <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.general}</Text>
      <SettingsGroup>
        <SettingsRow symbol="globe" title={text.language} detail={languageLabel(language)} testID="settings.language"
          onPress={() => { if (!languagePending) choose(languages, language, languageLabel, updateLanguage); }} />
        <SettingsRow symbol="paintbrush" title={text.appearance} detail={text[preference]} testID="settings.appearance"
          onPress={() => { if (!pending) choose(themePreferences, preference, (choice) => text[choice], update); }} />
        <SettingsRow symbol="play.rectangle" title={text.playbackSettings} testID="settings.playback" onPress={() => router.push('/playback')} />
        <SettingsRow image={require('../assets/broom.png')} title={text.cache} testID="settings.clear-cache"
          detail={cacheBytes === undefined ? undefined : formatBytes(cacheBytes, language)}
          onPress={() => {
            if (!storage.ready || storage.pending) return;
            Alert.alert(text.confirmClearCacheTitle, text.confirmClearCache, [
              { text: text.cancel, style: 'cancel' },
              { text: text.clearCacheConfirm, style: 'destructive', onPress: () => { void storage.clear().then(readCacheBytes); } },
            ]);
          }} />
        <SettingsRow symbol="lock" title={text.security} testID="settings.security" onPress={() => router.push('/security')} />
        <SettingsRow symbol="trash" title={text.trash} testID="settings.trash"
          detail={trashSize === undefined ? undefined : formatBytes(trashSize, language)} onPress={() => router.push('/trash')} />
      </SettingsGroup>
      {failed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.saveError}</Text>}
      {languageFailed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.saveError}</Text>}
      {storage.failed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.storageError}</Text>}
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.ads}</Text>
        <Text style={{ color: colors.text, fontSize: 12, opacity: 0.7, flexShrink: 1, textAlign: 'right' }}>{language === 'ja'
          ? '1日1回広告が表示されます　ごめんねorz'
          : 'An ad is shown once a day. Sorry orz'}</Text>
      </View>
      <SettingsGroup>
        {monetization.state.paid ? <Text style={{ padding: 14, color: colors.text }}>{text.adsRemoved}</Text> :
          <SettingsRow symbol="shield" title={text.removeAds} detail={monetization.state.price || undefined}
            onPress={() => { if (!monetization.busy) void purchase(false); }} />}
        <SettingsRow symbol="arrow.clockwise" title={text.restorePurchases}
          onPress={() => { if (!monetization.busy) void purchase(true); }} />
        {monetization.state.privacyRequired && <SettingsRow symbol="hand.raised" title={text.adPrivacy}
          onPress={() => { void monetization.privacy().then((ok) => { if (!ok) setPurchaseNotice(text.adReportUnavailable); }); }} />}
        {monetization.state.adsTest && <SettingsRow symbol="arrow.counterclockwise" title={text.resetTestAd}
          testID="settings.reset-test-ad" onPress={() => {
            void monetization.resetAdDay().then((done) => { if (done) Alert.alert(text.resetTestAdDone); });
          }} />}
        {monetization.state.canReport && <SettingsRow symbol="exclamationmark.bubble" title={text.reportAd} onPress={reportAd} />}
      </SettingsGroup>
      {!!purchaseNotice && <Text accessibilityRole="alert" style={{ color: colors.text }}>{purchaseNotice}</Text>}
      <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.appInfo}</Text>
      <SettingsGroup>
        <Text testID="settings.version" style={{ padding: 14, color: colors.text }}>
          {text.version} {Constants.expoConfig?.version ?? ''}
        </Text>
        <SettingsRow symbol="hand.raised" title={text.privacyPolicy} testID="settings.privacy"
          onPress={() => openLink(text.privacyPolicy, appLinks.privacy)} />
        <SettingsRow symbol="doc.text" title={text.termsOfUse} testID="settings.terms"
          onPress={() => openLink(text.termsOfUse, appLinks.terms)} />
        <SettingsRow symbol="yensign.circle" title={text.commerceNotice} testID="settings.commerce-notice"
          onPress={() => router.push('/commerce-notice')} />
        <SettingsRow symbol="envelope" title={text.contactUs} testID="settings.contact"
          onPress={() => router.push('/contact')} />
      </SettingsGroup>
      {__DEV__ && <>
        <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>
          {language === 'ja' ? 'ステータスカードの確認' : 'Status card trial'}
        </Text>
        {(['done', 'failed'] as const).map((outcome) => <Button key={outcome}
          title={outcome === 'done' ? (language === 'ja' ? '成功を表示' : 'Show success') : (language === 'ja' ? '失敗を表示' : 'Show failure')}
          onPress={() => {
            statusDemo.start(outcome, language === 'ja'
              ? { running: '取り込み中', done: '完了しました', failed: '失敗（確認用）', detail: '表示の確認用です。ファイルは変わりません。' }
              : { running: 'Importing', done: 'Done', failed: 'Failed (trial)', detail: 'For display only. No files change.' });
            router.navigate('/');
          }} />)}
        <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.log}</Text>
          <Button title={text.exportLog} disabled={logBusy} onPress={() => {
            setLogError(false); setLogEmpty(false); setLogSent(null); setLogBusy(true);
            void sendDevelopmentDiagnostics().then(async (sent) => {
              if (sent === 'sent' || sent === 'partial') { setLogSent(sent); return; }
              if (sent === 'failed') { setLogError(true); return; }
              if (sent === 'empty') { setLogEmpty(true); return; }
              const status = await exportDiagnostics();
            if (status === 'failed') setLogError(true);
            if (status === 'empty') setLogEmpty(true);
            }).catch((error) => { reportException('settings', 'exportLog', error); setLogError(true); })
              .finally(() => setLogBusy(false));
        }} />
          {__DEV__ && <Button title={language === 'ja' ? 'ログファイルを共有' : 'Share log file'} disabled={logBusy} onPress={() => {
            setLogError(false); setLogEmpty(false); setLogSent(null); setLogBusy(true);
            void exportDiagnostics().then((status) => {
              if (status === 'failed') setLogError(true);
              if (status === 'empty') setLogEmpty(true);
            }).catch((error) => { reportException('settings', 'shareLog', error); setLogError(true); })
              .finally(() => setLogBusy(false));
          }} />}
          <Button title={text.clearLog} disabled={logBusy} onPress={() => Alert.alert(text.clearLog, text.confirmClearLog, [
          { text: text.cancel, style: 'cancel' },
          { text: text.clearLog, style: 'destructive', onPress: () => {
              setLogError(false); setLogEmpty(false); setLogSent(null);
            void clearDiagnostics().then((ok) => { if (!ok) setLogError(true); })
              .catch((error) => { reportException('settings', 'clearLog', error); setLogError(true); });
          } },
        ])} />
        {logError && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.logError}</Text>}
        {logEmpty && <Text style={{ color: colors.text }}>{text.logEmpty}</Text>}
          {logSent && <Text accessibilityRole="alert" style={{ color: colors.text }}>{language === 'ja'
            ? (logSent === 'sent' ? '開発サーバーにログを送信しました。' : '開発サーバーに今回のJavaScriptログを送信しました。')
            : (logSent === 'sent' ? 'Logs sent to the development server.' : 'JavaScript logs from this session sent to the development server.')}</Text>}
        <Button title={text.checkBackup} disabled={checkingBackup} onPress={() => {
          setCheckingBackup(true); setBackupResult(undefined);
          void checkBackup(db).then(setBackupResult)
            .catch((error) => { reportException('backup', 'check', error); setBackupResult('failed'); })
            .finally(() => setCheckingBackup(false));
        }} />
        {backupResult && <Text accessibilityRole="alert" style={{ color: colors.text }}>
          {backupResult === 'passed' ? text.backupPassed : backupResult === 'policyUnknown' ? text.backupPolicyUnknown
            : backupResult === 'policyExcluded' ? text.backupExcluded : text.backupFailed}
        </Text>}
      </>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 12 },
});
