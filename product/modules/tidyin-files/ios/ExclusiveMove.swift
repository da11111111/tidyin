import Darwin
import Foundation

enum ExclusiveMoveError: Error {
    case invalidPath
    case sourceChanged
    case unavailable
}

struct RelativeFileAddress {
    let segments: [String]

    init(_ value: String) throws {
        let parts = value.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !parts.isEmpty, parts.allSatisfy({
            !$0.isEmpty && $0 != "." && $0 != ".." && !$0.contains("\0")
        }) else { throw ExclusiveMoveError.invalidPath }
        segments = parts
    }

    var name: String { segments[segments.count - 1] }

    func url(in root: URL) -> URL {
        segments.reduce(root) { $0.appendingPathComponent($1) }
    }

    func openParent(in root: URL) throws -> Int32 {
        let flags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
        var directory = open(root.path, flags)
        guard directory >= 0 else { throw ExclusiveMoveError.unavailable }
        for segment in segments.dropLast() {
            let next = openat(directory, segment, flags)
            close(directory)
            guard next >= 0 else { throw ExclusiveMoveError.unavailable }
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
    private static func observe(directory: Int32, name: String, includeFolders: Bool = false) -> FileEvidence {
        var info = stat()
        guard fstatat(directory, name, &info, AT_SYMLINK_NOFOLLOW) == 0 else {
            return errno == ENOENT ? .absent : .unknown
        }
        let kind = Int32(info.st_mode) & Int32(S_IFMT)
        if includeFolders, kind == Int32(S_IFDIR), info.st_ino != 0, info.st_birthtimespec.tv_sec > 0 {
            return .present("folder:\(info.st_dev):\(info.st_ino):\(info.st_birthtimespec.tv_sec):\(info.st_birthtimespec.tv_nsec)")
        }
        guard kind == Int32(S_IFREG) else { return .present(nil) }
        guard info.st_ino != 0, info.st_birthtimespec.tv_sec > 0 else { return .present(nil) }
        let fingerprint = [
            String(info.st_dev), String(info.st_ino), String(info.st_size),
            String(info.st_birthtimespec.tv_sec), String(info.st_birthtimespec.tv_nsec),
            String(info.st_mtimespec.tv_sec), String(info.st_mtimespec.tv_nsec),
        ].joined(separator: ":")
        return .present(fingerprint)
    }

    static func observe(root: URL, address: RelativeFileAddress) -> FileEvidence {
        guard let directory = try? address.openParent(in: root) else { return .unknown }
        defer { close(directory) }
        return observe(directory: directory, name: address.name, includeFolders: true)
    }

    static func indexIdentity(directory: Int32, name: String) -> String? {
        guard directory >= 0, case .present(let fingerprint) = observe(
            directory: directory, name: name, includeFolders: true
        ) else { return nil }
        return fingerprint
    }

    static func createFolder(root: URL, address: RelativeFileAddress) throws {
        let parent = address.url(in: root).deletingLastPathComponent()
        var error: NSError?
        var created = false
        NSFileCoordinator().coordinate(writingItemAt: parent, options: [], error: &error) { coordinated in
            guard coordinated.resolvingSymlinksInPath().standardizedFileURL == parent.resolvingSymlinksInPath().standardizedFileURL,
                  let fd = try? address.openParent(in: root) else { return }
            defer { close(fd) }
            created = mkdirat(fd, address.name, mode_t(0o700)) == 0
        }
        guard error == nil, created else { throw ExclusiveMoveError.unavailable }
    }

    static func move(root: URL, source: RelativeFileAddress,
                     destination: RelativeFileAddress, expected: String) throws {
        guard !expected.isEmpty, !destination.segments.starts(with: source.segments) else {
            throw ExclusiveMoveError.invalidPath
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
                    throw ExclusiveMoveError.unavailable
                }
                let from = try source.openParent(in: root)
                defer { close(from) }
                let to = try destination.openParent(in: root)
                defer { close(to) }
                guard case .present(let seen) = observe(directory: from, name: source.name, includeFolders: true),
                      seen == expected else { throw ExclusiveMoveError.sourceChanged }
                guard case .absent = observe(directory: to, name: destination.name) else {
                    throw ExclusiveMoveError.unavailable
                }
                guard renameatx_np(from, source.name, to, destination.name, UInt32(RENAME_EXCL)) == 0 else {
                    // Unsupported or cross-volume moves are left for a separately verified copy workflow.
                    throw ExclusiveMoveError.unavailable
                }
                coordinator.item(at: coordinatedSource, didMoveTo: coordinatedDestination)
                moved = true
            } catch {
                moveError = error
            }
        }
        if let moveError { throw moveError }
        guard coordinationError == nil, moved else { throw ExclusiveMoveError.unavailable }
    }
}
