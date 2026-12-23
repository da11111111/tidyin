import Darwin
import Foundation

enum ExclusiveMoveError: Error {
    case invalidPath
    case sourceChanged
    case unavailable
}

func fileSystemError(_ code: Int32 = errno) -> POSIXError {
    POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)
}

/// The app keeps its own trash. A path starting with its folder name is found there, so
/// moving, restoring, previewing and purging work as they do inside the selected folder.
enum AppTrash {
    static let directory: URL = {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        var url = support.appendingPathComponent("tidyin-trash", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
            // Deleted files must not take up the user's iCloud backup.
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try url.setResourceValues(values)
        } catch { tidyinDiagnostic("trash", "appDirectory", error) }
        return url
    }()

    /// A rename cannot leave its volume, so nothing on another one can be kept here.
    static func sharesVolume(_ root: URL) -> Bool {
        var mine = stat()
        var other = stat()
        guard stat(directory.path, &mine) == 0, stat(root.path, &other) == 0 else { return tidyinGaveUp(true) }
        return mine.st_dev == other.st_dev
    }

    static func holds(_ segments: [String]) -> Bool {
        segments.first?.range(of: "^\\.tidyin-apptrash-[a-f0-9]{32}$", options: .regularExpression) != nil
    }
}

struct RelativeFileAddress {
    let segments: [String]

    init(_ value: String) throws {
        let parts = value.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !parts.isEmpty, parts.allSatisfy({
            !$0.isEmpty && $0 != "." && $0 != ".." && !$0.contains("\0")
        }) else { throw tidyinGaveUp(ExclusiveMoveError.invalidPath) }
        segments = parts
    }

    var name: String { segments[segments.count - 1] }

    private func base(_ root: URL) -> URL {
        AppTrash.holds(segments) ? AppTrash.directory : root
    }

    func url(in root: URL) -> URL {
        segments.reduce(base(root)) { $0.appendingPathComponent($1) }
    }

    func openParent(in root: URL) throws -> Int32 {
        let flags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
        var directory = open(base(root).path, flags)
        guard directory >= 0 else { throw tidyinGaveUp(fileSystemError()) }
        for segment in segments.dropLast() {
            let next = openat(directory, segment, flags)
            let failure = next < 0 ? fileSystemError() : nil
            close(directory)
            if let failure { throw failure }
            directory = next
        }
        return directory
    }
}

enum FileEvidence {
    case present(String?)
    case absent
    case unknown

    var result: [String: Any] {
        switch self {
        case .present(let fingerprint):
            let identity: Any = fingerprint.map { $0 as Any } ?? NSNull()
            return ["state": "present", "fingerprint": identity]
        case .absent:
            return ["state": "absent"]
        case .unknown:
            return ["state": "unknown"]
        }
    }
}

enum ExclusiveMove {
    /** A folder reached over the network keeps nothing once deleted. The Files app
     * mounts SMB shares under its smbclientd directory. */
    static func isNetworkLocation(_ root: URL) -> Bool {
        if root.path.contains("/com.apple.filesystems.smbclientd/") { return true }
        return (try? root.resourceValues(forKeys: [.volumeIsLocalKey]))?.volumeIsLocal == false
    }

    /** Same entry apart from the device and file numbers, which SMB may change between connections.
     * Mirrors sameEntryIdentity in fileIdentity.ts. */
    static func sameEntry(_ seen: String?, _ saved: String) -> Bool {
        guard let seen else { return false }
        if seen == saved { return true }
        let left = seen.split(separator: ":", omittingEmptySubsequences: false)
        let right = saved.split(separator: ":", omittingEmptySubsequences: false)
        let device: Int
        if left.first == "folder", left.count == 5 { device = 1 } else if left.count == 7 { device = 0 } else { return false }
        return left.count == right.count
            && left.indices.allSatisfy { $0 == device || $0 == device + 1 || left[$0] == right[$0] }
    }

