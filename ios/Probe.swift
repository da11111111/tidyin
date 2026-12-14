import SwiftUI
import PhotosUI
import CoreTransferable
import CryptoKit
import UniformTypeIdentifiers

private let fixtureByteCount = 33846
private let expected = "4a92aaf4711e6773199f373eddab0fa7589362183e1712bdd7df9715e93c11d4"

private func compare(_ bytes: Data) -> String {
    let hash = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    return hash == expected ? "生成画像と一致" : "不一致・保留"
}

private let accessLock = NSLock()

private func readFixture(at url: URL) throws -> Data {
    let values = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
    guard values.isRegularFile == true, values.isSymbolicLink != true else {
        throw CocoaError(.fileReadInvalidFileName)
    }
    let file = try FileHandle(forReadingFrom: url)
    defer { try? file.close() }
    var bytes = Data()
    while bytes.count <= fixtureByteCount {
        let limit = min(8192, fixtureByteCount + 1 - bytes.count)
        guard let part = try file.read(upToCount: limit), !part.isEmpty else { break }
        bytes.append(part)
    }
    return bytes
}

private func verifyFixture(at url: URL) throws -> String {
    compare(try readFixture(at: url))
}

private struct PickedFixture: Transferable {
    let bytes: Data

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .png) { received in
            PickedFixture(bytes: try readFixture(at: received.file))
        }
    }
}

private func importFixture(_ source: URL) -> String {
    guard source.startAccessingSecurityScopedResource() else { return "取込元の再選択が必要" }
    defer { source.stopAccessingSecurityScopedResource() }
    var error: NSError?
    var bytes: Data?
    NSFileCoordinator().coordinate(readingItemAt: source, options: [], error: &error) { url in
        bytes = try? readFixture(at: url)
    }
    guard error == nil, let bytes else { return "取込元を読み込めません。接続と権限を確認してください" }
    guard compare(bytes) == "生成画像と一致" else { return "検証用の生成PNGと一致しません" }
    return inspect(nil, create: true, advance: false, importedBytes: bytes)
}

private struct ExternalCopy: Codable {
    let bookmark: Data
    let verified: Bool

    func save(to journal: URL) throws {
        try JSONEncoder().encode(self).write(to: journal, options: [.atomic, .completeFileProtection])
    }
}

private func checkExternalCopy(_ journal: URL) throws -> String {
    let entry = try JSONDecoder().decode(ExternalCopy.self, from: Data(contentsOf: journal))
    var stale = false
    let folder = try URL(resolvingBookmarkData: entry.bookmark, bookmarkDataIsStale: &stale)
    guard !stale, folder.startAccessingSecurityScopedResource() else {
        return "コピー先のアクセスを確認できません"
    }
    defer { folder.stopAccessingSecurityScopedResource() }
    var error: NSError?
    var verified = false
    NSFileCoordinator().coordinate(readingItemAt: folder, options: [], error: &error) { destination in
        verified = (try? verifyFixture(at: destination.appendingPathComponent("tidyin-export.png")))
            == "生成画像と一致"
    }
    guard error == nil, verified else { return "コピー先の照合結果を保留" }
    if !entry.verified { try ExternalCopy(bookmark: entry.bookmark, verified: true).save(to: journal) }
    return "コピー先の照合完了。元ファイルは保持済み"
}

private func copyOutsideRoot(source: URL, target: URL, journal: URL) throws -> String {
    do {
        let entry = try JSONDecoder().decode(ExternalCopy.self, from: Data(contentsOf: journal))
        if !entry.verified { return "先に前回のコピー先を再照合してください" }
    } catch CocoaError.fileReadNoSuchFile {}
    guard target.startAccessingSecurityScopedResource() else { return "コピー先の再選択が必要" }
    defer { target.stopAccessingSecurityScopedResource() }

    var sourceError: NSError?
    var bytes: Data?
    NSFileCoordinator().coordinate(readingItemAt: source, options: [], error: &sourceError) { url in
        bytes = try? readFixture(at: url)
    }
    guard sourceError == nil, let bytes, compare(bytes) == "生成画像と一致" else {
        return "コピー元の照合に失敗"
    }

    let bookmark = try target.bookmarkData(options: .minimalBookmark,
        includingResourceValuesForKeys: nil, relativeTo: nil)
    var destinationError: NSError?
    var message = "コピー先の照合結果を保留"
    NSFileCoordinator().coordinate(writingItemAt: target, options: [], error: &destinationError) { folder in
        do {
            guard try FileManager.default.contentsOfDirectory(atPath: folder.path).isEmpty else {
                message = "空の検証フォルダを選択してください。書込なし"
                return
            }
            try ExternalCopy(bookmark: bookmark, verified: false).save(to: journal)
            let destination = folder.appendingPathComponent("tidyin-export.png")
            try bytes.write(to: destination, options: .withoutOverwriting)
            guard try verifyFixture(at: destination) == "生成画像と一致" else { return }
            try ExternalCopy(bookmark: bookmark, verified: true).save(to: journal)
            message = "コピー先の照合完了。元ファイルは保持済み"
        } catch {
            message = "コピー結果を保留。既存ファイルは標準ファイルアプリで確認してください"
        }
    }
    return destinationError == nil ? message : "コピー先のプロバイダ応答保留"
}

