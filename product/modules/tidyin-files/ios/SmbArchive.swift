import Foundation
import SMBClient

/// Compressing and extracting on a share. The work is done on the device, and the share is
/// written once: the finished result goes into a name only this app uses and is then renamed.
/// What was there is removed only afterwards, and only what went into or came from that result.
extension SmbShare {
    private static let stagingName = "^\\.tidyin-import-[a-f0-9]{32}\\.partial$"

    static func isStaging(_ path: String) -> Bool {
        (path as NSString).lastPathComponent.range(of: stagingName, options: .regularExpression) != nil
    }

    private func full(_ record: FolderRecord, _ path: String) throws -> String {
        try Self.safe(Self.join(record.path ?? "", path))
    }

    /// Long enough for a slow connection, so that only a stalled one is given up on.
    private static func patience(_ bytes: UInt64) -> Double { max(120, Double(bytes) / 250_000) }

    /// Copies a file, or a folder with everything shown in it, onto the device.
    func fetch(_ record: FolderRecord, path: String, expected: String?, to local: URL,
               checkCancellation: () throws -> Void, received: (UInt64) -> Void) throws {
        try checkCancellation()
        guard let found = try entry(record, path: path, link: archive),
              expected == nil || expected == found.identity else {
            throw tidyinGaveUp(ExclusiveMoveError.sourceChanged)
        }
        try copy(record, path: path, found: found, to: local,
                 checkCancellation: checkCancellation, received: received)
    }

    private func copy(_ record: FolderRecord, path: String, found: SmbEntry, to local: URL,
                      checkCancellation: () throws -> Void, received: (UInt64) -> Void) throws {
        try checkCancellation()
        let remote = try full(record, path)
        fetched.append((path, found.identity, found.isDirectory))
        if !found.isDirectory {
            try fetchFile(record, remote: remote, size: found.size, to: local)
            received(found.size)
            return
        }
        try FileManager.default.createDirectory(at: local, withIntermediateDirectories: false)
        let children = try archive.run(try account(record), stage: "list", seconds: 120) {
            try await $0.listDirectory(path: remote)
        }.filter(Self.visible)
        for child in children {
            try ArchiveOutput.validate(child.name, directory: false)
            // The listing already says what a stat of each one would.
            let listed = SmbEntry(size: child.size, isDirectory: child.isDirectory,
                                  created: child.creationTime, modified: child.lastWriteTime)
            try copy(record, path: path + "/" + child.name, found: listed,
                     to: local.appendingPathComponent(child.name),
                     checkCancellation: checkCancellation, received: received)
        }
    }

    private func fetchFile(_ record: FolderRecord, remote: String, size: UInt64, to local: URL) throws {
        try archive.run(try account(record), stage: "download", seconds: Self.patience(size)) {
            try await $0.download(path: remote, localPath: local, overwrite: true)
        }
        let written = try local.resourceValues(forKeys: [.fileSizeKey]).fileSize
        guard let written, written == Int(size) else { throw SmbFailure("disconnected", "shortRead") }
    }

    /// Removes for good what the last archive operation read, once its result is published.
    /// A file that changed since, or one that arrived in a folder since, stays.
    func retireFetched(_ record: FolderRecord) -> String {
        let items = fetched
        fetched = []
        var removed = 0
        // Files first, then folders from the deepest up, each only when nothing of anyone's is left in it.
        for item in items.filter({ !$0.isDirectory }) + items.filter({ $0.isDirectory }).reversed() {
            let done = diagnosticOptional("smbArchive", "retire") { () -> Bool in
                guard try entry(record, path: item.path, link: archive)?.identity == item.identity else { return false }
                let remote = try full(record, item.path)
                if !item.isDirectory {
                    try archive.run(try account(record), stage: "retire") { try await $0.deleteFile(path: remote) }
                    return true
                }
                let left = try archive.run(try account(record), stage: "list", seconds: 120) {
                    try await $0.listDirectory(path: remote)
                }.map(\.name).filter { $0 != "." && $0 != ".." }
                guard left.allSatisfy(Self.isJunk) else { return false }
                try archive.run(try account(record), stage: "retire") { try await $0.deleteDirectory(path: remote) }
                return true
            }
            if done == true { removed += 1 }
        }
        return removed == 0 ? "blocked" : removed == items.count ? "committed" : "partial"
    }

    /// Files that Windows and macOS make by themselves.
    private static func isJunk(_ name: String) -> Bool {
        ["thumbs.db", "desktop.ini", ".ds_store"].contains(name.lowercased())
    }

    /// Puts what was made on the device under a staging name and checks every size.
    /// Returns the identity of what is now on the share.
    func put(_ record: FolderRecord, local: URL, staged: String,
             checkCancellation: () throws -> Void, sent: (UInt64) -> Void) throws -> String {
        guard Self.isStaging(staged), try entry(record, path: staged, link: archive) == nil else {
            throw tidyinGaveUp(FileCopyError.unsafeFile)
        }
        var complete = false
        defer {
            if !complete {
                _ = diagnosticOptional("smbArchive", "discardStaging") { try discard(record, staged: staged) }
            }
        }
        try putItem(record, local: local, remote: try full(record, staged),
                    checkCancellation: checkCancellation, sent: sent)
        guard let result = try entry(record, path: staged, link: archive) else {
            throw tidyinGaveUp(ZipExtraction.Failure.verification)
        }
        complete = true
        return result.identity
    }

    private func putItem(_ record: FolderRecord, local: URL, remote: String,
                         checkCancellation: () throws -> Void, sent: (UInt64) -> Void) throws {
        try checkCancellation()
        let values = try local.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey])
        if values.isDirectory != true {
            let size = UInt64(values.fileSize ?? 0)
            // Fails rather than replacing anything already there.
            try archive.run(try account(record), stage: "upload", seconds: Self.patience(size)) {
                try await $0.upload(localPath: local, remotePath: remote)
            }
            let stat = try archive.run(try account(record), stage: "verify") { try await $0.fileStat(path: remote) }
            guard stat.size == size else { throw tidyinGaveUp(ZipExtraction.Failure.verification) }
            sent(size)
            return
        }
        _ = try archive.run(try account(record), stage: "createFolder") {
            try await $0.createDirectory(path: remote)
        }
        for name in try FileManager.default.contentsOfDirectory(atPath: local.path) {
            try putItem(record, local: local.appendingPathComponent(name), remote: remote + "/" + name,
                        checkCancellation: checkCancellation, sent: sent)
        }
    }

    /// Removes a result that was never published. Only the app's own staging names qualify.
    func discard(_ record: FolderRecord, staged: String) throws {
        guard Self.isStaging(staged), let found = try entry(record, path: staged, link: archive) else { return }
        let remote = try full(record, staged)
        try archive.run(try account(record), stage: "discard", seconds: 600) { client -> Void in
            if found.isDirectory { try await client.deleteDirectory(path: remote) }
            else { try await client.deleteFile(path: remote) }
        }
    }

    /// Gives a finished result its name. This is the only rename made on a share.
    func publish(_ record: FolderRecord, staged: String, destination: String, expected: String) throws {
        guard Self.isStaging(staged), try entry(record, path: staged, link: archive)?.identity == expected,
              try entry(record, path: destination, link: archive) == nil else {
            throw tidyinGaveUp(ExclusiveMoveError.sourceChanged)
        }
        let from = try full(record, staged), to = try full(record, destination)
        _ = try archive.run(try account(record), stage: "publish") { try await $0.move(from: from, to: to) }
    }
}
