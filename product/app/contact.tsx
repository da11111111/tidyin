import { useRef, useState } from 'react';
import { useTheme } from 'expo-router/react-navigation';
import Constants from 'expo-constants';
import { ActionSheetIOS, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { appLinks } from '../src/appInfo';
import { contactKinds, contactLimits, sendContact, type ContactKind } from '../src/contactForm';
import { reportException } from '../src/diagnostics.ts';
import { useLabels } from '../src/labels';
import { libraryStyles } from '../src/libraryStyles';
import { ScreenBackButton } from '../src/ScreenBackButton';
import { useStatusCard } from '../src/StatusCard';
import { combineStatus } from '../src/statusSummary';
import { ActionButton, SettingsGroup, SettingsRow, ui, HeaderLine } from '../src/ui';
import { useNotices } from '../src/useNotices';

export default function Contact() {
  const text = useLabels();
  const { colors } = useTheme();
  const notices = useNotices(text);
  const status = useStatusCard(combineStatus(undefined, notices.failures, notices.succeeded, text.backgroundOrganized), text);
  const [kind, setKind] = useState<ContactKind>('bug');
  const [message, setMessage] = useState('');
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const labels: Record<ContactKind, string> = { bug: text.contactBug, request: text.contactRequest, question: text.contactQuestion };
  const ready = !!appLinks.contact;

  function chooseKind() {
    ActionSheetIOS.showActionSheetWithOptions({
      options: [...contactKinds.map((choice) => labels[choice]), text.cancel], cancelButtonIndex: contactKinds.length,
    }, (index) => { const choice = contactKinds[index]; if (choice) setKind(choice); });
  }

  async function send() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    let sent = false;
    try {
      sent = await sendContact(appLinks.contact, { kind, message, reply },
        { appVersion: Constants.expoConfig?.version ?? '', osVersion: String(Platform.Version) });
    } catch (error) {
      reportException('contact', 'send', error);
    } finally {
      inFlight.current = false;
      setSending(false);
    }
    if (sent) { setMessage(''); notices.succeed(); }
    else notices.setNotice(text.contactFailed);
  }

  return <View style={[styles.page, { backgroundColor: colors.background }]}>
    <View style={ui.screenTop}>
      <View style={libraryStyles.noticeHeader} {...status.header}>
        <HeaderLine />
        <ScreenBackButton destination="/settings" label={text.settings} testID="contact.back" />
        <Text accessibilityRole="header" testID="screen.contact" style={[ui.heading, { color: colors.text }]}>{text.contactUs}</Text>
        {status.card}
      </View>
    </View>
    <ScrollView contentContainerStyle={styles.content} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
      <SettingsGroup>
        <SettingsRow symbol="tag" title={text.contactKind} detail={labels[kind]} testID="contact.kind" onPress={chooseKind} />
      </SettingsGroup>
      <SettingsGroup>
        <TextInput accessibilityLabel={text.contactMessage} placeholder={text.contactMessage} placeholderTextColor="#8E8E93"
          testID="contact.message" multiline maxLength={contactLimits.message} value={message} onChangeText={setMessage}
          style={[styles.field, styles.message, { color: colors.text }]} />
      </SettingsGroup>
      <SettingsGroup>
        <TextInput accessibilityLabel={text.contactReply} placeholder={text.contactReply} placeholderTextColor="#8E8E93"
          testID="contact.reply" keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
          maxLength={contactLimits.reply} value={reply} onChangeText={setReply} style={[styles.field, { color: colors.text }]} />
      </SettingsGroup>
      <Text style={[ui.muted, { color: colors.text }]}>{text.contactVersions}</Text>
      <ActionButton testID="contact.send" primary disabled={!ready || sending || !message.trim()}
        title={!ready ? text.comingSoon : sending ? text.contactSending : text.contactSend} onPress={() => { void send(); }} />
    </ScrollView>
    {status.panel}
  </View>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16, gap: 12 },
  field: { paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, minHeight: 48 },
  message: { minHeight: 160, textAlignVertical: 'top' },
});
