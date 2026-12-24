import Foundation
import SMBClient

/// Changing a share on request: renaming, moving, new folders, adding files and removing for good.
/// Offered only where the server says this account may write. Every step checks first that the
/// entry is still the one that was on screen, and nothing already there is replaced.
extension SmbShare {
    /// Adding files, adding folders, and deleting either the entry or what a folder holds.
    static func allowsChanges(_ access: UInt32) -> Bool {
        access & 0x0000_0002 != 0 && access & 0x0000_0004 != 0 && access & (0x0001_0000 | 0x0000_0040) != 0
    }

    /// nil until the share has been opened on this connection.
    func writable(_ record: FolderRecord) -> Bool {
        guard let server = record.server, let share = record.share,
              let access = browse.access(server: server, share: share) else { return false }
        return Self.allowsChanges(access)
    }

    /// The server refused the last write for this account.
    func writeDenied(_ record: FolderRecord) -> Bool {
        guard let server = record.server, let share = record.share else { return false }
        return archive.lastFailure(server: server, share: share)?["reason"] == "denied"
    }

    private func remotePath(_ record: FolderRecord, _ path: String) throws -> String {
        try Self.safe(Self.join(record.path ?? "", path))
    }

    /// Renames or moves one entry. A name that is taken is left alone.
    func move(_ record: FolderRecord, source: String, destination: String, expected: String) throws {
        // Windows names differ only in case, so that alone is a rename of the same entry.
        let from = source.lowercased(), to = destination.lowercased()
        let caseOnly = from == to && source != destination
        guard !expected.isEmpty, source != destination, !to.hasPrefix(from + "/") else {
            throw tidyinGaveUp(ExclusiveMoveError.invalidPath)
        }
        guard let found = try entry(record, path: source, link: archive),
              ExclusiveMove.sameEntry(found.identity, expected) else {
            throw tidyinGaveUp(ExclusiveMoveError.sourceChanged)
        }
        if !caseOnly, try entry(record, path: destination, link: archive) != nil {
            throw tidyinGaveUp(ExclusiveMoveError.unavailable)
        }
        let old = try remotePath(record, source), new = try remotePath(record, destination)
        _ = try archive.run(try account(record), stage: "move") { try await $0.move(from: old, to: new) }
    }

    func createFolder(_ record: FolderRecord, path: String) throws {
        guard try entry(record, path: path, link: archive) == nil else {
            throw tidyinGaveUp(ExclusiveMoveError.unavailable)
        }
        let remote = try remotePath(record, path)
        _ = try archive.run(try account(record), stage: "createFolder") { try await $0.createDirectory(path: remote) }
    }

    private func children(_ record: FolderRecord, _ path: String) throws -> [File] {
        let remote = try remotePath(record, path)
        return try archive.run(try account(record), stage: "list", seconds: 120) {
            try await $0.listDirectory(path: remote)
        }.filter { $0.name != "." && $0.name != ".." }
    }

    /// What is under one trash entry, parents first. Anything that is not in the manifest stops it,
    /// except the files Windows and macOS make by themselves.
    private func ownedEntries(_ record: FolderRecord, path: String, owner: String,
                              manifest: [String: String]) throws -> [(path: String, identity: String, isDirectory: Bool)] {
        let parts = path.split(separator: "/").map(String.init)
        guard parts.count == 2,
              parts[0].range(of: "^\\.tidyin-trash-[a-f0-9]{32}$", options: .regularExpression) != nil,
              owner.hasPrefix("folder:"), manifest[parts[1]] != nil,
              manifest.keys.allSatisfy({ $0 == parts[1] || $0.hasPrefix(parts[1] + "/") }),
              let container = try entry(record, path: parts[0], link: archive),
              ExclusiveMove.sameEntry(container.identity, owner) else {
            throw tidyinGaveUp(TrashPurge.Failure.unknownContents)
        }
        var queue = [path], checked = [(path: String, identity: String, isDirectory: Bool)]()
        while let current = queue.popLast() {
            let key = String(current.dropFirst(parts[0].count + 1))
            guard let found = try entry(record, path: current, link: archive) else { continue }
            guard let expected = manifest[key], ExclusiveMove.sameEntry(found.identity, expected) else {
                throw tidyinGaveUp(TrashPurge.Failure.unknownContents)
            }
            checked.append((current, found.identity, found.isDirectory))
            if found.isDirectory {
                for child in try children(record, current)
                    where manifest[key + "/" + child.name] != nil || !Self.isJunk(child.name) {
                    queue.append(current + "/" + child.name)
                }
            }
        }
        return checked
    }

    func trashMatches(_ record: FolderRecord, path: String, owner: String, manifest: [String: String]) throws -> Bool {
        try ownedEntries(record, path: path, owner: owner, manifest: manifest).count == manifest.count
    }

    /// Removes one trash entry for good: files first, then each folder once it is empty.
    func purge(_ record: FolderRecord, path: String, owner: String, manifest: [String: String]) -> TrashPurge.Outcome {
        var removed = false
        do {
            let checked = try ownedEntries(record, path: path, owner: owner, manifest: manifest)
            for item in checked.filter({ !$0.isDirectory }) + checked.filter({ $0.isDirectory }).reversed() {
                guard try entry(record, path: item.path, link: archive)?.identity == item.identity else {
                    throw tidyinGaveUp(TrashPurge.Failure.unknownContents)
                }
                let remote = try remotePath(record, item.path)
                if item.isDirectory {
                    // The library's folder removal takes everything inside, so look once more.
                    guard try children(record, item.path).allSatisfy({ Self.isJunk($0.name) }) else {
                        throw tidyinGaveUp(TrashPurge.Failure.unknownContents)
                    }
                    try archive.run(try account(record), stage: "remove", seconds: 120) {
                        try await $0.deleteDirectory(path: remote)
                    }
                } else {
                    try archive.run(try account(record), stage: "remove") { try await $0.deleteFile(path: remote) }
                }
                removed = true
            }
            return try entry(record, path: path, link: archive) == nil ? .removed : .pending
        } catch {
            tidyinDiagnostic("smbPurge", "remove", error)
            return removed ? .pending : .unchanged
        }
    }

    /// Copies one file of the share onto the device, only if it is still the expected one.
    /// Returns where it is under `scratch`, which mirrors its path on the share.
    @discardableResult
    func download(_ record: FolderRecord, path: String, expected: String?, under scratch: URL) throws -> URL {
        let local = scratch.appendingPathComponent(path)
        try FileManager.default.createDirectory(at: local.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard let found = try entry(record, path: path, link: archive), !found.isDirectory,
              expected == nil || found.identity == expected else {
            throw tidyinGaveUp(ExclusiveMoveError.sourceChanged)
        }
        let remote = try remotePath(record, path)
        try archive.run(try account(record), stage: "download", seconds: max(120, Double(found.size) / 250_000)) {
            try await $0.download(path: remote, localPath: local, overwrite: true)
        }
        return local
    }
}
