// Receiver for the in-app contact form. Paste this into an Apps Script project
// bound to a Google Sheet, then deploy it as a web app:
//   execute as: me / who has access: anyone
// and set EXPO_PUBLIC_CONTACT_URL to the /exec address (see src/appInfo.ts).
// No address is written here: the notice goes to the account that owns the script.

const KINDS = { bug: '不具合', request: '要望', question: '質問' };
const DAILY_LIMIT = 100;

function doPost(event) {
  const lock = LockService.getScriptLock();
  try {
    const raw = event.postData.contents;
    if (raw.length > 8000) return answer(false);
    const data = JSON.parse(raw);
    const kind = KINDS[data.kind];
    const message = clean(data.message, 2000);
    if (!kind || !message) return answer(false);

    lock.waitLock(10000);
    const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    const store = PropertiesService.getScriptProperties();
    const count = store.getProperty('day') === today ? Number(store.getProperty('count')) : 0;
    if (count >= DAILY_LIMIT) return answer(false);
    store.setProperties({ day: today, count: String(count + 1) });

    const row = [new Date(), kind, message, clean(data.reply, 200), clean(data.appVersion, 40), clean(data.osVersion, 40)];
    SpreadsheetApp.getActiveSpreadsheet().getSheets()[0].appendRow(row);
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'tidyin お問い合わせ: ' + kind,
      row.slice(2).join('\n\n'));
    return answer(true);
  } catch (error) {
    console.error(error);
    return answer(false);
  } finally {
    lock.releaseLock();
  }
}

// A leading = + - @ would be run as a formula by the sheet.
function clean(value, limit) {
  const text = String(value || '').trim().slice(0, limit);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function answer(ok) {
  return ContentService.createTextOutput(JSON.stringify({ ok: ok })).setMimeType(ContentService.MimeType.JSON);
}
