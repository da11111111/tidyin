import { SymbolView } from 'expo-symbols';
import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Button, Text, TextInput, View } from 'react-native';
import { useTheme } from 'expo-router/react-navigation';

import { reportException } from './diagnostics';
import { useLabels } from './labels';
import { securityNative, type SecurityResult, type SecurityState } from './securityNative';
import { validPin } from './pinPolicy';
import { ui } from './ui';

type Action = (native: NonNullable<typeof securityNative>) => Promise<SecurityResult>;
type SecurityContextValue = { state: SecurityState; run: (action: Action) => Promise<SecurityResult>; busy: boolean };
const SecurityContext = createContext<SecurityContextValue | null>(null);
export function useSecurity() {
  const context = useContext(SecurityContext);
  if (!context) throw new Error('Security context is missing');
  return context;
}

export function SecurityProvider({ children }: PropsWithChildren) {
  const text = useLabels();
  const [state, setState] = useState<SecurityState | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  useEffect(() => {
    let active = true;
    const subscription = securityNative?.addListener('onSecurityLock', () => {
      if (active) setState((previous) => previous && { ...previous, locked: true });
    });
    void (async () => {
      if (!securityNative) throw new Error('Security module unavailable');
      const next = await securityNative.startSecurity();
      if (active) { setState(next); setFailed(false); }
    })().catch((error) => {
      reportException('security', 'start', error);
      if (active) { setState(null); setFailed(true); }
    });
    return () => { active = false; subscription?.remove(); };
  }, [attempt]);

  const run = useCallback(async (action: Action): Promise<SecurityResult> => {
    if (!securityNative || working.current) return 'unavailable';
    working.current = true; setBusy(true);
    try {
      const result = await action(securityNative);
      // A background transition may have locked the app while authentication ran.
      const next = await securityNative.startSecurity();
      setState(next);
      return result;
    } catch (error) {
      reportException('security', 'operation', error);
      setState(null); setFailed(true);
      return 'unavailable';
    } finally { working.current = false; setBusy(false); }
  }, []);
  if (!state) return <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 12 }}>
    {failed ? <><Text accessibilityRole="alert">{text.securityError}</Text>
      <Button title={text.retry} onPress={() => { setFailed(false); setAttempt((n) => n + 1); }} /></> : <ActivityIndicator />}
  </View>;
  return <SecurityContext.Provider value={{ state, run, busy }}>
    {state.locked ? <LockScreen /> : <ActivityBoundary>{children}</ActivityBoundary>}
  </SecurityContext.Provider>;
}

function ActivityBoundary({ children }: PropsWithChildren) {
  const { state } = useSecurity();
  const last = useRef(0);
  return <View style={{ flex: 1 }} onTouchStart={() => {
    const now = Date.now();
    if (!state.enabled || Math.abs(now - last.current) < 1000) return;
    last.current = now;
    void securityNative?.securityActivity().catch((error) => reportException('security', 'activity', error));
  }}>{children}</View>;
}

export function PinInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const { colors } = useTheme();
  return <TextInput accessibilityLabel={label} placeholder={label} value={value} onChangeText={(input) => onChange(input.replace(/[^0-9]/g, ''))}
    secureTextEntry keyboardType="number-pad" maxLength={12} autoCapitalize="none" autoCorrect={false}
    style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 16, minHeight: 54, color: colors.text, backgroundColor: colors.card, fontSize: 18 }} />;
}
export function securityMessage(result: SecurityResult, text: ReturnType<typeof useLabels>) {
  return result === 'invalid' ? text.invalidPin : result === 'cooldown' ? text.pinCooldown
    : result === 'unavailable' ? text.securityError : '';
}

function LockScreen() {
  const { state, run, busy } = useSecurity();
  const { colors } = useTheme();
  const text = useLabels();
  const [pin, setPin] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function ready() {
      try {
        if (!securityNative || !await securityNative.securityScreenReady()) throw new Error('Lock screen not ready');
      } catch (error) {
        reportException('security', 'screenReady', error);
        if (active) timer = setTimeout(() => { void ready(); }, 1000);
      }
    }
    void ready();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, []);
  async function unlock(biometric: boolean) {
    if (!biometric && !validPin(pin)) { setNotice(text.pinHint); return; }
    const result = await run((native) => biometric ? native.unlockBiometric(text.biometricReason) : native.unlockPin(pin));
    setPin('');
    setNotice(securityMessage(result, text));
  }
  return <View style={{ flex: 1, justifyContent: 'center', padding: 28, gap: 18, backgroundColor: colors.background }}>
    <View style={{ alignItems: 'center', gap: 14, marginBottom: 12 }}>
      <View style={{ width: 76, height: 76, borderRadius: 24, backgroundColor: colors.card,
        alignItems: 'center', justifyContent: 'center' }}>
        <SymbolView name="lock.fill" size={30} tintColor={colors.primary} />
      </View>
      <Text accessibilityRole="header" style={[ui.heading, { color: colors.text, textAlign: 'center' }]}>{text.security}</Text>
    </View>
    {state.recoveryRequired ? <Button title={text.recoverLock} disabled={busy} onPress={() => {
      void run((native) => native.recoverSecurity(text.recoverReason)).then((result) => setNotice(securityMessage(result, text)));
    }} /> : <>
      <PinInput label={text.pin} value={pin} onChange={setPin} />
      <Button title={text.unlock} disabled={busy} onPress={() => { void unlock(false); }} />
    </>}
    {state.biometric && state.biometricAvailable && <Button title={text.biometric} disabled={busy}
      onPress={() => { void unlock(true); }} />}
    {!!notice && <Text accessibilityRole="alert" style={{ color: colors.text }}>{notice}</Text>}
  </View>;
}
