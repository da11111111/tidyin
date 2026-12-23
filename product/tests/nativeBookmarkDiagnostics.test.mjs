import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const bookmark = source('../modules/tidyin-files/ios/FolderBookmark.swift');
const module = source('../modules/tidyin-files/ios/TidyinFilesModule.swift');
const diagnostics = source('../modules/tidyin-files/ios/NativeDiagnostics.swift');
const store = source('../modules/tidyin-files/ios/DiagnosticStore.swift');

test('Swift boundary classification and counters', {
  skip: process.platform === 'darwin' ? false : 'Swift compiler for iOS is available on macOS',
}, () => {
  const temporary = mkdtempSync(path.join(tmpdir(), 'tidyin-child-boundary-'));
  try {
    const executable = path.join(temporary, 'boundary-tests');
    const file = (name) => fileURLToPath(new URL(name, import.meta.url));
    execFileSync('swiftc', ['-parse-as-library', file('../modules/tidyin-files/ios/ChildBoundary.swift'),
      file('./swift/ChildBoundaryTests.swift'), '-o', executable]);
    execFileSync(executable);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

test('child type retries without optional metadata and requires link safety before fallback', () => {
  const child = bookmark.slice(bookmark.indexOf('private func childType('), bookmark.indexOf('func read(segments:'));
  assert.match(child, /values\.isSymbolicLink == true[\s\S]*?guard values\.isSymbolicLink == false else \{ return nil \}/);
  assert.match(child, /child\.resourceValues\(forKeys: keys\)[\s\S]*?child\.resourceValues\(forKeys: \[\.isDirectoryKey, \.isRegularFileKey, \.isSymbolicLinkKey\]\)[\s\S]*?fstatat\(directory, name, &info, AT_SYMLINK_NOFOLLOW\)/);
  assert.match(child, /guard directory >= 0[\s\S]*?throw NSError\(domain: NSPOSIXErrorDomain/);
});

test('native fallback failures are counted even when later attempts succeed', () => {
  const trace = source('../modules/tidyin-files/ios/RootSelectionTrace.swift');
  const child = bookmark.slice(bookmark.indexOf('private func childType('), bookmark.indexOf('func read(segments:'));
  for (const stage of ['childFullAttributes', 'childOptionalMetadata', 'childTypeAttributes']) {
    assert.ok(child.includes('failures.add(child, stage: "' + stage + '"'), stage);
  }
  assert.match(bookmark, /recordChildFailures\(fallbackFailures, total: fallbackFailures\.total, label: "childFallbackFailures"\)/);
  assert.match(trace, /mutating func add\([\s\S]*?total \+= 1/);
  assert.match(trace, /groups\.count < 16[\s\S]*?overflow \+= 1/);
});

test('native diagnostic context accepts only classified reasons and bounded app locations', () => {
  assert.match(diagnostics, /ScriptDiagnosticReason\(rawValue: reason\)/);
  assert.match(diagnostics, /\^\(src\|app\)\/\[A-Za-z_\]/);
  assert.match(diagnostics, /\(1\.\.\.9_999_999\)\.contains\(line\)/);
  assert.match(store, /record\["reasonCode"\] = scriptContext\.reason\.rawValue/);
  assert.match(module, /Function\("recordDiagnosticDetails"\)[\s\S]*?flushForFatal\(\)/);
  assert.match(store, /func flushForFatal\(\) \{\s*queue\.sync \{ flushSafely\(\) \}/);
});

test('folder selection probes listing and bookmark independently while retaining only a successful session', () => {
  const select = bookmark.slice(bookmark.indexOf('func select(_ url:'), bookmark.indexOf('#if DEBUG\n    func probe'));
  assert.match(select, /startAccessingSecurityScopedResource\(\)[\s\S]*?var ownsScope = true[\s\S]*?if ownsScope \{[\s\S]*?stopAccessingSecurityScopedResource\(\)/);
  assert.match(select, /let listing = Result \{ try trace\.probeList\(url, stage: "directList"\) \}[\s\S]*?let bookmarkResult = Result \{ try selectedBookmark\(url, trace: trace\) \}[\s\S]*?try listing\.get\(\)[\s\S]*?try bookmarkResult\.get\(\)/);
  assert.match(select, /sessionMarker\(\)[\s\S]*?releaseSession\(\)[\s\S]*?sessionSelection = Selection\(root: url,[\s\S]*?ownsScope = false/);
  assert.match(select, /stopAccessingSecurityScopedResource\(\)[\s\S]*?trace\.verify\(bookmark\)[\s\S]*?kept\.write[\s\S]*?removeSessionMarker\(\)/);
  assert.match(module, /tidyinDiagnostic\("selectRoot", "save", error\)/);
  assert.match(module, /promise\.reject\("ERR_ROOT_ACCESS", .*diagnosticSummary\(error\)/);
});

test('bookmark creation uses the original picker URL and verifies persisted access independently', () => {
  const create = bookmark.slice(bookmark.indexOf('private func selectedBookmark('), bookmark.indexOf('func select(_ url:'));
  assert.match(create, /url\.bookmarkData\(options: \.minimalBookmark/);
  assert.doesNotMatch(create, /URL\(fileURLWithPath:|\.forUploading/);
  const trace = source('../modules/tidyin-files/ios/RootSelectionTrace.swift');
  assert.match(trace, /resolvingBookmarkData:[\s\S]*?guard !stale[\s\S]*?root\.startAccessingSecurityScopedResource[\s\S]*?defer[\s\S]*?root\.stopAccessingSecurityScopedResource[\s\S]*?try probeList\(root, stage: "verifyList"\)/);
});

test('folder coordination runs off the UI thread and uses the reference picker', () => {
  const select = module.slice(module.indexOf('AsyncFunction("selectRoot")'), module.indexOf('AsyncFunction("pickImportFiles")'));
  assert.match(select, /UIDocumentPickerViewController\(forOpeningContentTypes: \[\.folder\], asCopy: false\)/);
  assert.match(select, /guard self\.selection == nil/);
  assert.match(select, /self\.bookmarkQueue\.async[\s\S]*?self\.bookmark\.select\(url\)[\s\S]*?DispatchQueue\.main\.async[\s\S]*?self\.selection = nil/);
});

test('coordinated directory reads use shallow enumeration and fallback only on failure', () => {
  const trace = source('../modules/tidyin-files/ios/RootSelectionTrace.swift');
  const children = trace.slice(trace.indexOf('static func children('), trace.indexOf('private func flag('));
  assert.match(children, /FileManager\.default\.enumerator\([\s\S]*?\.skipsHiddenFiles, \.skipsSubdirectoryDescendants[\s\S]*?errorHandler:[\s\S]*?if let failure \{ throw failure \}[\s\S]*?catch \{[\s\S]*?contentsOfDirectory/);
  assert.match(trace, /NSFileCoordinator\(\)\.coordinate\(readingItemAt: url,[\s\S]*?Self\.children\(at: directory/);
  const read = bookmark.slice(bookmark.indexOf('func read(segments:'), bookmark.indexOf('func withSelectedRoot'));
  assert.match(read, /NSFileCoordinator\(\)\.coordinate[\s\S]*?RootSelectionTrace\.children\(at: directory/);
  assert.match(read, /target = try trace\.measure\("resolveChild"\) \{ try selectedChild\(segment, in: target, root: root, trace: trace\) \}/);
  assert.match(read, /if values\.isLink[\s\S]*?let boundary: ChildBoundaryAssessment = isDirect \? \.valid : childBoundary\(child, in: directory\)[\s\S]*?guard boundary == \.valid else \{[\s\S]*?skipped \+= 1\s*continue/);
  assert.match(read, /if values\.isLink \|\| \(!values\.isDirectory && !values\.isRegular\) \{ continue \}/);
  assert.doesNotMatch(read, /checkBoundary\(directory, root: root\)/);
  const child = bookmark.slice(bookmark.indexOf('private func selectedChild('), bookmark.indexOf('func read(segments:'));
  assert.match(child, /RootSelectionTrace\.children\(at: directory[\s\S]*?lastPathComponent\.utf8\.elementsEqual\(segment\.utf8\)[\s\S]*?matches\.count == 1[\s\S]*?trace\.inspectTarget\(root: root, target: match\)[\s\S]*?trace\.targetAttributes\(match, requireNonSymlink: true\)[\s\S]*?checkChildBoundary\(match, in: directory\)/);
  const boundary = source('../modules/tidyin-files/ios/ChildBoundary.swift');
  assert.match(boundary, /child\.count == directory\.count \+ 1/);
  assert.match(boundary, /child\.starts\(with: directory\)/);
  assert.doesNotMatch(read, /appendPathComponent\(segment\)/);
  for (const stage of ['resolve', 'access', 'list', 'childItemAttributes', 'coordinate']) {
    assert.ok(read.includes('"' + stage + '"'), stage);
  }
});

test('target and child failures are separated and diagnostics contain only fixed classifications', () => {
  const read = bookmark.slice(bookmark.indexOf('func read(segments:'), bookmark.indexOf('func withSelectedRoot'));
  const trace = source('../modules/tidyin-files/ios/RootSelectionTrace.swift');
  assert.match(read, /try trace\.targetAttributes\(directory,?[\s\S]*?RootSelectionTrace\.children/);
  assert.match(read, /catch \{\s*failureCounts\.add\(child, stage: "childItemAttributes", error: error\)[\s\S]*?skipped \+= 1\s*continue/);
  assert.match(read, /trace\.recordBoundaryRejections\(boundaryRejections\)/);
  assert.match(read, /ChildListingDisposition\.assess\(validCount: entries\.count \+ kept\.count, failureCount: skipped\) == \.failed[\s\S]*?throw firstFailure/);
  assert.match(read, /if collected\.skipped > 0 \{\s*result\["partial"\] = true/);
  assert.match(read, /trace\.inspectTarget\(root: root, target: directory\)[\s\S]*?trace\.targetAttributes\(directory/);
  assert.doesNotMatch(read, /alreadyValidated|if !alreadyValidated/);
  assert.match(read, /try trace\.targetAttributes\(directory, requireNonSymlink: !segments\.isEmpty\)/);
  assert.match(trace, /groups\.count < 16[\s\S]*?overflow \+= 1/);
  assert.match(trace, /record\(key\.stage, value: flags \+ "Count\\\(group\.count\)", error: group\.error\)/);
  for (const key of ['isTargetUnderRoot', 'rootDepth', 'targetDepth', 'hasNonASCII',
    'isNonASCII', 'isDotPrefixed', 'isKnownSystemName']) {
    assert.ok(trace.includes('record("' + key + '"'), key);
  }
  const inspection = trace.slice(trace.indexOf('func inspectTarget('), trace.indexOf('func record('));
  assert.doesNotMatch(inspection, /value: (?:name|url|root|target)\s*[,)]/);
});

test('target metrics use fixed typed JSON fields without exposing URL text', () => {
  const inspect = trace.slice(trace.indexOf('func inspectTarget('), trace.indexOf('struct ChildFailureCounts'));
  for (const key of ['isTargetUnderRoot', 'hasNonASCII']) {
    assert.match(inspect, new RegExp('measurement: \\.flag\\(\\.' + key + ','));
  }
  for (const key of ['rootDepth', 'targetDepth']) {
    assert.match(inspect, new RegExp('measurement: \\.depth\\(\\.' + key + ','));
  }
  assert.match(store, /case flag\(DiagnosticFlag, Bool\)/);
  assert.match(store, /case depth\(DiagnosticDepth, Int\)/);
  assert.match(store, /case let \.flag\(key, value\): record\[key\.rawValue\] = value/);
  assert.match(store, /case let \.depth\(key, value\):\s*if value >= 0 \{ record\[key\.rawValue\] = value \}/);
  assert.match(store, /measurement\?\.apply\(to: &record\)/);
  assert.doesNotMatch(inspect, /value: "(?:yes|no|count)/);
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
test('session-only selections retain and release scope without restoring an older bookmark', () => {
  assert.match(bookmark, /if let sessionSelection \{ return sessionSelection \}/);
  assert.match(bookmark, /if try hasSessionMarker\(\) \{ return nil \}/);
  assert.match(bookmark, /deinit \{ sessionSelection\?\.root\.stopAccessingSecurityScopedResource\(\) \}/);
  assert.match(bookmark, /private func releaseSession\(\)[\s\S]*?stopAccessingSecurityScopedResource\(\)[\s\S]*?self\.sessionSelection = nil/);
  assert.doesNotMatch(bookmark, /normalizedDirectory\(|nfcFallback|deletingLastPathComponent\(\)|precomposedStringWithCanonicalMapping/);
  assert.doesNotMatch(trace, /open\(url\.path|URL\(fileURLWithPath:|a\.path|b\.path/);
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
  assert.match(trace, /#available\(iOS 16\.4, \*\)[\s\S]*?\.volumeTypeNameKey[\s\S]*?known\.contains\(\$0\) \? \$0 : "other"[\s\S]*?"unknown"/);

  assert.match(trace, /"elapsedMs": elapsed/);
});

test('name diagnostics compare picker, coordinated and restored URLs without logging names', () => {
  assert.match(bookmark, /trace\.inspectName\(url, stage: "picker"\)/);
  assert.match(trace, /self\.inspectName\(directory, stage: stage == "directList" \? "coordinated"/);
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
  assert.match(bookmark, /private static func displayName[\s\S]*?try url\.resourceValues[\s\S]*?return url\.lastPathComponent/);
});

test('folder display names prefer localizedName, then name, then the URL component without logging names or renaming', () => {
  const display = bookmark.slice(bookmark.indexOf('private static func displayName('),
    bookmark.indexOf('func withSelectedRoot'));
  assert.match(display, /read\("localizedName", \.localizedNameKey\)\?\.localizedName, !localized\.isEmpty[\s\S]*?return localized[\s\S]*?read\("name", \.nameKey\)\?\.name, !name\.isEmpty[\s\S]*?return name[\s\S]*?return url\.lastPathComponent/);
  assert.match(display, /onFailure\(stage, error\)[\s\S]*?tidyinDiagnostic\("displayName", stage, error\)/);
  assert.doesNotMatch(display, /record\(|tidyinDiagnostic\([^\n]*url|setResourceValues|moveItem|removeItem/);
});
