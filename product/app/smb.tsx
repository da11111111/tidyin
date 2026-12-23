import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useTheme } from 'expo-router/react-navigation';
import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { reportException } from '../src/diagnostics.ts';
import { FolderOptimizationModal } from '../src/FolderOptimizationModal';
import { useLabels } from '../src/labels';
import { manageShare, smbCancel, smbFolders, smbShares, type SmbAnswer } from '../src/rootFiles';
import { smbFailureText } from '../src/smbText';
import { ActionButton, SettingsGroup, SettingsRow, SwitchRow, ui } from '../src/ui';
import { useManagedFolderSwitch } from '../src/useManagedFolderSwitch';

type Step = { at: 'form' } | { at: 'shares'; names: string[] } | { at: 'folders'; share: string; path: string; names: string[] };

export default function SmbScreen() {
  const { colors } = useTheme();
  const text = useLabels();
  const router = useRouter();
  const folder = useManagedFolderSwitch();
  const params = useLocalSearchParams<{ server?: string; user?: string; share?: string; path?: string }>();
  const [server, setServer] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [guest, setGuest] = useState(false);
  const [remember, setRemember] = useState(true);
  const [step, setStep] = useState<Step>({ at: 'form' });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ reason: string; code: string } | null>(null);
  // Only the latest request may change the screen.
  const latest = useRef(0);
  const { clearFailure } = folder;

  useFocusEffect(useCallback(() => {
    setServer(params.server ?? '');
    setUser(params.user ?? '');
    setGuest(params.server !== undefined && !params.user);
    setPassword('');
    setStep({ at: 'form' });
    setFailure(null);
    clearFailure();
    return () => { latest.current += 1; smbCancel(); setBusy(false); };
  }, [params.server, params.user, clearFailure]));

  const name = guest ? '' : user.trim();
  const secret = guest ? '' : password;
  const host = server.trim().replace(/^(smb:)?[\\/]+/i, '').replace(/[\\/]+$/, '');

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

  const connect = () => ask(() => smbShares(host, name, secret), (names) => setStep({ at: 'shares', names }));
  const browse = (share: string, path: string) => ask(() => smbFolders(host, name, secret, share, path),
    (names) => setStep({ at: 'folders', share, path, names }));
  const use = (share: string, path: string) => folder.switchFolder(
    () => manageShare(host, name, secret, share, path, remember), true);

  function back() {
    latest.current += 1;
    smbCancel();
    setBusy(false);
    setFailure(null);
    if (step.at === 'form') router.navigate('/folders');
    else if (step.at === 'shares') setStep({ at: 'form' });
    else if (!step.path) void connect();
    else void browse(step.share, step.path.split('/').slice(0, -1).join('/'));
  }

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

  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
    style={{ backgroundColor: colors.background }}>
    <FolderOptimizationModal progress={folder.optimization} title={text.optimizingFolder} checking={text.checkingFolder}
      cancelLabel={text.cancel} onCancel={folder.cancellable ? folder.cancel : undefined} />
    <Pressable accessibilityRole="button" testID="smb.back" onPress={back} style={styles.back}>
      <SymbolView name="chevron.left" size={17} tintColor={colors.primary} />
      <Text style={{ color: colors.primary, fontSize: 16 }}>{step.at === 'form' ? text.managedFolder : text.smbConnection}</Text>
    </Pressable>
    <View style={ui.screenTitle}>
      <Text accessibilityRole="header" numberOfLines={1} style={[ui.heading, { color: colors.text }]}>{title}</Text>
    </View>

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

    {!!message && <Text accessibilityRole="alert" style={{ color: '#d70015' }}>{message}</Text>}
    {shownFailure?.reason === 'localNetwork' && <ActionButton title={text.smbOpenSettings}
      onPress={() => { void Linking.openSettings(); }} />}

    {busy ? <View style={styles.busy}>
      <ActivityIndicator />
      <Text style={{ color: colors.text }}>{text.smbConnecting}</Text>
      <ActionButton title={text.cancel} onPress={() => { latest.current += 1; smbCancel(); setBusy(false); }} />
    </View> : step.at === 'form'
      ? <ActionButton primary title={text.smbConnect} disabled={!host || (!guest && !name)} onPress={() => { void connect(); }} />
      : step.at === 'folders' && <ActionButton primary title={text.smbUseFolder}
          onPress={() => { void use(step.share, step.path); }} />}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, gap: 12 },
  back: { minHeight: 44, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6 },
  field: { paddingHorizontal: 14, paddingTop: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  input: { fontSize: 16, paddingVertical: 8 },
  busy: { alignItems: 'center', gap: 8 },
});