private func inspect(
    _ selected: URL?, create: Bool, advance: Bool, importedBytes: Data? = nil,
    exportTo: URL? = nil, recheckExport: Bool = false
) -> String {
    accessLock.lock()
    defer { accessLock.unlock() }
    do {
        let storage = try FileManager.default.url(for: .applicationSupportDirectory,
            in: .userDomainMask, appropriateFor: nil, create: true)
        let root: URL
        let key: String
        let requiresSecurityScope: Bool
        #if DEBUG
        let testID = ProcessInfo.processInfo.environment["TIDYIN_TEST_FIXTURE_ID"].flatMap(UUID.init(uuidString:))
        #else
        let testID: UUID? = nil
        #endif
        if let testID, selected == nil {
            root = storage.appendingPathComponent("ui-test-" + testID.uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            requiresSecurityScope = false
            key = "test-" + testID.uuidString
        } else {
            var token = storage.appendingPathComponent("probe.bookmark")
            let bookmark: Data
            if let selected {
                root = selected
            } else {
                var stale = false
                root = try URL(resolvingBookmarkData: Data(contentsOf: token), bookmarkDataIsStale: &stale)
                if stale { return "再選択が必要" }
            }
            guard root.startAccessingSecurityScopedResource() else { return "再許可が必要" }
            do {
                if selected != nil {
                    let saved = try root.bookmarkData(options: .minimalBookmark,
                    includingResourceValuesForKeys: nil, relativeTo: nil)
                    try saved.write(to: token, options: [.atomic, .completeFileProtection])
                    var values = URLResourceValues()
                    values.isExcludedFromBackup = true
                    try token.setResourceValues(values)
                    bookmark = saved
                } else {
                    bookmark = try Data(contentsOf: token)
                }
            } catch {
                root.stopAccessingSecurityScopedResource()
                throw error
            }
            requiresSecurityScope = true
            key = SHA256.hash(data: bookmark).map { String(format: "%02x", $0) }.joined()
        }
        defer { if requiresSecurityScope { root.stopAccessingSecurityScopedResource() } }
        var error: NSError?
        let journal = storage.appendingPathComponent("fixture-state-" + key)
        let pending = Data(("pending-" + key).utf8)
        let verified = Data(("verified-" + key).utf8)
        var state: Data? = nil
        do {
            state = try Data(contentsOf: journal)
        } catch CocoaError.fileReadNoSuchFile {
            let legacy = storage.appendingPathComponent("fixture.state")
            do {
                let saved = try Data(contentsOf: legacy)
                if saved == pending || saved == verified {
                    try saved.write(to: journal, options: [.atomic, .completeFileProtection])
                    state = saved
                }
            } catch CocoaError.fileReadNoSuchFile {}
        }
        let original = "tidyin-probe.png"
        let renamed = "tidyin-probe-renamed.png"
        let held = "tidyin-probe-held"
        let routes = [[original], [renamed], [held, renamed]]
        let location = storage.appendingPathComponent("fixture-location-" + key)
        let record: String
        do { record = String(decoding: try Data(contentsOf: location), as: UTF8.self) }
        catch CocoaError.fileReadNoSuchFile { record = "0" }
        let fields = record.split(separator: ":")
        let interrupted = fields.count == 2 && fields[0] == "pending"
        let step = Int(interrupted ? String(fields[1]) : record) ?? -1
        guard routes.indices.contains(step) else { return "移動結果が未確認です。標準ファイルアプリで確認してください" }

        func fixtureURL(_ folder: URL, _ stage: Int) throws -> URL {
            if stage == 2 {
                let directory = folder.appendingPathComponent(held, isDirectory: true)
                let values = try directory.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                guard values.isDirectory == true, values.isSymbolicLink != true else {
                    throw CocoaError(.fileReadInvalidFileName)
                }
            }
            return routes[stage].reduce(folder) { $0.appendingPathComponent($1) }
        }

        if recheckExport || exportTo != nil {
            let support = storage.appendingPathComponent("external-copy", isDirectory: true)
            try FileManager.default.createDirectory(at: support, withIntermediateDirectories: true)
            var excluded = URLResourceValues()
            excluded.isExcludedFromBackup = true
            var directory = support
            try directory.setResourceValues(excluded)
            let copyJournal = support.appendingPathComponent(key + ".json")
            if recheckExport {
                do { return try checkExternalCopy(copyJournal) }
                catch CocoaError.fileReadNoSuchFile { return "未記録のためコピー先を照合できません" }
            }
            if let exportTo {
                guard !interrupted, state == verified else {
                    return "このフォルダで生成・照合済みの画像が必要です"
                }
                return try copyOutsideRoot(
                    source: fixtureURL(root, step), target: exportTo, journal: copyJournal
                )
            }
        }

        var message = "照合保留"
        if interrupted {
            guard !advance, !create else { return "先に保存した権限で照合してください" }
            let next = (step + 1) % routes.count
            NSFileCoordinator().coordinate(readingItemAt: root, options: [], error: &error) { folder in
                message = "移動結果が未確定。標準ファイルアプリで確認してください"
                do {
                    let source = try fixtureURL(folder, step)
                    let destination = try fixtureURL(folder, next)
                    let names = try FileManager.default.contentsOfDirectory(
                        atPath: source.deletingLastPathComponent().path
                    )
                    guard !names.contains(where: {
                        $0.caseInsensitiveCompare(source.lastPathComponent) == .orderedSame
                    }), try verifyFixture(at: destination) == "生成画像と一致" else { return }
                    try Data(String(next).utf8).write(to: location, options: [.atomic, .completeFileProtection])
                    message = "中断した移動を再照合しました"
                } catch { return }
            }
            return error == nil ? message : "プロバイダ応答保留"
        }
        if advance {
            guard state == verified else {
                return "このフォルダで生成・照合済みの画像が必要です"
            }
            let next = (step + 1) % routes.count
            NSFileCoordinator().coordinate(writingItemAt: root, options: [], error: &error) { folder in
                do {
                    let source = try fixtureURL(folder, step)
                    guard try verifyFixture(at: source) == "生成画像と一致" else {
                        message = "移動元の照合に失敗"
                        return
                    }
                    let occupied = try FileManager.default.contentsOfDirectory(atPath: folder.path)
                    guard !occupied.contains(routes[next][0]) else {
                        message = "移動先と同名の項目があるため中止"
                        return
                    }
                    try Data(("pending:" + String(step)).utf8).write(to: location, options: [.atomic, .completeFileProtection])
                    if next == 2 {
                        try FileManager.default.createDirectory(
                            at: folder.appendingPathComponent(held, isDirectory: true),
                            withIntermediateDirectories: false
                        )
                    }
                    let destination = try fixtureURL(folder, next)
                    try FileManager.default.moveItem(at: source, to: destination)
                    guard try verifyFixture(at: destination) == "生成画像と一致" else {
                        message = "移動先の照合結果を保留"
                        return
                    }
                    try Data(String(next).utf8).write(to: location, options: [.atomic, .completeFileProtection])
                    message = ["復元と照合が完了", "改名と照合が完了", "退避と照合が完了"][next]
                } catch { message = "操作を保留。既存ファイルは標準ファイルアプリで確認してください" }
            }
            return error == nil ? message : "プロバイダ応答保留"
        }
        if create {
            guard step == 0, state == nil || state == verified else { return "前回の保存結果を先に照合してください" }
            let bytes: Data
            if let importedBytes {
                bytes = importedBytes
            } else {
                guard let sample = Bundle.main.url(forResource: "tidyin-probe", withExtension: "fixture")
                    else { return "生成画像がありません" }
                bytes = try Data(contentsOf: sample)
            }
            guard compare(bytes) == "生成画像と一致" else { return "検証用の生成PNGと一致しません" }
            var written = false
            NSFileCoordinator().coordinate(writingItemAt: root, options: [], error: &error) { folder in
                do {
                    guard try FileManager.default.contentsOfDirectory(at: folder,
                        includingPropertiesForKeys: nil).isEmpty else {
                        message = "空の検証フォルダを選択してください。書込なし"
                        return
                    }
                    try pending.write(to: journal, options: [.atomic, .completeFileProtection])
                    state = pending
                    try bytes.write(to: folder.appendingPathComponent("tidyin-probe.png"),
                                    options: .withoutOverwriting)
                    written = true
                } catch { message = "作成未確認・再照合してください" }
            }
            guard written, error == nil else { return message }
        }
        NSFileCoordinator().coordinate(readingItemAt: root, options: [], error: &error) { folder in
            do {
                message = try verifyFixture(at: fixtureURL(folder, step))
                if state == pending && message == "生成画像と一致" {
                    try verified.write(to: journal, options: [.atomic, .completeFileProtection])
                    message += importedBytes == nil ? "\n保存先の照合完了" : "\n取込と照合が完了。元ファイルは保持済み"
                }
            } catch { message = "対象未確認・取得状態と権限を確認" }
        }
        return error == nil ? message : "プロバイダ応答保留"
    } catch { return "未登録または再許可・接続確認が必要" }
}

@main
struct Probe: App {
    @State private var picking = false
    @State private var pickingSource = false
    @State private var pickingExport = false
    @State private var photo: PhotosPickerItem?
    @State private var status = "待機"
    @State private var confirming = false
    @State private var confirmingMove = false
    @State private var busy = false

    @MainActor private func check(
        _ root: URL? = nil, create: Bool = false, advance: Bool = false,
        exportTo: URL? = nil, recheckExport: Bool = false
    ) {
        guard !busy else { return }
        busy = true
        status = "照合中"
        Task {
            status = await Task.detached {
                inspect(root, create: create, advance: advance,
                        exportTo: exportTo, recheckExport: recheckExport)
            }.value
            busy = false
        }
    }

    var body: some Scene {
        WindowGroup {
            VStack(spacing: 24) {
                Button("専用フォルダを選択") { picking = true }
                    .accessibilityIdentifier("probe.select-folder")
                Button("保存した権限で照合") { check() }
                    .accessibilityIdentifier("probe.verify-folder")
                Button("空の検証フォルダに生成画像を作成") { confirming = true }
                    .accessibilityIdentifier("probe.create-fixture")
                    .confirmationDialog("専用テスト端末でのみ実行してください", isPresented: $confirming,
                                        titleVisibility: .visible) {
                        Button("tidyin-probe.png を新規作成") { check(create: true) }
                        Button("取消", role: .cancel) {}
                    }
                Button("生成画像の改名・退避・復元を1段階進める") { confirmingMove = true }
                    .accessibilityIdentifier("probe.advance-fixture")
                    .confirmationDialog("専用テスト端末でのみ実行してください", isPresented: $confirmingMove) {
                        Button("1段階進める") { check(advance: true) }
                        Button("取消", role: .cancel) {}
                    }
                Button("ファイルから生成PNGを取り込む") { pickingSource = true }
                    .accessibilityIdentifier("probe.import-fixture")
                    .fileImporter(isPresented: $pickingSource, allowedContentTypes: [.png]) { result in
                        guard !busy else { return }
                        guard case .success(let url) = result else {
                            status = "取込元の選択を完了できませんでした"
                            return
                        }
                        busy = true
                        status = "照合中"
                        Task {
                            status = await Task.detached { importFixture(url) }.value
                            busy = false
                        }
                    }
                Button("生成PNGを別の空フォルダへコピー") { pickingExport = true }
                    .fileImporter(isPresented: $pickingExport, allowedContentTypes: [.folder]) { result in
                        guard case .success(let folder) = result else { return }
                        check(exportTo: folder)
                    }
                Button("前回のコピー先を再照合") { check(recheckExport: true) }
                PhotosPicker("写真から生成画像を照合", selection: $photo,
                             matching: .images, preferredItemEncoding: .current)
                Text(status).accessibilityIdentifier("probe.status")
            }
            .disabled(busy)
            .onAppear { check() }
            .fileImporter(isPresented: $picking, allowedContentTypes: [.folder]) { result in
                switch result {
                case .success(let url): check(url)
                case .failure: status = "選択失敗・登録維持"
                }
            }
            .onChange(of: photo) { item in
                guard let item else { return }
                busy = true
                status = "照合中"
                Task {
                    defer { photo = nil; busy = false }
                    do {
                        let fixture = try await item.loadTransferable(type: PickedFixture.self)
                        status = fixture.map { compare($0.bytes) } ?? "取得保留"
                    } catch {
                        status = "取得保留"
                    }
                }
            }
        }
    }
}
