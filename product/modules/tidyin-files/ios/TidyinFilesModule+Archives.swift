import ExpoModulesCore
import Foundation

extension TidyinFilesModule {
    func stageImportedFile(scope: String, token: String, temporary: String, photoURL: URL?) -> [String: Any] {
        do {
            let address = try RelativeFileAddress(temporary)
            guard address.name.range(of: "^\\.tidyin-import-[a-f0-9]{32}\\.partial$", options: .regularExpression) != nil else {
                throw tidyinGaveUp(FileCopyError.unsafeFile)
            }
            var reportedAt = ProcessInfo.processInfo.systemUptime - 1
            let progress: (UInt64, UInt64) -> Void = { copied, total in
                let now = ProcessInfo.processInfo.systemUptime
                guard now - reportedAt >= 0.2 || copied == total else { return }
                reportedAt = now
                self.sendEvent("onImportProgress", ["id": token, "copied": Double(copied), "total": Double(total)])
            }
            func take(_ root: URL, _ temporary: RelativeFileAddress,
                      _ progress: (UInt64, UInt64) -> Void) throws -> VerifiedCopy {
                if let photoURL {
                    return try importSources.stageRepresentation(photoURL, root: root, temporary: temporary, progress: progress)
                }
                return try importSources.stage(id: token, root: root, temporary: temporary, progress: progress)
            }
            if let record = try bookmark.managedShare(scope) {
                // Checked on the device first, then written to the share once under the app's own name.
                return try withScratch("import") { scratch in
                    let staged = try RelativeFileAddress(address.name)
                    var size: UInt64 = 0
                    let copy = try take(scratch, staged) { copied, total in
                        size = total
                        progress(copied / 2, total)
                    }
                    let identity = try bookmark.share.put(record, local: staged.url(in: scratch), staged: temporary,
                                                          checkCancellation: { try self.importSources.checkCancellation() },
                                                          sent: { _ in })
                    progress(size, size)
                    return ["status": "verified", "fingerprint": identity, "sha256": copy.sha256, "bytes": Double(copy.size)]
                }
            }
            let copy = try bookmark.withSelectedRoot(matching: scope) { try take($0, address, progress) }
            return ["status": "verified", "fingerprint": copy.fingerprint, "sha256": copy.sha256, "bytes": Double(copy.size)]
        } catch {
            return tidyinFailure("import", "stage", error)
        }
    }

    private func withScratch<T>(_ operation: String, _ body: (URL) throws -> T) throws -> T {
        let files = FileManager.default
        let scratch = files.temporaryDirectory.appendingPathComponent("tidyin-\(operation)-" + UUID().uuidString,
                                                                      isDirectory: true)
        try files.createDirectory(at: scratch, withIntermediateDirectories: false)
        defer { tidyinCleanup(operation, "removeScratch") { try files.removeItem(at: scratch) } }
        return try body(scratch)
    }

    /// The same check as on the device, on copies of both files taken from the share.
    func sameShareBytes(_ record: FolderRecord, staged: String, fingerprint: String,
                        candidate: String, candidateIdentity: String) throws -> Bool {
        try withScratch("compare") { scratch in
            let first = try bookmark.share.download(record, path: staged, expected: fingerprint, under: scratch)
            let second = try bookmark.share.download(record, path: candidate, expected: candidateIdentity, under: scratch)
            return FileManager.default.contentsEqual(atPath: first.path, andPath: second.path)
        }
    }

    /// Removes the picked original only after what reached the share reads back as the same bytes.
    func removeShareImportedOriginal(_ record: FolderRecord, token: String, path: String,
                                     identity: String, digest: String) throws -> Bool {
        try withScratch("original") { scratch in
            try bookmark.share.download(record, path: path, expected: identity, under: scratch)
            let address = try RelativeFileAddress(path)
            guard case .present(let copied?) = ExclusiveMove.observe(root: scratch, address: address) else {
                return tidyinGaveUp(false)
            }
            return try importSources.removeOriginal(id: token, root: scratch, destination: address,
                                                    identity: copied, digest: digest)
        }
    }

    func canWriteShare(_ scope: String) -> Bool {
        do {
            guard let record = try bookmark.managedShare(scope) else { return false }
            return bookmark.share.writable(record)
        } catch {
            tidyinDiagnostic("smb", "isWritable", error)
            return false
        }
    }