    /** The same test as isNetworkLocation, for an open directory. */
    private static func isNetworkDirectory(_ directory: Int32) -> Bool {
        var path = [CChar](repeating: 0, count: Int(MAXPATHLEN))
        let named = path.withUnsafeMutableBytes { fcntl(directory, F_GETPATH, $0.baseAddress!) }
        if named != -1, String(cString: path).contains("/com.apple.filesystems.smbclientd/") { return true }
        var volume = statfs()
        return fstatfs(directory, &volume) == 0 && volume.f_flags & UInt32(MNT_LOCAL) == 0
    }

    private static func observe(directory: Int32, name: String, includeFolders: Bool = false) -> FileEvidence {
        var info = stat()
        guard fstatat(directory, name, &info, AT_SYMLINK_NOFOLLOW) == 0 else {
            let code = errno
            return code == ENOENT ? .absent : tidyinFailed("observeFile", "stat", .unknown, code: code)
        }
        let kind = Int32(info.st_mode) & Int32(S_IFMT)
        // A network share hands out another file number on a later look and another
        // device number after reconnecting, so neither is part of the identity (F20).
        let network = isNetworkDirectory(directory)
        let number: UInt64 = network ? 0 : UInt64(info.st_ino)
        let device: Int32 = network ? 0 : info.st_dev
        if includeFolders, kind == Int32(S_IFDIR), info.st_ino != 0, info.st_birthtimespec.tv_sec > 0 {
            return .present("folder:\(device):\(number):\(info.st_birthtimespec.tv_sec):\(info.st_birthtimespec.tv_nsec)")
        }
        guard kind == Int32(S_IFREG) else { return .present(nil) }
        guard info.st_ino != 0, info.st_birthtimespec.tv_sec > 0 else { return .present(nil) }
        let fingerprint = [
            String(device), String(number), String(info.st_size),
            String(info.st_birthtimespec.tv_sec), String(info.st_birthtimespec.tv_nsec),
            String(info.st_mtimespec.tv_sec), String(info.st_mtimespec.tv_nsec),
        ].joined(separator: ":")
        return .present(fingerprint)
    }

    static func observe(root: URL, address: RelativeFileAddress) -> FileEvidence {
        guard let directory = diagnosticOptional("observeFile", "openParent", ignoreMissing: true, {
            try address.openParent(in: root)
        }) else { return tidyinGaveUp(.unknown) }
        defer { close(directory) }
        return observe(directory: directory, name: address.name, includeFolders: true)
    }

    static func indexIdentity(directory: Int32, name: String) -> String? {
        guard directory >= 0, case .present(let fingerprint) = observe(
            directory: directory, name: name, includeFolders: true
        ) else { return tidyinGaveUp(nil) }
        return fingerprint
    }

    static func createFolder(root: URL, address: RelativeFileAddress) throws {
        let parent = address.url(in: root).deletingLastPathComponent()
        var error: NSError?
        var result: Result<Void, Error>?
        NSFileCoordinator().coordinate(writingItemAt: parent, options: [], error: &error) { coordinated in
            result = Result {
                guard coordinated.resolvingSymlinksInPath().standardizedFileURL == parent.resolvingSymlinksInPath().standardizedFileURL else {
                    throw tidyinFailed("createFolder", "otherParent", ExclusiveMoveError.unavailable)
                }
                let fd = try address.openParent(in: root)
                defer { close(fd) }
                guard mkdirat(fd, address.name, mode_t(0o700)) == 0 else {
                    let code = errno
                    throw tidyinFailed("createFolder", "makeFolder", fileSystemError(code), code: code)
                }
            }
        }
        if let error { throw error }
        guard let result else { throw tidyinFailed("createFolder", "notCoordinated", ExclusiveMoveError.unavailable) }
        try result.get()
    }

