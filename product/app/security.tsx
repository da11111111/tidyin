import { ScreenBackButton } from '../src/ScreenBackButton';
import { useTheme } from 'expo-router/react-navigation';
import { ActionSheetIOS, ScrollView, Switch, Text, View } from 'react-native';
import { ActionButton as Button, ui } from '../src/ui';

import { useLabels } from '../src/labels';
import { biometricStep, changeStep, disableStep, enableStep, idleStep, type LockStep } from '../src/lockFlows';
import { securityMessage, usePasscodePrompt, useSecurity } from '../src/security';
import { type SecurityResult } from '../src/securityNative';
import { useStatusCard } from '../src/StatusCard';
import { combineStatus } from '../src/statusSummary';
import { useNotices } from '../src/useNotices';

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
    <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 12 }} style={{ backgroundColor: colors.background }}>
    <ScreenBackButton destination="/settings" label={text.settings} testID="security.back" />
    <View style={[ui.screenTitle, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]} {...status.header}>
      <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.security}</Text>
      {status.card}
    </View>
    {!state.enabled ? <Button title={text.enableLock} disabled={busy} onPress={() => { void execute(enableStep(ask, titles)); }} /> : <>
      <Button title={text.changePin} disabled={busy} onPress={() => { void execute(changeStep(ask, titles)); }} />
      <Button title={text.disableLock} disabled={busy} onPress={() => { void execute(disableStep(ask, titles)); }} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ color: colors.text }}>{text.allowBiometric}</Text>
        <Switch accessibilityLabel={text.allowBiometric} value={state.biometric}
          disabled={busy || (!state.biometric && !state.biometricAvailable)}
          onValueChange={(enabled) => { void execute(biometricStep(ask, titles, enabled)); }} />
      </View>
      <Button title={`${text.autoLock} · ${state.idleSeconds === 0 ? text.autoLockNever : state.idleSeconds === 60 ? text.oneMinute : state.idleSeconds === 900 ? text.fifteenMinutes : text.fiveMinutes}`} disabled={busy} onPress={() => {
        const seconds = [60, 300, 900, 0];
        ActionSheetIOS.showActionSheetWithOptions({
          options: [text.oneMinute, text.fiveMinutes, text.fifteenMinutes, text.autoLockNever, text.cancel],
          cancelButtonIndex: 4,
        }, (index) => {
          if (seconds[index] !== undefined) void execute(idleStep(ask, titles, seconds[index]));
        });
      }} />
    </>}
    </ScrollView>
    {status.panel}
  </View>;
}