    func shareRefusedWrite(_ scope: String) -> Bool {
        do {
            guard let record = try bookmark.managedShare(scope) else { return false }
            return bookmark.share.writeDenied(record)
        } catch {
            tidyinDiagnostic("smb", "writeDenied", error)
            return false
        }
    }

    /// The upload to a share has to stop with the rest of the import.
    func stopImport() {
        importSources.cancel()
        bookmark.share.archive.cancel()
    }

    func stageZip(scope: String, temporary: String, entries: [[String: String]]) -> [String: Any] {
        if let record = diagnosticOptional("compress", "share", { try bookmark.managedShare(scope) }) ?? nil {
            return onShare(record, operation: "compress", temporary: temporary, inputs: entries) { scratch, check, progress in
                let root = scratch.appendingPathComponent("in", isDirectory: true)
                let inputs = try entries.map { item -> ZipCreation.Input in
                    guard let path = item["path"], let prefix = item["prefix"] else {
                        throw tidyinGaveUp(ZipCreation.Failure.unsupportedItem)
                    }
                    let address = try RelativeFileAddress(path)
                    // The share's identity was checked while fetching; the copy has its own.
                    guard case .present(let copied?) = ExclusiveMove.observe(root: root, address: address) else {
                        throw tidyinGaveUp(ZipCreation.Failure.inputChanged)
                    }
                    return ZipCreation.Input(source: address, fingerprint: copied, prefix: prefix)
                }
                let zip = scratch.appendingPathComponent("result.zip")
                try ZipCreation.write(root: root, inputs: inputs, stagedArchive: zip, checkCancellation: check, progress: progress)
                return zip
            }
        }
        let operation = Progress(totalUnitCount: 1)
        archiveLock.lock()
        archiveProgress = operation
        archiveLock.unlock()
        defer {
            archiveLock.lock()
            archiveProgress = nil
            archiveLock.unlock()
        }
        func checkCancellation() throws {
            if operation.isCancelled { throw CancellationError() }
        }
        do {
            let address = try RelativeFileAddress(temporary)
            guard address.name.range(of: "^\\.tidyin-import-[a-f0-9]{32}\\.partial$", options: .regularExpression) != nil else {
                throw tidyinGaveUp(FileCopyError.unsafeFile)
            }
            let inputs = try entries.map { item in
                guard let path = item["path"], let fingerprint = item["fingerprint"], let prefix = item["prefix"] else {
                    throw tidyinGaveUp(ZipCreation.Failure.unsupportedItem)
                }
                return try ZipCreation.Input(source: RelativeFileAddress(path), fingerprint: fingerprint, prefix: prefix)
            }
            let files = FileManager.default
            let scratch = files.temporaryDirectory.appendingPathComponent("tidyin-zip-" + UUID().uuidString, isDirectory: true)
            try files.createDirectory(at: scratch, withIntermediateDirectories: false)
            defer { tidyinCleanup("compress", "removeScratch") { try files.removeItem(at: scratch) } }
            let zip = scratch.appendingPathComponent("archive.zip")
            var reportedAt = ProcessInfo.processInfo.systemUptime - 1
            let result = try bookmark.withSelectedRoot(matching: scope) { root in
                try ZipCreation.write(root: root, inputs: inputs, stagedArchive: zip, checkCancellation: checkCancellation) { done, total in
                    let now = ProcessInfo.processInfo.systemUptime
                    guard now - reportedAt >= 0.2 || done == total else { return }
                    reportedAt = now
                    self.sendEvent("onArchiveProgress", ["completed": Double(done), "total": Double(total)])
                }
                return try VerifiedFileCopy.stage(source: zip, root: root, temporary: address,
                                                  checkCancellation: checkCancellation, progress: { _, _ in })
            }
            return ["status": "verified", "fingerprint": result.fingerprint, "sha256": result.sha256, "bytes": Double(result.size)]
        } catch {
            return tidyinFailure("compress", "stage", error)
        }
    }

