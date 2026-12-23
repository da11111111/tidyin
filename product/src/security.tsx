import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Button, Image, KeyboardAvoidingView, Pressable, Text, TextInput, View } from 'react-native';
import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';

import { reportException } from './diagnostics';
import { useLabels } from './labels';
import { securityNative, type SecurityResult, type SecurityState } from './securityNative';
import { autoBiometric, type AskPasscode } from './lockFlows';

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

/** The system's own secure entry dialog: any characters, any length. */
export function usePasscodePrompt(): AskPasscode {
  const text = useLabels();
  return useCallback((title) => new Promise((resolve) => {
    Alert.prompt(title, undefined, [
      { text: text.cancel, style: 'cancel', onPress: () => resolve(null) },
      { text: 'OK', onPress: (value?: string) => resolve(value ?? '') },
    ], 'secure-text');
  }), [text]);
}
export function securityMessage(result: SecurityResult, text: ReturnType<typeof useLabels>) {
  return result === 'invalid' ? text.invalidPin : result === 'cooldown' ? text.pinCooldown
    : result === 'unavailable' ? text.securityError : '';
}

function LockScreen() {
  const { state, run, busy } = useSecurity();
  const { colors, dark } = useTheme();
  const text = useLabels();
  const [notice, setNotice] = useState('');
  const [passcode, setPasscode] = useState('');
  const biometric = state.biometric && state.biometricAvailable && !state.recoveryRequired;
  const faceId = biometric && !passcode;
  // Nothing is drawn while Face ID is being checked: the list takes a moment to arrive after
  // it passes, and the lock screen would show through in that moment.
  const [checking, setChecking] = useState(biometric);

  async function unlockBiometric() {
    setChecking(true);
    const result = await run((native) => native.unlockBiometric(text.biometricReason));
    setNotice(securityMessage(result, text));
    // Cancelled or refused: the form comes back, ready for the passcode.
    if (result !== 'ok') setChecking(false);
  }
  async function unlockPasscode() {
    if (!passcode) return;
    setPasscode('');
    setNotice(securityMessage(await run((native) => native.unlockPin(passcode)), text));
  }
  const prompt = useRef(unlockBiometric);
  useEffect(() => { prompt.current = unlockBiometric; });

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let subscription: { remove: () => void } | undefined;
    async function ready() {
      try {
        if (!securityNative || !await securityNative.securityScreenReady()) throw new Error('Lock screen not ready');
      } catch (error) {
        reportException('security', 'screenReady', error);
        if (active) { setChecking(false); timer = setTimeout(() => { void ready(); }, 1000); }
        return;
      }
      if (!active || !biometric) return;
      const onState = autoBiometric(() => { void prompt.current(); });
      subscription = AppState.addEventListener('change', onState);
      onState(AppState.currentState ?? 'unknown');
    }
    void ready();
    return () => { active = false; subscription?.remove(); if (timer) clearTimeout(timer); };
  }, [biometric]);

  if (checking) return <View testID="lock.checking" style={{ flex: 1, backgroundColor: colors.background }} />;

  return <KeyboardAvoidingView behavior="padding"
    style={{ flex: 1, justifyContent: 'center', padding: 28, gap: 18, backgroundColor: colors.background }}>
    <Image accessible={false}
      source={dark ? require('../assets/lock-mark-dark.png') : require('../assets/lock-mark-light.png')}
      style={{ width: 132, height: 132, alignSelf: 'center' }} />
    {state.recoveryRequired ? <Button title={text.recoverLock} disabled={busy} onPress={() => {
      void run((native) => native.recoverSecurity(text.recoverReason)).then((result) => setNotice(securityMessage(result, text)));
    }} /> : <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 12, backgroundColor: colors.card }}>
      <TextInput value={passcode} onChangeText={setPasscode} secureTextEntry autoFocus
        autoCapitalize="none" autoCorrect={false} returnKeyType="done" onSubmitEditing={() => { void unlockPasscode(); }}
        accessibilityLabel={text.pin} placeholder={text.pin} placeholderTextColor="#8E8E93" testID="lock.passcode"
        style={{ flex: 1, minHeight: 50, paddingLeft: 16, fontSize: 17, color: colors.text }} />
      <Pressable accessibilityRole="button" accessibilityLabel={faceId ? text.biometric : text.unlock}
        testID="lock.submit" disabled={busy || (!faceId && !passcode)}
        onPress={() => { void (faceId ? unlockBiometric() : unlockPasscode()); }}
        style={{ width: 50, height: 50, alignItems: 'center', justifyContent: 'center', opacity: faceId || passcode ? 1 : 0.3 }}>
        <SymbolView name={faceId ? 'faceid' : 'arrow.right.circle.fill'} size={28} tintColor={colors.text} />
      </Pressable>
    </View>}
    {!!notice && <Text accessibilityRole="alert" style={{ color: colors.text, textAlign: 'center' }}>{notice}</Text>}
  </KeyboardAvoidingView>;
}
