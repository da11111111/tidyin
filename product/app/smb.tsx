import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { reportException } from '../src/diagnostics.ts';
import { FolderOptimizationModal } from '../src/FolderOptimizationModal';
import { useLabels } from '../src/labels';
import { manageShare, smbCancel, smbFolders, smbShares, watchDirectoryProgress, type ConnectStep, type SmbAnswer } from '../src/rootFiles';
import { smbFailureText, stepLabels } from '../src/smbText';
import { ActionButton, SettingsGroup, SettingsRow, SwitchRow, ui } from '../src/ui';
import { useManagedFolderSwitch } from '../src/useManagedFolderSwitch';

type Step = { at: 'form' } | { at: 'shares'; names: string[] } | { at: 'folders'; share: string; path: string; names: string[] };

export default function SmbScreen() {
  const { colors } = useTheme();
  const text = useLabels();
  const router = useRouter();
  const folder = useManagedFolderSwitch();
  const params = useLocalSearchParams<{ server?: string; user?: string; share?: string; path?: string }>();
  const [server, setServer] = useState('smb://');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [guest, setGuest] = useState(false);
  const [remember, setRemember] = useState(true);
  const [step, setStep] = useState<Step>({ at: 'form' });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ reason: string; code: string; step?: string } | null>(null);
  // Set while the connect button's request is running: the window shows how far it has come.
  const [connecting, setConnecting] = useState<ConnectStep | null>(null);
  // Only the latest request may change the screen.
  const latest = useRef(0);
  // Going back to the list of shares shows what was received, without connecting again.
  const shares = useRef<string[]>([]);
  const { clearFailure } = folder;

  useFocusEffect(useCallback(() => {
    setServer(`smb://${params.server ?? ''}`);
    setUser(params.user ?? '');
    setGuest(params.server !== undefined && !params.user);
    setPassword('');
    setStep({ at: 'form' });
    setFailure(null);
    clearFailure();
    return () => { latest.current += 1; smbCancel(); setBusy(false); setConnecting(null); };
  }, [params.server, params.user, clearFailure]));

  const name = guest ? '' : user.trim();
  const secret = guest ? '' : password;
  const host = server.trim().replace(/^((smb:)?[\\/]+)+/i, '').replace(/[\\/]+$/, '');

  async function ask(request: () => Promise<SmbAnswer>, show: (names: string[]) => void) {
    const id = ++latest.current;
    setBusy(true);
    setFailure(null);
    try {
      const answer = await request();
      if (id !== latest.current) return;
      if (answer.status === 'ok') show(answer.names ?? []);
      else setFailure(answer);
    } catch (error) {
      reportException('smb', 'request', error);
      if (id === latest.current) setFailure({ reason: 'unknown', code: '' });
    } finally {
      if (id === latest.current) setBusy(false);
    }
  }

  async function connect() {
    setConnecting('connect');
    const progress = watchDirectoryProgress((event) => {
      // A cancelled request must not reopen the window.
      if (event.stage === 'connect' && event.step) setConnecting((current) => current && event.step!);
    });
    try {
      await ask(() => smbShares(host, name, secret), (names) => { shares.current = names; setStep({ at: 'shares', names }); });
    } finally {
      progress?.remove();
      setConnecting(null);
    }
  }
  function stopWaiting() {
    latest.current += 1;
    smbCancel();
    setBusy(false);
    setConnecting(null);
  }
  const browse = (share: string, path: string) => ask(() => smbFolders(host, name, secret, share, path),
    (names) => setStep({ at: 'folders', share, path, names }));
  // Already connected, so organizing starts at once; a step shows up only if it has to connect again.
  const use = (share: string, path: string) => folder.switchFolder(
    () => manageShare(host, name, secret, share, path, remember), { server: host });

  function back() {
    stopWaiting();
    setFailure(null);
    if (step.at === 'form') router.navigate('/folders');
    else if (step.at === 'shares') setStep({ at: 'form' });
    else if (!step.path) setStep({ at: 'shares', names: shares.current });
    else void browse(step.share, step.path.split('/').slice(0, -1).join('/'));
  }

  // One button in one place: it connects from the form and uses the folder once inside a share.
  const incomplete = step.at === 'form' && (!host || (!guest && !name));
  const proceed = step.at === 'form' ? () => { void connect(); }
    : step.at === 'folders' ? () => { void use(step.share, step.path); } : null;
  const shownFailure = failure ?? folder.failure;
  const message = shownFailure ? smbFailureText(shownFailure, text) : '';
  const title = step.at === 'form' ? text.smbConnection : step.at === 'shares' ? host
    : step.path.split('/').pop() || step.share;
  const field = (label: string, value: string, change: (next: string) => void, secure = false, wrong = false) =>
    <View style={[styles.field, { borderBottomColor: colors.border }]}>
      <Text style={[ui.muted, { color: wrong ? '#d70015' : colors.text }]}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={change} secureTextEntry={secure}
        autoCapitalize="none" autoCorrect={false} editable={!busy} style={[styles.input, { color: colors.text }]} />
    </View>;

  return <View style={[styles.screen, { backgroundColor: colors.background }]}>
    <FolderOptimizationModal title={text.optimizingFolder} checking={text.checkingFolder} cancelLabel={text.cancel}
      progress={folder.optimization ?? (connecting ? { step: connecting, server: host } : null)}
      onCancel={connecting ? stopWaiting : folder.cancellable ? folder.cancel : undefined} />
    {/* Stays in place while the list scrolls, so the choice is always in reach. */}
    <View style={styles.header}>
      {/* The action sits level with the way back, as in an iOS navigation bar. */}
      <View style={styles.bar}>
        <Pressable accessibilityRole="button" testID="smb.back" onPress={back} style={styles.back}>
          <SymbolView name="chevron.left" size={17} tintColor={colors.primary} />
          <Text style={{ color: colors.primary, fontSize: 16 }}>{step.at === 'form' ? text.managedFolder : text.smbConnection}</Text>
        </Pressable>
        {proceed && <Pressable accessibilityRole="button" testID="smb.connect" disabled={busy || incomplete}
          onPress={proceed} style={styles.proceed}>
          <Text style={[styles.proceedText, { color: colors.primary, opacity: busy || incomplete ? 0.4 : 1 }]}>{text.smbConnect}</Text>
        </Pressable>}
      </View>
      <View style={ui.screenTitle}>
        <Text accessibilityRole="header" numberOfLines={1} style={[ui.heading, { color: colors.text }]}>{title}</Text>
      </View>
      {step.at === 'folders' && !!message && <Text accessibilityRole="alert" style={{ color: '#d70015' }}>{message}</Text>}
    </View>

    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content} style={styles.screen}>
      {step.at === 'form' && <>
        <SettingsGroup>
          {field(text.smbServer, server, setServer, false, failure?.reason === 'notFound')}
          {!guest && field(text.smbUser, user, setUser, false, failure?.reason === 'auth')}
          {!guest && field(text.smbPassword, password, setPassword, true, failure?.reason === 'auth')}
        </SettingsGroup>
        <SettingsGroup>
          <SwitchRow title={text.smbGuest} value={guest} disabled={busy} onChange={setGuest} />
          {!guest && <SwitchRow title={text.smbRemember} value={remember} disabled={busy} onChange={setRemember} />}
        </SettingsGroup>
      </>}

      {step.at === 'shares' && (step.names.length ? <>
        <Text style={[ui.heading, { color: colors.text }]}>{text.smbShares}</Text>
        <SettingsGroup>
          {step.names.map((share) => <SettingsRow key={share} symbol="externaldrive.connected.to.line.below" title={share}
            onPress={() => { if (!busy) void browse(share, ''); }} />)}
        </SettingsGroup>
      </> : <Text style={{ color: colors.text }}>{text.smbNoShares}</Text>)}

      {step.at === 'folders' && (step.names.length ? <SettingsGroup>
        {step.names.map((child) => <SettingsRow key={child} symbol="folder" title={child}
          onPress={() => { if (!busy) void browse(step.share, step.path ? `${step.path}/${child}` : child); }} />)}
      </SettingsGroup> : <Text style={{ color: colors.text }}>{text.smbNoFolders}</Text>)}

      {step.at !== 'folders' && !!message && <Text accessibilityRole="alert" style={{ color: '#d70015' }}>{message}</Text>}
      {shownFailure?.reason === 'localNetwork' && <ActionButton title={text.smbOpenSettings}
        onPress={() => { void Linking.openSettings(); }} />}

      {busy && !connecting && <View style={styles.busy}>
        <ActivityIndicator />
        <Text style={{ color: colors.text }}>{text[stepLabels.read]}</Text>
        <ActionButton title={text.cancel} onPress={stopWaiting} />
      </View>}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { paddingHorizontal: 16 },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: 12 },
  proceed: { minHeight: 44, minWidth: 44, paddingLeft: 12, marginRight: 12, alignItems: 'flex-end', justifyContent: 'center' },
  proceedText: { fontSize: 17, fontWeight: '600' },
  back: { minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6 },
  field: { paddingHorizontal: 14, paddingTop: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  input: { fontSize: 16, paddingVertical: 8 },
  busy: { alignItems: 'center', gap: 8 },
});