    static func move(root: URL, source: RelativeFileAddress,
                     destination: RelativeFileAddress, expected: String) throws {
        guard !expected.isEmpty, !destination.segments.starts(with: source.segments) else {
            throw tidyinFailed("moveExclusive", "intoItself", ExclusiveMoveError.invalidPath)
        }
        let sourceURL = source.url(in: root)
        let destinationURL = destination.url(in: root)
        let coordinator = NSFileCoordinator()
        var coordinationError: NSError?
        var moved = false
        var moveError: Error?
        coordinator.coordinate(writingItemAt: sourceURL, options: .forMoving,
                               writingItemAt: destinationURL, options: [],
                               error: &coordinationError) { coordinatedSource, coordinatedDestination in
            do {
                guard coordinatedSource.resolvingSymlinksInPath().standardizedFileURL
                        == sourceURL.resolvingSymlinksInPath().standardizedFileURL,
                      coordinatedDestination.resolvingSymlinksInPath().standardizedFileURL
                        == destinationURL.resolvingSymlinksInPath().standardizedFileURL else {
                    throw tidyinFailed("moveExclusive", "coordinatedElsewhere", ExclusiveMoveError.unavailable)
                }
                let from = try source.openParent(in: root)
                defer { close(from) }
                let to = try destination.openParent(in: root)
                defer { close(to) }
                guard case .present(let seen) = observe(directory: from, name: source.name, includeFolders: true) else {
                    throw tidyinFailed("moveExclusive", "sourceNotSeen", ExclusiveMoveError.sourceChanged)
                }
                guard seen == expected else { throw tidyinFailed("moveExclusive", "sourceDiffers", ExclusiveMoveError.sourceChanged) }
                guard case .absent = observe(directory: to, name: destination.name) else {
                    throw tidyinFailed("moveExclusive", "destinationTaken", ExclusiveMoveError.unavailable)
                }
                try renameExclusive(from, source.name, to, destination.name)
                coordinator.item(at: coordinatedSource, didMoveTo: coordinatedDestination)
                moved = true
            } catch {
                moveError = error
            }
        }
        if let moveError { throw moveError }
        if let coordinationError { throw coordinationError }
        guard moved else { throw tidyinFailed("moveExclusive", "notCoordinated", ExclusiveMoveError.unavailable) }
    }

    // The log tells which step a share refused.
    private static func claimFailure(_ stage: String) -> POSIXError {
        let failure = fileSystemError()
        tidyinDiagnostic("moveExclusive", stage, failure)
        return failure
    }

    private static func renameExclusive(_ from: Int32, _ name: String,
                                        _ to: Int32, _ newName: String) throws {
        if renameatx_np(from, name, to, newName, UInt32(RENAME_EXCL)) == 0 { return }
        guard errno == ENOTSUP else { throw claimFailure("rename") }
        // SMB has no exclusive rename. Claim the new name first, which fails when
        // it is already taken, then rename over the empty item made here.
        var info = stat()
        guard fstatat(from, name, &info, AT_SYMLINK_NOFOLLOW) == 0 else { throw claimFailure("statSource") }
        let isFolder = (info.st_mode & S_IFMT) == S_IFDIR
        if isFolder {
            guard mkdirat(to, newName, mode_t(0o700)) == 0 else { throw claimFailure("claimFolder") }
        } else {
            let claim = openat(to, newName, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, mode_t(0o600))
            guard claim >= 0 else { throw claimFailure("claimFile") }
            close(claim)
        }
        guard renameat(from, name, to, newName) == 0 else {
            let failure = claimFailure("replaceClaim")
            // Remove the claim only while it is still empty.
            var left = stat()
            if isFolder {
                _ = unlinkat(to, newName, AT_REMOVEDIR)
            } else if fstatat(to, newName, &left, AT_SYMLINK_NOFOLLOW) == 0, left.st_size == 0 {
                _ = unlinkat(to, newName, 0)
            }
            throw failure
        }
    }
}
