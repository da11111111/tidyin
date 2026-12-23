import AVFoundation
import CryptoKit
import Foundation
import SMBClient
import Security
import UniformTypeIdentifiers

/// A folder that was managed before: enough to open it again with one tap.
struct FolderRecord: Codable {
    let id: String
    let kind: String
    var label: String
    var used: Double
    var bookmark: Data?
    var server: String?
    var user: String?
    var share: String?
    var path: String?
    var remember: Bool?
    var network: Bool?

    static func smbID(server: String, user: String, share: String, path: String) -> String {
        let text = [server.lowercased(), user, share, path].joined(separator: "\n")
        return "smb-" + SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

/// The last ten folders, newest first, and which share is the managed one.
final class FolderRecords {
    static let limit = 10
    private let lock = NSRecursiveLock()
    private let manager = FileManager.default
    private var sessionPasswords: [String: String] = [:]
    private var activeCache: FolderRecord??
    private let folder: () throws -> URL

    init(folder: @escaping () throws -> URL) {
        self.folder = folder
    }

    private func file(_ name: String) throws -> URL { try folder().appendingPathComponent(name) }

    func all() -> [FolderRecord] {
        lock.lock()
        defer { lock.unlock() }
        let data = diagnosticOptional("folderHistory", "read", ignoreMissing: true) {
            try Data(contentsOf: file("folder-history.json"))
        }
        guard let data else { return [] }
        return diagnosticOptional("folderHistory", "decode") {
            try JSONDecoder().decode([FolderRecord].self, from: data)
        } ?? []
    }

    private func save(_ records: [FolderRecord]) throws {
        try JSONEncoder().encode(records).write(to: file("folder-history.json"),
                                                options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        activeCache = nil
    }

    func record(_ next: FolderRecord) throws {
        lock.lock()
        defer { lock.unlock() }
        var records = all().filter { $0.id != next.id }
        records.insert(next, at: 0)
        for dropped in records.dropFirst(Self.limit) where dropped.kind == "smb" { forgetPassword(dropped.id) }
        try save(Array(records.prefix(Self.limit)))
    }

    func remove(_ id: String) throws {
        lock.lock()
        defer { lock.unlock() }
        forgetPassword(id)
        try save(all().filter { $0.id != id })
    }

    /// The share being managed, or nil when the managed folder is on this device.
    func activeShare() throws -> FolderRecord? {
        lock.lock()
        defer { lock.unlock() }
        if let activeCache { return activeCache }
        let data: Data
        do { data = try Data(contentsOf: file("smb-active.json")) }
        catch CocoaError.fileReadNoSuchFile {
            activeCache = .some(nil)
            return nil
        }
        let record = try JSONDecoder().decode(FolderRecord.self, from: data)
        activeCache = .some(record)
        return record
    }

    func activate(_ record: FolderRecord?) throws {
        lock.lock()
        defer { lock.unlock() }
        activeCache = nil
        if let record {
            try JSONEncoder().encode(record).write(to: file("smb-active.json"),
                options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } else {
            do { try manager.removeItem(at: file("smb-active.json")) }
            catch CocoaError.fileNoSuchFile { }
        }
    }

    // The password goes to this device's keychain only, and only when asked to.
    private func item(_ id: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "tidyin.smb", kSecAttrAccount as String: id]
    }

    func keepPassword(_ password: String, for id: String, remember: Bool) {
        lock.lock()
        defer { lock.unlock() }
        forgetPassword(id)
        sessionPasswords[id] = password
        guard remember else { return }
        var request = item(id)
        request[kSecValueData as String] = Data(password.utf8)
        request[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(request as CFDictionary, nil)
        if status != errSecSuccess { DiagnosticStore.shared.append("smb", "keepPassword", "keychain", Int(status)) }
    }

    func password(for id: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        if let known = sessionPasswords[id] { return known }
        var request = item(id)
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var value: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &value)
        guard status == errSecSuccess, let data = value as? Data else {
            if status != errSecItemNotFound { DiagnosticStore.shared.append("smb", "readPassword", "keychain", Int(status)) }
            return nil
        }
        return String(data: data, encoding: .utf8)
    }

    private func forgetPassword(_ id: String) {
        sessionPasswords[id] = nil
        let status = SecItemDelete(item(id) as CFDictionary)
        if status != errSecSuccess && status != errSecItemNotFound {
            DiagnosticStore.shared.append("smb", "forgetPassword", "keychain", Int(status))
        }
    }
}

struct SmbEntry {
    let size: UInt64
    let isDirectory: Bool
    let created: Date
    let modified: Date

    /// The same parts as a network folder reached through the Files app (F20).
    var identity: String {
        func parts(_ date: Date) -> (Int, Int) {
            let seconds = date.timeIntervalSince1970
            let whole = seconds.rounded(.down)
            return (Int(whole), Int((seconds - whole) * 1_000_000_000))
        }
        let birth = parts(created)
        if isDirectory { return "folder:0:0:\(birth.0):\(birth.1)" }
        let change = parts(modified)
        return ["0", "0", String(size), String(birth.0), String(birth.1), String(change.0), String(change.1)]
            .joined(separator: ":")
    }
}

/// The managed share. Everything that writes to it is in SmbArchive.
final class SmbShare {
    let records: FolderRecords
    let browse = SmbLink("browse")
    let media = SmbLink("media")
    let pictures = SmbLink("pictures")
    let archive = SmbLink("archive")
    /// What the last archive operation read from the share, so that only that is removed afterwards.
    var fetched: [(path: String, identity: String, isDirectory: Bool)] = []

    init(records: FolderRecords) {
        self.records = records
    }

    func account(_ record: FolderRecord) throws -> SmbAccount {
        guard let server = record.server, let share = record.share else { throw SmbFailure("folderMissing", "record") }
        let user = record.user ?? ""
        let password = records.password(for: record.id)
        // A password that was not saved has to be typed again; an empty one is not tried in its place.
        if password == nil && !user.isEmpty { throw SmbFailure("auth", "noPassword") }
        return SmbAccount(server: server, user: user, password: password ?? "", share: share)
    }

    static func join(_ base: String, _ rest: String) -> String {
        base.isEmpty ? rest : rest.isEmpty ? base : base + "/" + rest
    }

    static func safe(_ path: String) throws -> String {
        let parts = path.split(separator: "/", omittingEmptySubsequences: true)
        guard !parts.contains(where: { $0 == "." || $0 == ".." || $0.contains("\\") }) else {
            throw SmbFailure("folderMissing", "path")
        }
        return parts.joined(separator: "/")
    }

    static func visible(_ file: File) -> Bool {
        !file.name.hasPrefix(".") && !file.isHidden && !file.isSystem
    }

    static func kind(name: String, isDirectory: Bool) -> String {
        if isDirectory { return "folder" }
        let type = UTType(filenameExtension: (name as NSString).pathExtension)
        if type?.conforms(to: .image) == true { return "photo" }
        if type?.conforms(to: .movie) == true { return "video" }
        if type?.conforms(to: .archive) == true
            || name.range(of: "\\.(zip|rar|[r-z][0-9]{2})$", options: [.regularExpression, .caseInsensitive]) != nil {
            return "archive"
        }
        return "other"
    }

    func list(_ record: FolderRecord, segments: [String], known: Set<Data>?,
              progress: ((Int, Int) -> Void)?) throws -> [String: Any] {
        let start = ProcessInfo.processInfo.systemUptime
        let path = try Self.safe(Self.join(record.path ?? "", segments.joined(separator: "/")))
        let files = try browse.run(try account(record), stage: "list", seconds: 120) {
            try await $0.listDirectory(path: path)
        }.filter(Self.visible)
        var entries = [[String: Any]]()
        var kept = [String]()
        progress?(0, files.count)
        for file in files {
            if let known, known.contains(Data(file.name.utf8)) {
                kept.append(file.name)
                continue
            }
            let kind = Self.kind(name: file.name, isDirectory: file.isDirectory)
            let entry = SmbEntry(size: file.size, isDirectory: file.isDirectory,
                                 created: file.creationTime, modified: file.lastWriteTime)
            var item: [String: Any] = ["name": file.name, "kind": kind, "stableIdentity": entry.identity,
                                       "modifiedAt": (file.lastWriteTime.timeIntervalSince1970 * 1000).rounded()]
            if kind == "folder" { item["displayName"] = file.name }
            else { item["sizeBytes"] = Double(file.size) }
            entries.append(item)
        }
        progress?(files.count, files.count)
        var result: [String: Any] = ["status": "complete", "label": record.label, "rootId": record.id,
                                     "entries": entries,
                                     "nativeReadMs": Int((ProcessInfo.processInfo.systemUptime - start) * 1000)]
        result["directoryLabel"] = segments.last ?? record.label
        if known != nil { result["kept"] = kept }
        return result
    }

    /// nil when nothing is there.
    func entry(_ record: FolderRecord, path: String, link: SmbLink) throws -> SmbEntry? {
        let full = try Self.safe(Self.join(record.path ?? "", path))
        do {
            let stat = try link.run(try account(record), stage: "stat") { try await $0.fileStat(path: full) }
            return SmbEntry(size: stat.size, isDirectory: stat.isDirectory,
                            created: stat.creationTime, modified: stat.lastWriteTime)
        } catch let failure as SmbFailure where failure.kind == "folderMissing" {
            return nil
        }
    }

    func lease(_ record: FolderRecord, path: String, expected: String?, operation: String) throws -> MediaLease {
        let link = operation == "thumbnail" || operation == "coverImage" || operation == "livePreview" ? pictures : media
        guard let found = try entry(record, path: path, link: link), !found.isDirectory,
              expected == nil || expected == found.identity else {
            throw tidyinGaveUp(FolderError.invalidChild)
        }
        let full = try Self.safe(Self.join(record.path ?? "", path))
        return MediaLease(remote: SmbFile(link: link, account: try account(record), path: full, entry: found))
    }
}
