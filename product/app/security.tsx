import { ScreenBackButton } from '../src/ScreenBackButton';
import { useTheme } from 'expo-router/react-navigation';
import { ActionSheetIOS, ScrollView, Text, View } from 'react-native';
import { SettingsGroup, SettingsRow, SwitchRow, ui, HeaderLine } from '../src/ui';

import { useLabels } from '../src/labels';
import { biometricStep, changeStep, disableStep, enableStep, idleStep, type LockStep } from '../src/lockFlows';
import { securityMessage, usePasscodePrompt, useSecurity } from '../src/security';
import { type SecurityResult } from '../src/securityNative';
import { useStatusCard } from '../src/StatusCard';
import { combineStatus } from '../src/statusSummary';
import { useNotices } from '../src/useNotices';
import { libraryStyles } from '../src/libraryStyles';

export default function SecuritySettings() {
  const { colors } = useTheme();
  const text = useLabels();
  const { state, busy, run } = useSecurity();
  const ask = usePasscodePrompt();
  const notices = useNotices(text);
  const status = useStatusCard(combineStatus(undefined, notices.failures, notices.succeeded, text.backgroundOrganized), text);
  const titles = { current: text.currentPin, next: text.newPin, confirm: text.confirmPin };
  async function execute(input: Promise<LockStep>) {
    notices.clear();
    const step = await input;
    if (step === 'cancelled') return;
    if (step === 'mismatch') { notices.setNotice(text.invalidPin); return; }
    const result: SecurityResult = await run(step);
    if (result === 'ok') notices.succeed();
    else notices.setNotice(securityMessage(result, text));
  }
  return <View style={{ flex: 1, backgroundColor: colors.background }}>
    <View style={ui.screenTop}>
      <View style={libraryStyles.noticeHeader} {...status.header}>
        <HeaderLine />
        <ScreenBackButton destination="/settings" label={text.settings} testID="security.back" />
        <Text accessibilityRole="header" style={[ui.heading, { flex: 1, color: colors.text }]}>{text.security}</Text>
        {status.card}
      </View>
    </View>
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: 12 }} style={{ backgroundColor: colors.background }}>
    <SettingsGroup>
      <SwitchRow title={text.enableLock} value={state.enabled} disabled={busy}
        onChange={(enabled) => { void execute(enabled ? enableStep(ask, titles) : disableStep(ask, titles)); }} />
      {state.enabled && <SwitchRow title={text.allowBiometric} value={state.biometric}
        disabled={busy || (!state.biometric && !state.biometricAvailable)}
        onChange={(enabled) => { void execute(biometricStep(ask, titles, enabled)); }} />}
    </SettingsGroup>
    {state.enabled && <SettingsGroup>
      <SettingsRow title={text.changePin} onPress={() => { if (!busy) void execute(changeStep(ask, titles)); }} />
      <SettingsRow title={text.autoLock} detail={state.idleSeconds === 0 ? text.autoLockNever : state.idleSeconds === 60 ? text.oneMinute : state.idleSeconds === 900 ? text.fifteenMinutes : text.fiveMinutes} onPress={() => {
        if (busy) return;
        const seconds = [60, 300, 900, 0];
        ActionSheetIOS.showActionSheetWithOptions({
          options: [text.oneMinute, text.fiveMinutes, text.fifteenMinutes, text.autoLockNever, text.cancel],
          cancelButtonIndex: 4,
        }, (index) => {
          if (seconds[index] !== undefined) void execute(idleStep(ask, titles, seconds[index]));
        });
      }} />
    </SettingsGroup>}
    </ScrollView>
    {status.panel}
  </View>;
}