    func stageZipExtraction(scope: String, source: String, fingerprint: String,
                                    temporary: String, retainCopy: Bool) -> [String: Any] {
        if let record = diagnosticOptional("extractZip", "share", { try bookmark.managedShare(scope) }) ?? nil {
            return onShare(record, operation: "extractZip", temporary: temporary,
                           inputs: [["path": source, "fingerprint": fingerprint]]) { scratch, check, progress in
                guard source.lowercased().hasSuffix(".zip") else { throw tidyinGaveUp(ZipExtraction.Failure.invalidArchive) }
                let result = scratch.appendingPathComponent("result", isDirectory: true)
                try FileManager.default.createDirectory(at: result, withIntermediateDirectories: false)
                try ZipExtraction.read(zip: scratch.appendingPathComponent("in/" + source), staging: result,
                                       checkCancellation: check, progress: progress)
                return result
            }
        }
        return stageExtraction(operation: "extractZip", scope: scope, temporary: temporary) { root, staged, check, progress in
            let archive = try RelativeFileAddress(source)
            guard archive.name.lowercased().hasSuffix(".zip") else { throw tidyinGaveUp(ZipExtraction.Failure.invalidArchive) }
            try withArchiveSource(root: root, address: archive, fingerprint: fingerprint) { url in
                try ZipExtraction.read(zip: url, staging: staged.url(in: root), checkCancellation: check, progress: progress)
                if retainCopy {
                    let retained = try RelativeFileAddress((staged.segments + [archive.name]).joined(separator: "/"))
                    _ = try VerifiedFileCopy.stage(source: url, root: root, temporary: retained,
                                                   checkCancellation: check, progress: { _, _ in })
                }
            }
        }
    }

    func stageRarExtraction(scope: String, entries: [[String: String]], temporary: String) -> [String: Any] {
        if let record = diagnosticOptional("extractRar", "share", { try bookmark.managedShare(scope) }) ?? nil {
            return onShare(record, operation: "extractRar", temporary: temporary, inputs: entries) { scratch, check, progress in
                // The volumes of one set are in one folder, so UnRAR finds the next one beside the first.
                guard let first = entries.first?["path"] else { throw tidyinGaveUp(RarExtraction.Failure.invalidArchive) }
                let result = scratch.appendingPathComponent("result", isDirectory: true)
                try FileManager.default.createDirectory(at: result, withIntermediateDirectories: false)
                try RarExtraction.read(first: scratch.appendingPathComponent("in/" + first), staging: result,
                                       checkCancellation: check, progress: progress)
                return result
            }
        }
        return stageExtraction(operation: "extractRar", scope: scope, temporary: temporary) { root, staged, check, progress in
            let destination = staged.url(in: root)
            let files = FileManager.default
            let scratch = files.temporaryDirectory.appendingPathComponent("tidyin-rar-" + UUID().uuidString, isDirectory: true)
            try files.createDirectory(at: scratch, withIntermediateDirectories: false)
            defer { tidyinCleanup("extractRar", "removeScratch") { try files.removeItem(at: scratch) } }
            var volumes: [(address: RelativeFileAddress, retain: Bool)] = []
            for entry in entries {
                try check()
                guard let path = entry["path"], let fingerprint = entry["fingerprint"] else {
                    throw tidyinGaveUp(RarExtraction.Failure.invalidArchive)
                }
                let archive = try RelativeFileAddress(path)
                try ArchiveOutput.validate(archive.name, directory: false)
                let target = try RelativeFileAddress(archive.name)
                try withArchiveSource(root: root, address: archive, fingerprint: fingerprint) { url in
                    _ = try VerifiedFileCopy.stage(source: url, root: scratch, temporary: target,
                                                   checkCancellation: check, progress: { _, _ in })
                }
                volumes.append((target, entry["retain"] != "false"))
            }
            guard let first = volumes.first else { throw tidyinGaveUp(RarExtraction.Failure.invalidArchive) }
            try RarExtraction.read(first: first.address.url(in: scratch), staging: destination, checkCancellation: check, progress: progress)
            for (volume, retain) in volumes where retain {
                try check()
                let target = volume.url(in: destination)
                guard !files.fileExists(atPath: target.path) else { throw tidyinGaveUp(ArchiveOutput.Failure.invalidEntry) }
                let local = volume.url(in: scratch)
                // The private source and final directory may be on different volumes.
                _ = try VerifiedFileCopy.stage(source: local, root: destination, temporary: volume,
                                               checkCancellation: check, progress: { _, _ in })
            }
        }
    }

