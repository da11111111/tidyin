import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const bookmark = source('../modules/tidyin-files/ios/FolderBookmark.swift');
const module = source('../modules/tidyin-files/ios/TidyinFilesModule.swift');
const diagnostics = source('../modules/tidyin-files/ios/NativeDiagnostics.swift');
const store = source('../modules/tidyin-files/ios/DiagnosticStore.swift');

test('folder selection identifies each phase and balances security access', () => {
  const select = bookmark.slice(bookmark.indexOf('func select(_ url:'), bookmark.indexOf('func read(segments:'));
  for (const stage of ['access', 'prepare', 'write']) {
    assert.equal(select.split('diagnosticStep("' + stage + '")').length - 1, 1, stage);
  }
  assert.match(select, /startAccessingSecurityScopedResource\(\)/);
  assert.match(select, /defer \{ url\.stopAccessingSecurityScopedResource\(\) \}/);
  assert.match(select, /let bookmark = try coordinatedBookmark\(url\)/);
  assert.match(select, /diagnosticStep\("prepare"\)[\s\S]*?storage\(\)/);
  assert.match(select, /diagnosticStep\("write"\)[\s\S]*?bookmark\.write/);
  assert.match(module, /tidyinDiagnostic\("selectRoot", "save", error\)/);
  assert.match(module, /promise\.reject\("ERR_ROOT_ACCESS", .*diagnosticSummary\(error\)/);
});

test('bookmark creation uses the coordinated URL and propagates coordination errors', () => {
  const coordinated = bookmark.slice(bookmark.indexOf('private func coordinatedBookmark('), bookmark.indexOf('func select(_ url:'));
  assert.match(coordinated, /coordinate\(readingItemAt: url, options: \.withoutChanges,/);
  assert.match(coordinated, /\{ coordinated in[\s\S]*?diagnosticStep\("bookmark"\)[\s\S]*?coordinated\.bookmarkData\(options: \.minimalBookmark/);
  assert.doesNotMatch(coordinated, /url\.bookmarkData|\.forUploading/);
  assert.match(coordinated, /if let coordinationError \{ throw DiagnosticFailure\(stage: "coordinate", cause: coordinationError\) \}/);
  assert.match(coordinated, /guard let bookmark else \{ throw DiagnosticFailure\(stage: "coordinate", cause: FolderError\.unavailable\) \}/);
  assert.match(coordinated, /return try bookmark\.get\(\)/);
});

test('folder coordination runs off the UI thread and holds the picker guard until completion', () => {
  const select = module.slice(module.indexOf('AsyncFunction("selectRoot")'), module.indexOf('AsyncFunction("pickImportFiles")'));
  assert.match(select, /guard self\.selection == nil/);
  assert.match(select, /self\.bookmarkQueue\.async[\s\S]*?self\.bookmark\.select\(url\)[\s\S]*?DispatchQueue\.main\.async[\s\S]*?self\.selection = nil/);
  assert.match(select, /case \.failure\(let error\):[\s\S]*?tidyinDiagnostic\("selectRoot", "save", error\)/);
});

test('directory coordination and listing preserve the original error and stage', () => {
  const read = bookmark.slice(bookmark.indexOf('func read(segments:'), bookmark.indexOf('func withSelectedRoot'));
  for (const stage of ['resolve', 'access', 'boundary', 'list', 'attributes', 'coordinate']) {
    assert.ok(read.includes('"' + stage + '"'), stage);
  }
  assert.match(read, /if let error \{ throw DiagnosticFailure\(stage: "coordinate", cause: error\) \}/);
  assert.match(read, /diagnosticStep\("list"\)[\s\S]*?contentsOfDirectory/);
  assert.match(read, /diagnosticStep\("attributes"\)[\s\S]*?resourceValues/);
  assert.match(module, /catch let failure as DiagnosticFailure[\s\S]*?tidyinDiagnostic\("readDirectory", "read", failure\)/);
});

test('diagnostics retain safe domain, code and bounded underlying errors without provider text', () => {
  for (const constant of [
    'NSCocoaErrorDomain', 'NSPOSIXErrorDomain', 'NSURLErrorDomain',
    'NSOSStatusErrorDomain', 'NSMachErrorDomain', 'NSFileProviderErrorDomain',
  ]) assert.ok(diagnostics.includes('case ' + constant + ': return'), constant);
  assert.match(diagnostics, /default: return \.other/);
  assert.match(diagnostics, /NSError\(domain: name, code: error\.code, userInfo: nil\)/);
  assert.match(diagnostics, /Self\.safePhrase\(error\.localizedDescription\) \?\? safeError\.localizedDescription/);
  assert.match(diagnostics, /Self\.safePhrase\(error\.localizedFailureReason\) \?\? safeError\.localizedFailureReason/);
  assert.match(diagnostics, /safeError\.localizedDescription/);
  assert.match(diagnostics, /safeError\.localizedFailureReason/);
  assert.doesNotMatch(diagnostics, /native\.localizedDescription|native\.localizedFailureReason/);
  assert.match(diagnostics, /NSUnderlyingErrorKey/);
  assert.match(diagnostics, /NSMultipleUnderlyingErrorsKey/);
  assert.match(diagnostics, /seen\.count < 16/);
  assert.match(diagnostics, /depth < 6/);
  for (const field of ['domain', 'message', 'reason', 'depth']) {
    assert.ok(store.includes('record["' + field + '"]'), field);
  }
  assert.doesNotMatch(store, /native\.domain|underlying\.domain|localizedDescription|userInfo/);
});
