import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const bookmark = source('../modules/tidyin-files/ios/FolderBookmark.swift');
const module = source('../modules/tidyin-files/ios/TidyinFilesModule.swift');
const diagnostics = source('../modules/tidyin-files/ios/NativeDiagnostics.swift');
const store = source('../modules/tidyin-files/ios/DiagnosticStore.swift');

test('folder selection identifies each phase and balances security access', () => {
  const select = bookmark.slice(bookmark.indexOf('func select(_ url:'), bookmark.indexOf('func probe(_ url:'));
  const create = bookmark.slice(bookmark.indexOf('private func selectedBookmark('), bookmark.indexOf('func select(_ url:'));
  for (const stage of ['access', 'prepare', 'write']) {
    assert.equal(select.split('diagnosticStep("' + stage + '")').length - 1, 1, stage);
  }
  assert.match(select, /startAccessingSecurityScopedResource\(\)/);
  assert.match(select, /defer \{ url\.stopAccessingSecurityScopedResource\(\) \}/);
  assert.match(create, /bookmark = try trace\.measure\("bookmark"\) \{ try coordinatedBookmark\(url, trace: trace\)/);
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

const trace = source('../modules/tidyin-files/ios/RootSelectionTrace.swift');
test('verify the selected directory independently before replacing the previous bookmark', () => {
  const select = bookmark.slice(bookmark.indexOf('func select(_ url:'), bookmark.indexOf('func probe(_ url:'));
  const create = bookmark.slice(bookmark.indexOf('private func selectedBookmark('), bookmark.indexOf('func select(_ url:'));
  assert.match(select, /trace\.attributes\(url\)[\s\S]*?selectedBookmark\(url[\s\S]*?selectedBookmark\(candidate[\s\S]*?try trace\.verify\(bookmark\)[\s\S]*?try storage\(\)[\s\S]*?bookmark\.write[\s\S]*?\.atomic/);
  assert.match(create, /trace\.list\(url, stage: "directList"\)[\s\S]*?try direct\.get\(\)\s*guard let failure[\s\S]*?isMissingItem\(failure\)[\s\S]*?trace\.attempt = 2[\s\S]*?Thread\.sleep/);
  assert.equal(create.match(/coordinatedBookmark\(/g)?.length, 2);
  assert.match(trace, /resolvingBookmarkData:[\s\S]*?guard !stale[\s\S]*?root\.startAccessingSecurityScopedResource[\s\S]*?defer[\s\S]*?root\.stopAccessingSecurityScopedResource[\s\S]*?try list\(root, stage: "verifyList"\)/);
});

test('NFC recovery is limited to missing items and an unambiguous scoped directory', () => {
  const recovery = bookmark.slice(bookmark.indexOf('private func isMissingItem('), bookmark.indexOf('private func selectedBookmark('));
  const select = bookmark.slice(bookmark.indexOf('func select(_ url:'), bookmark.indexOf('func probe(_ url:'));
  assert.match(recovery, /depth < 6[\s\S]*?NSCocoaErrorDomain[\s\S]*?NSFileReadNoSuchFileError[\s\S]*?NSPOSIXErrorDomain[\s\S]*?ENOENT/);
  assert.match(recovery, /precomposedStringWithCanonicalMapping[\s\S]*?deletingLastPathComponent\(\)[\s\S]*?contentsOfDirectory/);
  assert.match(recovery, /matches\.count == 1[\s\S]*?utf8\.elementsEqual[\s\S]*?isDirectory == true[\s\S]*?isSymbolicLink == false/);
  assert.match(recovery, /match\.absoluteString\.utf8\.elementsEqual\(url\.absoluteString\.utf8\)/);
  assert.match(select, /isMissingItem\(originalError\)[\s\S]*?normalizedDirectory\(url[\s\S]*?guard let candidate else[\s\S]*?throw originalError[\s\S]*?candidate\.startAccessingSecurityScopedResource\(\)[\s\S]*?if candidateScoped \{ candidate\.stopAccessingSecurityScopedResource\(\)/);
  assert.match(select, /try trace\.verify\(bookmark\)[\s\S]*?bookmark\.write/);
});

test('root probes are debug only, bounded, and cannot change the stored selection', () => {
  assert.match(module, /#if DEBUG\s*AsyncFunction\("probeRoot"\)[\s\S]*?1\.\.\.3[\s\S]*?0\.\.\.3000[\s\S]*?self\.bookmarkQueue\.async[\s\S]*?self\.bookmark\.probe[\s\S]*?#endif/);
  const probe = bookmark.slice(bookmark.indexOf('func probe(_ url:'), bookmark.indexOf('func read(segments:'));
  assert.doesNotMatch(probe, /storage\(|\.write\(|\.select\(/);
  for (const check of ['url', 'access', 'attributes', 'list', 'bookmark', 'resolve']) {
    assert.ok(module.includes('"' + check + '"'));
  }
  assert.match(trace, /TidyinBuildID/);
  assert.match(trace, /tidyinDiagnostic\(operation, stage, error\)/);
  assert.doesNotMatch(trace, /record\([^\n]*(?:absoluteString|lastPathComponent|localizedDescription|userInfo)/);
  assert.match(trace, /contains\(type\) \? type : "other"/);
  assert.match(trace, /"elapsedMs": elapsed/);
});

test('name diagnostics compare picker, coordinated and restored URLs without logging names', () => {
  assert.match(bookmark, /trace\.inspectName\(url, stage: "picker"\)/);
  assert.match(bookmark, /trace\.inspectName\(coordinated, stage: "coordinated"\)/);
  assert.match(trace, /inspectName\(root, stage: "restored"\)/);
  const inspect = trace.slice(trace.indexOf('func inspectName('), trace.indexOf('// The diagnostic is optional'));
  for (const term of ['localizedNameKey', 'lastPathComponent', 'absoluteString', 'nfcEquivalent',
    'componentPrefixed', 'componentPrefixedNFC', 'NameRead', 'NameRelation', 'catch']) {
    assert.ok(inspect.includes(term), term);
  }
  assert.doesNotMatch(inspect, /record\([^\n]*value: (?:url|component|localized|current|a|b)(?:\.|[),])/);
  const read = bookmark.slice(bookmark.indexOf('func read(segments:'), bookmark.indexOf('func withSelectedRoot'));
  assert.doesNotMatch(read.match(/let keys: Set<URLResourceKey> = \[[\s\S]*?\]/)[0], /localizedNameKey/);
  assert.match(read, /if kind == "folder" \{\s*entry\["displayName"\] = Self\.displayName\(child\)/);
  assert.match(bookmark, /private static func displayName[\s\S]*?try\? url\.resourceValues[\s\S]*?return url\.lastPathComponent/);
});

test('folder display names prefer localizedName, then name, then the URL component without logging or renaming', () => {
  const display = bookmark.slice(bookmark.indexOf('private static func displayName('),
    bookmark.indexOf('func withSelectedRoot'));
  assert.match(display, /try\? url\.resourceValues\(forKeys: \[\.localizedNameKey\]\)\.localizedName, !localized\.isEmpty[\s\S]*?return localized[\s\S]*?try\? url\.resourceValues\(forKeys: \[\.nameKey\]\)\.name, !name\.isEmpty[\s\S]*?return name[\s\S]*?return url\.lastPathComponent/);
  assert.doesNotMatch(display, /record\(|tidyinDiagnostic\(|setResourceValues|moveItem|removeItem/);
});