    private func withArchiveSource(root: URL, address: RelativeFileAddress, fingerprint: String,
                                   use: (URL) throws -> Void) throws {
        guard case .present(let before?) = ExclusiveMove.observe(root: root, address: address),
              before == fingerprint, !before.hasPrefix("folder:") else { throw tidyinGaveUp(ExclusiveMoveError.sourceChanged) }
        let original = address.url(in: root)
        var error: NSError?
        var outcome: Result<Void, Error>?
        NSFileCoordinator().coordinate(readingItemAt: original, options: [], error: &error) { coordinated in
            outcome = Result {
                guard coordinated.standardizedFileURL == original.standardizedFileURL,
                      case .present(let seen) = ExclusiveMove.observe(root: root, address: address),
                      seen == fingerprint else { throw tidyinGaveUp(ExclusiveMoveError.sourceChanged) }
                try use(coordinated)
                guard case .present(let after) = ExclusiveMove.observe(root: root, address: address),
                      after == fingerprint else { throw tidyinGaveUp(ZipExtraction.Failure.verification) }
            }
        }
        if let error { throw error }
        guard let outcome else { throw tidyinGaveUp(ZipExtraction.Failure.invalidArchive) }
        try outcome.get()
    }

    private func stageExtraction(operation operationName: String, scope: String, temporary: String,
                                 extract: (URL, RelativeFileAddress, () throws -> Void, (UInt64, UInt64) -> Void) throws -> Void)
        -> [String: Any] {
        let operation = Progress(totalUnitCount: 1)
        archiveLock.lock()
        archiveProgress = operation
        archiveLock.unlock()
        defer {
            archiveLock.lock()
            archiveProgress = nil
            archiveLock.unlock()
        }
        func checkCancellation() throws {
            if operation.isCancelled { throw CancellationError() }
        }
        do {
            let staged = try RelativeFileAddress(temporary)
            guard staged.name.range(of: "^\\.tidyin-import-[a-f0-9]{32}\\.partial$", options: .regularExpression) != nil else {
                throw tidyinGaveUp(FileCopyError.unsafeFile)
            }
            let identity = try bookmark.withSelectedRoot(matching: scope) { root in
                try checkCancellation()
                try ExclusiveMove.createFolder(root: root, address: staged)
                guard case .present(let owner?) = ExclusiveMove.observe(root: root, address: staged),
                      owner.hasPrefix("folder:") else { throw tidyinGaveUp(ZipExtraction.Failure.invalidArchive) }
                var complete = false
                defer {
                    if !complete, case .present(let current) = ExclusiveMove.observe(root: root, address: staged),
                       current == owner {
                        tidyinCleanup(operationName, "discardStaging") {
                            guard try VerifiedFileCopy.discard(root: root, staged: staged, identity: owner) else {
                                throw tidyinGaveUp(ExclusiveMoveError.sourceChanged)
                            }
                        }
                    }
                }
                var reportedAt = ProcessInfo.processInfo.systemUptime - 1
                try extract(root, staged, checkCancellation) { done, total in
                    let now = ProcessInfo.processInfo.systemUptime
                    guard now - reportedAt >= 0.2 || done == total else { return }
                    reportedAt = now
                    self.sendEvent("onArchiveProgress", ["completed": Double(done), "total": Double(total)])
                }
                try checkCancellation()
                guard case .present(let current) = ExclusiveMove.observe(root: root, address: staged), current == owner else {
                    throw tidyinGaveUp(ZipExtraction.Failure.verification)
                }
                complete = true
                return owner
            }
            return ["status": "verified", "fingerprint": identity, "bytes": 0, "sha256": ""]
        } catch {
            return tidyinFailure(operationName, "stage", error)
        }
    }

    func shareRarHeaders(_ record: FolderRecord, candidates: [[String: String]]) throws -> [String: String] {
        var headers: [String: String] = [:]
        for candidate in candidates {
            guard let path = candidate["path"], let expected = candidate["fingerprint"] else { continue }
            let lease = try bookmark.share.lease(record, path: path, expected: expected, operation: "openMedia")
            // What kind of volume it is stands at the start, so the rest stays on the share.
            guard let head = try lease.remote?.head(1 << 16) else { continue }
            let copy = FileManager.default.temporaryDirectory
                .appendingPathComponent("tidyin-head-" + UUID().uuidString + ".rar")
            try head.write(to: copy)
            defer { tidyinCleanup("rarHeaders", "removeHead") { try FileManager.default.removeItem(at: copy) } }
            headers[path] = RarExtraction.header(copy)
        }
        return headers
    }

