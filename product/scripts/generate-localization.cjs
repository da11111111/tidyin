const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = JSON.parse(fs.readFileSync(path.join(root, 'modules/tidyin-files/ios/Localizable.xcstrings'), 'utf8'));
const generated = { ja: {}, en: {}, plurals: { ja: {}, en: {} } };
for (const [key, entry] of Object.entries(source.strings)) {
  for (const locale of ['ja', 'en']) {
    const translation = entry.localizations?.[locale];
    if (translation?.stringUnit?.state === 'translated') {
      generated[locale][key] = translation.stringUnit.value;
    } else {
      const plural = translation?.variations?.plural;
      if (!plural?.other?.stringUnit?.value) throw new Error('Missing translation: ' + key + '/' + locale);
      generated[locale][key] = plural.other.stringUnit.value;
      generated.plurals[locale][key] = Object.fromEntries(
        Object.entries(plural).map(([form, unit]) => [form, unit.stringUnit.value]),
      );
    }
  }
}
const destination = path.join(root, 'src/localization.generated.json');
const content = JSON.stringify(generated, null, 2) + '\n';
const outputs = [[destination, content], ...['ja', 'en'].map((language) => [
  path.join(root, 'locales', language + '.json'),
  JSON.stringify({ ios: { NSFaceIDUsageDescription: generated[language].faceIdUsage,
    NSPhotoLibraryAddUsageDescription: generated[language].photoAddUsage } }, null, 2) + '\n',
])];
if (process.argv.includes('--check')) {
  for (const [file, value] of outputs) {
    if (fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== value) {
      throw new Error('Localization catalog needs regeneration: ' + path.relative(root, file));
    }
  }
} else {
  for (const [file, value] of outputs) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, value);
  }
}
