import CryptoKit
import Darwin
import Foundation

enum FileCopyError: Error {
    case unsafeFile
    case conflictingDestination
    case insufficientCapacity
    case changedDuringCopy
    case verificationFailed
}

struct VerifiedCopy {
    let size: UInt64
    let sha256: String
    let fingerprint: String
}

enum VerifiedFileCopy {
    private static let bufferSize = 1024 * 1024

    static func removeExternalOriginal(source: URL, root: URL, destination: RelativeFileAddress,
                                       destinationIdentity: String, digest: String) throws -> Bool {
        let boundary = root.resolvingSymlinksInPath().standardizedFileURL.pathComponents
        let originalPath = source.resolvingSymlinksInPath().standardizedFileURL.pathComponents
        // Managed originals are handled by the trash workflow.
        guard !originalPath.starts(with: boundary) else { return tidyinFailed("removeImportedOriginal", "managedOriginal", false) }
        guard !digest.isEmpty else { return tidyinFailed("removeImportedOriginal", "noDigest", false) }
        let parent = try destination.openParent(in: root)
        defer { close(parent) }
        guard ExclusiveMove.indexIdentity(directory: parent, name: destination.name) == destinationIdentity else {
            return tidyinFailed("removeImportedOriginal", "copyIdentity", false)
        }
        let descriptor = openat(parent, destination.name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard descriptor >= 0 else { return tidyinFailed("removeImportedOriginal", "openCopy", false, code: errno) }
        let retained = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        var retainedInfo = stat()
        guard fstat(descriptor, &retainedInfo) == 0, isRegular(retainedInfo) else { return tidyinFailed("removeImportedOriginal", "statCopy", false) }

        var coordinatorError: NSError?
        var result: Result<Bool, Error>?
        let copy = destination.url(in: root)
        NSFileCoordinator().coordinate(readingItemAt: copy, options: [], writingItemAt: source, options: .forDeleting,
                                       error: &coordinatorError) { kept, original in
            result = Result {
                guard kept.standardizedFileURL == copy.standardizedFileURL,
                      original.standardizedFileURL == source.standardizedFileURL else { return tidyinFailed("removeImportedOriginal", "coordinatedElsewhere", false) }
                let sourceParent = open(original.deletingLastPathComponent().path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
                guard sourceParent >= 0 else { return tidyinFailed("removeImportedOriginal", "openSourceFolder", false, code: errno) }
                defer { close(sourceParent) }
                let name = original.lastPathComponent
                let fd = openat(sourceParent, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
                guard fd >= 0 else { return tidyinFailed("removeImportedOriginal", "openOriginal", false, code: errno) }
                let incoming = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
                var originalInfo = stat()
                guard fstat(fd, &originalInfo) == 0, isRegular(originalInfo),
                      originalInfo.st_size == retainedInfo.st_size else { return tidyinFailed("removeImportedOriginal", "originalSize", false) }
                var observed = SHA256()
                while true {
                    let first = try incoming.read(upToCount: bufferSize) ?? Data()
                    let second = try retained.read(upToCount: bufferSize) ?? Data()
                    guard first == second else { return tidyinFailed("removeImportedOriginal", "contentDiffers", false) }
                    if first.isEmpty { break }
                    observed.update(data: first)
                }
                var afterOriginal = stat(), afterCopy = stat()
                guard observed.finalize().map({ String(format: "%02x", $0) }).joined() == digest,
                      fstat(fd, &afterOriginal) == 0, unchanged(originalInfo, afterOriginal),
                      fstat(descriptor, &afterCopy) == 0, unchanged(retainedInfo, afterCopy),
                      sameFile(parent: sourceParent, name: name, descriptor: fd),
                      sameFile(parent: parent, name: destination.name, descriptor: descriptor),
                      ExclusiveMove.indexIdentity(directory: parent, name: destination.name) == destinationIdentity else {
                    return tidyinFailed("removeImportedOriginal", "changedAfterCompare", false)
                }
                guard unlinkat(sourceParent, name, 0) == 0 else { return tidyinFailed("removeImportedOriginal", "unlinkOriginal", false, code: errno) }
                return true
            }
        }
        if let coordinatorError { throw coordinatorError }
        return try result?.get() ?? false
    }

    static func identical(root: URL, first: RelativeFileAddress, second: RelativeFileAddress,
                          firstIdentity: String, secondIdentity: String) throws -> Bool {
        let left = try first.openParent(in: root)
        defer { close(left) }
        let right = try second.openParent(in: root)
        defer { close(right) }
        guard ExclusiveMove.indexIdentity(directory: left, name: first.name) == firstIdentity,
              ExclusiveMove.indexIdentity(directory: right, name: second.name) == secondIdentity else {
            throw tidyinFailed("sameImportedBytes", "identityBefore", FileCopyError.changedDuringCopy)
        }
        let flags = O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC
        let leftFD = openat(left, first.name, flags)
        guard leftFD >= 0 else { throw tidyinGaveUp(fileSystemError()) }
        let input = FileHandle(fileDescriptor: leftFD, closeOnDealloc: true)
        let rightFD = openat(right, second.name, flags)
        guard rightFD >= 0 else { throw tidyinGaveUp(fileSystemError()) }
        let candidate = FileHandle(fileDescriptor: rightFD, closeOnDealloc: true)
        var a = stat(), b = stat()
        guard fstat(leftFD, &a) == 0, fstat(rightFD, &b) == 0 else { throw tidyinGaveUp(fileSystemError()) }
        guard isRegular(a), isRegular(b) else { throw tidyinGaveUp(FileCopyError.unsafeFile) }
        var identical = a.st_size == b.st_size
        while identical {
            let lhs = try input.read(upToCount: bufferSize) ?? Data()
            let rhs = try candidate.read(upToCount: bufferSize) ?? Data()
            if lhs != rhs { identical = false; break }
            if lhs.isEmpty { break }
        }
        var currentA = stat(), currentB = stat()
        guard fstat(leftFD, &currentA) == 0, fstat(rightFD, &currentB) == 0,
              unchanged(a, currentA), unchanged(b, currentB),
              sameFile(parent: left, name: first.name, descriptor: leftFD),
              sameFile(parent: right, name: second.name, descriptor: rightFD),
              ExclusiveMove.indexIdentity(directory: left, name: first.name) == firstIdentity,
              ExclusiveMove.indexIdentity(directory: right, name: second.name) == secondIdentity else {
            throw tidyinFailed("sameImportedBytes", "changedWhileComparing", FileCopyError.changedDuringCopy)
        }
        return identical
    }

    static func discard(root: URL, staged: RelativeFileAddress, identity: String) throws -> Bool {
        guard staged.name.range(of: "^\\.tidyin-import-[a-f0-9]{32}\\.partial$", options: .regularExpression) != nil else {
            return tidyinFailed("discardStagedImport", "notStagedName", false)
        }
        let parent = try staged.openParent(in: root)
        defer { close(parent) }
        guard ExclusiveMove.indexIdentity(directory: parent, name: staged.name) == identity else { return tidyinFailed("discardStagedImport", "identity", false) }
        if identity.hasPrefix("folder:") {
            let quarantine = try RelativeFileAddress((Array(staged.segments.dropLast()) + [
                ".tidyin-clean-" + UUID().uuidString
            ]).joined(separator: "/"))
            try ExclusiveMove.move(root: root, source: staged, destination: quarantine, expected: identity)
            guard case .present(let observed) = ExclusiveMove.observe(root: root, address: quarantine),
                  observed == identity else { return tidyinFailed("discardStagedImport", "quarantineIdentity", false) }
            try FileManager.default.removeItem(at: quarantine.url(in: root))
            return true
        }
        guard unlinkat(parent, staged.name, 0) == 0 else { return tidyinFailed("discardStagedImport", "unlink", false, code: errno) }
        return true
    }

    /// The caller coordinates the security-scoped source and owns the staging directory.
    /// The temporary destination is exclusively created and the original is only opened for reading.
    static func stage(
        source: URL, root: URL, temporary: RelativeFileAddress,
        checkCancellation: () throws -> Void, progress: (UInt64, UInt64) -> Void
    ) throws -> VerifiedCopy {
        try checkCancellation()
        let inputFD = open(source.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard inputFD >= 0 else { throw tidyinGaveUp(fileSystemError()) }
        let input = FileHandle(fileDescriptor: inputFD, closeOnDealloc: true)
        var original = stat()
        guard fstat(inputFD, &original) == 0 else { throw tidyinGaveUp(fileSystemError()) }
        guard isRegular(original), original.st_size >= 0 else { throw tidyinGaveUp(FileCopyError.unsafeFile) }
        let size = UInt64(original.st_size)

        let parent = try temporary.openParent(in: root)
        defer { close(parent) }
        var capacity = statfs()
        if fstatfs(parent, &capacity) == 0 {
            let (available, overflow) = UInt64(capacity.f_bavail).multipliedReportingOverflow(by: UInt64(capacity.f_bsize))
            if !overflow && available < size { throw FileCopyError.insufficientCapacity }
        }
        let outputFD = openat(parent, temporary.name, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, mode_t(0o600))
        guard outputFD >= 0 else {
            if errno == EEXIST { throw FileCopyError.conflictingDestination }
            if errno == ENOSPC { throw FileCopyError.insufficientCapacity }
            throw fileSystemError()
        }
        let output = FileHandle(fileDescriptor: outputFD, closeOnDealloc: true)
        var committed = false
        defer {
            if !committed { removeOwnedFile(parent: parent, name: temporary.name, descriptor: outputFD) }
            tidyinCleanup("import", "closeOutput") { try output.close() }
            tidyinCleanup("import", "closeInput") { try input.close() }
        }

        var sourceDigest = SHA256()
        var copied: UInt64 = 0
        while true {
            try checkCancellation()
            guard let data = try input.read(upToCount: bufferSize), !data.isEmpty else { break }
            guard UInt64(data.count) <= size - copied else { throw tidyinFailed("import", "grewWhileCopying", FileCopyError.changedDuringCopy) }
            try output.write(contentsOf: data)
            sourceDigest.update(data: data)
            copied += UInt64(data.count)
            progress(copied, size)
        }
        guard copied == size else { throw tidyinFailed("import", "shortRead", FileCopyError.changedDuringCopy) }
        try output.synchronize()
        try output.seek(toOffset: 0)
        var copyDigest = SHA256()
        var verified: UInt64 = 0
        while true {
            try checkCancellation()
            guard let data = try output.read(upToCount: bufferSize), !data.isEmpty else { break }
            guard UInt64(data.count) <= size - verified else { throw tidyinFailed("import", "copyTooLong", FileCopyError.verificationFailed) }
            verified += UInt64(data.count)
            copyDigest.update(data: data)
        }
        let digest = sourceDigest.finalize()
        try checkCancellation()
        var current = stat()
        guard fstat(inputFD, &current) == 0, unchanged(original, current) else {
            throw tidyinFailed("import", "sourceChangedAfterCopy", FileCopyError.changedDuringCopy)
        }
        guard verified == size, copyDigest.finalize() == digest,
              let fingerprint = ExclusiveMove.indexIdentity(directory: parent, name: temporary.name),
              sameFile(parent: parent, name: temporary.name, descriptor: outputFD) else {
            throw tidyinFailed("import", "copyNotVerified", FileCopyError.verificationFailed)
        }
        committed = true
        return VerifiedCopy(size: size, sha256: digest.map { String(format: "%02x", $0) }.joined(), fingerprint: fingerprint)
    }

    private static func isRegular(_ info: stat) -> Bool {
        (Int32(info.st_mode) & Int32(S_IFMT)) == Int32(S_IFREG)
    }

    private static func unchanged(_ before: stat, _ after: stat) -> Bool {
        before.st_dev == after.st_dev && before.st_ino == after.st_ino && before.st_size == after.st_size
            && before.st_mtimespec.tv_sec == after.st_mtimespec.tv_sec
            && before.st_mtimespec.tv_nsec == after.st_mtimespec.tv_nsec
            && before.st_ctimespec.tv_sec == after.st_ctimespec.tv_sec
            && before.st_ctimespec.tv_nsec == after.st_ctimespec.tv_nsec
    }

    private static func sameFile(parent: Int32, name: String, descriptor: Int32) -> Bool {
        var openFile = stat()
        var namedFile = stat()
        return fstat(descriptor, &openFile) == 0
            && fstatat(parent, name, &namedFile, AT_SYMLINK_NOFOLLOW) == 0
            && isRegular(namedFile) && openFile.st_dev == namedFile.st_dev && openFile.st_ino == namedFile.st_ino
    }

    private static func removeOwnedFile(parent: Int32, name: String, descriptor: Int32) {
        if sameFile(parent: parent, name: name, descriptor: descriptor) {
            _ = unlinkat(parent, name, 0)
        }
    }
}
