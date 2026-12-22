import { useState } from 'react';
import { ScreenBackButton } from '../src/ScreenBackButton';
import { useTheme } from 'expo-router/react-navigation';
import { ActionSheetIOS, ScrollView, Switch, Text, View } from 'react-native';
import { ActionButton as Button, ui } from '../src/ui';

import { useLabels } from '../src/labels';
import { PinInput, securityMessage, useSecurity } from '../src/security';
import { type SecurityResult } from '../src/securityNative';
import { validPin } from '../src/pinPolicy';

export default function SecuritySettings() {
  const { colors } = useTheme();
  const text = useLabels();
  const { state, busy, run } = useSecurity();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [notice, setNotice] = useState('');
  function reset() { setCurrent(''); setNext(''); setConfirm(''); }
  function validateNew() {
    if (!validPin(next)) { setNotice(text.pinHint); return false; }
    if (next !== confirm) { setNotice(text.invalidPin); return false; }
    return true;
  }
  async function execute(action: Parameters<typeof run>[0]) {
    const result: SecurityResult = await run(action);
    reset();
    setNotice(result === 'ok' ? text.securitySaved : securityMessage(result, text));
  }
  return <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 12 }} style={{ backgroundColor: colors.background }}>
    <ScreenBackButton destination="/settings" label={text.settings} testID="security.back" />
    <View style={ui.screenTitle}>
      <Text accessibilityRole="header" style={[ui.heading, { color: colors.text }]}>{text.security}</Text>
    </View>
    <Text style={{ color: colors.text }}>{text.pinHint}</Text>
    {state.enabled && <PinInput label={text.currentPin} value={current} onChange={setCurrent} />}
    <PinInput label={text.newPin} value={next} onChange={setNext} />
    <PinInput label={text.confirmPin} value={confirm} onChange={setConfirm} />
    {!state.enabled ? <Button title={text.enableLock} disabled={busy} onPress={() => {
      if (validateNew()) void execute((native) => native.createPin(next));
    }} /> : <>
      <Button title={text.changePin} disabled={busy} onPress={() => {
        if (!validPin(current)) { setNotice(text.pinHint); return; }
        if (validateNew()) void execute((native) => native.changePin(current, next));
      }} />
      <Button title={text.disableLock} disabled={busy} onPress={() => {
        if (!validPin(current)) { setNotice(text.pinHint); return; }
        void execute((native) => native.disablePin(current));
      }} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ color: colors.text }}>{text.biometric}</Text>
        <Switch accessibilityLabel={text.biometric} value={state.biometric}
          disabled={busy || (!state.biometric && !state.biometricAvailable)} onValueChange={(enabled) => {
            if (!validPin(current)) { setNotice(text.pinHint); return; }
            void execute((native) => native.setBiometric(enabled, current));
          }} />
      </View>
      <Button title={`${text.autoLock} · ${state.idleSeconds === 60 ? text.oneMinute : state.idleSeconds === 900 ? text.fifteenMinutes : text.fiveMinutes}`} disabled={busy} onPress={() => {
        if (!validPin(current)) { setNotice(text.pinHint); return; }
        const seconds = [60, 300, 900];
        ActionSheetIOS.showActionSheetWithOptions({
          options: [text.oneMinute, text.fiveMinutes, text.fifteenMinutes, text.cancel],
          cancelButtonIndex: 3,
        }, (index) => {
          if (seconds[index]) void execute((native) => native.setIdle(seconds[index], current));
        });
      }} />
    </>}
    {!!notice && <Text accessibilityRole="alert" style={{ color: colors.text }}>{notice}</Text>}
  </ScrollView>;
}
