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
            let copy = try bookmark.withSelectedRoot(matching: scope) { root in
                if let photoURL {
                    return try importSources.stageRepresentation(photoURL, root: root, temporary: address, progress: progress)
                }
                return try importSources.stage(id: token, root: root, temporary: address, progress: progress)
            }
            return ["status": "verified", "fingerprint": copy.fingerprint, "sha256": copy.sha256, "bytes": Double(copy.size)]
        } catch {
            return tidyinFailure("import", "stage", error)
        }
    }

    func stageZip(scope: String, temporary: String, entries: [[String: String]]) -> [String: Any] {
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
        stageExtraction(operation: "extractZip", scope: scope, temporary: temporary) { root, staged, check, progress in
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
        stageExtraction(operation: "extractRar", scope: scope, temporary: temporary) { root, staged, check, progress in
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

}
