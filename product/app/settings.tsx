import { reportException } from '../src/diagnostics.ts';
import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { useSQLiteContext } from 'expo-sqlite';
import { ActionSheetIOS, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { useAppearance } from '../src/appearance';
import { saveSetting, themePreferences } from '../src/database';
import { useLanguage } from '../src/language';
import { useMonetization } from '../src/monetization';
import { useLabels } from '../src/labels';
import { languages } from '../src/localization';
import { historyLimits, limitHistory, playbackSwitches, readPlaybackSettings } from '../src/playbackSettings';
import { clearDiagnostics, exportDiagnostics } from '../src/rootFiles';
import { ActionButton as Button, SettingsGroup, SettingsRow, ui } from '../src/ui';
import { checkBackup, type BackupCheck } from '../src/backupCheck';

export default function Screen() {
  const text = useLabels();
  const { language, pending: languagePending, failed: languageFailed, update: updateLanguage } = useLanguage();
  const { colors } = useTheme();
  const { preference, pending, failed, update } = useAppearance();
  const db = useSQLiteContext();
  const router = useRouter();
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof readPlaybackSettings>>>();
  const [playbackError, setPlaybackError] = useState(false);
  const [logError, setLogError] = useState(false);
  const [logEmpty, setLogEmpty] = useState(false);
  const [backupResult, setBackupResult] = useState<BackupCheck | 'failed'>();
  const [checkingBackup, setCheckingBackup] = useState(false);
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
  useEffect(() => {
    let active = true;
    void readPlaybackSettings(db).then((next) => { if (active) setSettings(next); })
      .catch((error) => { reportException('settings', 'load', error); if (active) setPlaybackError(true); });
    return () => { active = false; };
  }, [db]);

  function setHistoryLimit() {
    ActionSheetIOS.showActionSheetWithOptions({
      options: [...historyLimits.map(String), text.cancel], cancelButtonIndex: historyLimits.length,
    }, (choice) => {
      const limit = historyLimits[choice];
      if (!limit) return;
      void db.withExclusiveTransactionAsync(async (tx) => {
        await saveSetting(tx, 'historyLimit', limit);
        await limitHistory(tx, limit);
      }).then(() => setSettings((previous) => previous && { ...previous, historyLimit: limit }))
        .catch((error) => { reportException('settings', 'historyLimit', error); return setPlaybackError(true); });
    });
  }

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.content}
    >
      <Text accessibilityRole="header" testID="screen.settings" style={[styles.heading, { color: colors.text }]}>
        {text.settings}
      </Text>
      <Text style={[ui.section, { color: colors.text }]}>{text.appearance}</Text>
      <View style={styles.options}>{themePreferences.map((choice) => {
        const selected = preference === choice;
        return (
          <Pressable
            key={choice}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, disabled: pending }}
            testID={`theme.option.${choice}${selected ? '.selected' : ''}`}
            disabled={pending}
            onPress={() => { void update(choice); }}
            style={[styles.option, { borderColor: selected ? colors.primary : colors.border }]}
          >
            <Text style={{ color: colors.text }}>{text[choice]}</Text>
            {selected && <Text style={{ color: colors.primary }}>✓</Text>}
          </Pressable>
        );
      })}</View>
      {failed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.saveError}</Text>}
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{text.language}</Text>
      <View style={styles.options}>{languages.map((choice) => (
        <Pressable key={choice} accessibilityRole="radio"
          accessibilityState={{ checked: language === choice, disabled: languagePending }}
          testID={`language.option.${choice}${language === choice ? '.selected' : ''}`}
          disabled={languagePending} onPress={() => { void updateLanguage(choice); }}
          style={[styles.option, { borderColor: language === choice ? colors.primary : colors.border }]}>
          <Text style={{ color: colors.text }}>{choice === 'ja' ? text.japanese : text.english}</Text>
          {language === choice && <Text style={{ color: colors.primary }}>✓</Text>}
        </Pressable>
      ))}</View>
      {languageFailed && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.saveError}</Text>}
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{text.playbackSettings}</Text>
      {settings && playbackSwitches.map((key) => (
        <View key={key} style={styles.switchRow}>
          <Text style={{ color: colors.text }}>{text[key]}</Text>
          <Switch accessibilityLabel={text[key]} value={settings[key]} onValueChange={(value) => {
            void saveSetting(db, key, value)
              .then(() => setSettings((previous) => previous && { ...previous, [key]: value }))
              .catch((error) => { reportException('settings', 'playback', error); return setPlaybackError(true); });
          }} />
        </View>
      ))}
      {settings && <Button title={`${text.historyLimit} ${settings.historyLimit}`} onPress={setHistoryLimit} />}
      {playbackError && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.saveError}</Text>}
      <SettingsGroup>
        <SettingsRow symbol="folder" title={text.chooseFolder} onPress={() => router.navigate({ pathname: '/', params: { chooseRoot: '1' } })} />
        <SettingsRow symbol="lock" title={text.security} testID="settings.security" onPress={() => router.push('/security')} />
        <SettingsRow symbol="internaldrive" title={text.storage} testID="settings.storage" onPress={() => router.push('/storage')} />
        <SettingsRow symbol="trash" title={text.trash} testID="settings.trash" onPress={() => router.push('/trash')} />
      </SettingsGroup>
      <Text style={[ui.section, { color: colors.text }]}>{text.removeAds}</Text>
      <SettingsGroup>
        {monetization.state.paid ? <Text style={{ padding: 14, color: colors.text }}>{text.adsRemoved}</Text> :
          <SettingsRow symbol="shield" title={text.removeAds} detail={monetization.state.price || undefined}
            onPress={() => { if (!monetization.busy) void purchase(false); }} />}
        <SettingsRow symbol="arrow.clockwise" title={text.restorePurchases}
          onPress={() => { if (!monetization.busy) void purchase(true); }} />
        {monetization.state.privacyRequired && <SettingsRow symbol="hand.raised" title={text.adPrivacy}
          onPress={() => { void monetization.privacy().then((ok) => { if (!ok) setPurchaseNotice(text.adReportUnavailable); }); }} />}
        {monetization.state.canReport && <SettingsRow symbol="exclamationmark.bubble" title={text.reportAd} onPress={reportAd} />}
      </SettingsGroup>
      {!!purchaseNotice && <Text accessibilityRole="alert" style={{ color: colors.text }}>{purchaseNotice}</Text>}
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>{text.log}</Text>
      <Button title={text.exportLog} onPress={() => {
        setLogError(false); setLogEmpty(false);
        void exportDiagnostics().then((status) => {
          if (status === 'failed') setLogError(true);
          if (status === 'empty') setLogEmpty(true);
        }).catch((error) => { reportException('settings', 'exportLog', error); setLogError(true); });
      }} />
      <Button title={text.clearLog} onPress={() => Alert.alert(text.clearLog, text.confirmClearLog, [
        { text: text.cancel, style: 'cancel' },
        { text: text.clearLog, style: 'destructive', onPress: () => {
          setLogError(false); setLogEmpty(false);
          void clearDiagnostics().then((ok) => { if (!ok) setLogError(true); })
            .catch((error) => { reportException('settings', 'clearLog', error); setLogError(true); });
        } },
      ])} />
      {logError && <Text accessibilityRole="alert" style={{ color: colors.text }}>{text.logError}</Text>}
      {logEmpty && <Text style={{ color: colors.text }}>{text.logEmpty}</Text>}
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
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 12 },
  heading: { fontSize: 24, fontWeight: '600' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  option: {
    minHeight: 44, padding: 10, borderWidth: 1, borderRadius: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
});