    /// Fetches the inputs, makes the result on the device with `make`, and writes it to the share once.
    /// Progress is one scale: fetching, making and sending take a third each.
    func onShare(_ record: FolderRecord, operation operationName: String, temporary: String,
                 inputs: [[String: String]],
                 make: (URL, () throws -> Void, (UInt64, UInt64) -> Void) throws -> URL) -> [String: Any] {
        let operation = Progress(totalUnitCount: 1)
        archiveLock.lock()
        archiveProgress = operation
        archiveLock.unlock()
        defer {
            archiveLock.lock()
            archiveProgress = nil
            archiveLock.unlock()
        }
        func checkCancellation() throws {
            if operation.isCancelled { throw CancellationError() }
        }
        bookmark.share.fetched = []
        var reportedAt = ProcessInfo.processInfo.systemUptime - 1
        func report(_ phase: Int, _ done: UInt64, _ total: UInt64) {
            let now = ProcessInfo.processInfo.systemUptime
            guard now - reportedAt >= 0.2 || done == total else { return }
            reportedAt = now
            let part = total == 0 ? 1 : Double(done) / Double(total)
            sendEvent("onArchiveProgress", ["completed": (Double(phase) + part) * 1000, "total": 3000.0])
        }
        let files = FileManager.default
        let scratch = files.temporaryDirectory.appendingPathComponent("tidyin-share-" + UUID().uuidString, isDirectory: true)
        do {
            let fetchedRoot = scratch.appendingPathComponent("in", isDirectory: true)
            try files.createDirectory(at: fetchedRoot, withIntermediateDirectories: true)
            defer { tidyinCleanup(operationName, "removeScratch") { try files.removeItem(at: scratch) } }
            var expectedBytes: UInt64 = 0
            for input in inputs {
                guard let path = input["path"] else { throw tidyinGaveUp(ZipExtraction.Failure.invalidArchive) }
                expectedBytes += try bookmark.share.entry(record, path: path, link: bookmark.share.archive)?.size ?? 0
            }
            if let available = try scratch.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity,
               UInt64(max(available, 0)) < expectedBytes { throw ZipExtraction.Failure.insufficientCapacity }
            var fetched: UInt64 = 0
            for input in inputs {
                guard let path = input["path"], let fingerprint = input["fingerprint"] else {
                    throw tidyinGaveUp(ZipExtraction.Failure.invalidArchive)
                }
                let local = try RelativeFileAddress(path).url(in: fetchedRoot)
                try files.createDirectory(at: local.deletingLastPathComponent(), withIntermediateDirectories: true)
                try bookmark.share.fetch(record, path: path, expected: fingerprint, to: local,
                                         checkCancellation: checkCancellation) { bytes in
                    fetched += bytes
                    report(0, min(fetched, expectedBytes), expectedBytes)
                }
            }
            let result = try make(scratch, checkCancellation) { report(1, $0, $1) }
            let made = files.enumerator(at: result, includingPropertiesForKeys: [.fileSizeKey])?.allObjects as? [URL] ?? []
            let total = (made.isEmpty ? [result] : made).reduce(UInt64(0)) { sum, url in
                let values = diagnosticOptional(operationName, "size") { try url.resourceValues(forKeys: [.fileSizeKey]) }
                return sum + UInt64(values?.fileSize ?? 0)
            }
            var sent: UInt64 = 0
            let identity = try bookmark.share.put(record, local: result, staged: temporary,
                                                  checkCancellation: checkCancellation) { bytes in
                sent += bytes
                report(2, min(sent, total), total)
            }
            return ["status": "verified", "fingerprint": identity, "bytes": 0, "sha256": ""]
        } catch {
            // A cancel also cuts the connection, so the transfer reports that instead of the cancel.
            return tidyinFailure(operationName, "stage", operation.isCancelled ? CancellationError() : error)
        }
    }
}
