import Foundation

final class SelectedImportFiles {
    private let lock = NSLock()
    private var urls: [String: URL] = [:]
    private var cancelled = false

    func select(_ selected: [URL]) -> [[String: String]] {
        lock.lock()
        defer { lock.unlock() }
        urls.removeAll()
        cancelled = false
        return selected.map { url in
            let id = UUID().uuidString
            urls[id] = url
            return ["id": id, "name": url.lastPathComponent]
        }
    }

    func cancel() {
        lock.lock()
        defer { lock.unlock() }
        cancelled = true
    }

    func release() {
        lock.lock()
        defer { lock.unlock() }
        urls.removeAll()
        cancelled = true
    }

    private func source(_ id: String) throws -> URL {
        lock.lock()
        defer { lock.unlock() }
        if cancelled { throw CancellationError() }
        guard let url = urls[id] else { throw FileCopyError.unsafeFile }
        return url
    }

    func stage(
        id: String, root: URL, temporary: RelativeFileAddress, progress: (UInt64, UInt64) -> Void
    ) throws -> VerifiedCopy {
        let url = try source(id)
        guard url.startAccessingSecurityScopedResource() else { throw FileCopyError.unsafeFile }
        defer { url.stopAccessingSecurityScopedResource() }
        let destination = temporary.url(in: root)
        var error: NSError?
        var copy: Result<VerifiedCopy, Error>?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [],
                                       writingItemAt: destination, options: [], error: &error) { coordinated, staging in
            copy = Result {
                guard staging.standardizedFileURL == destination.standardizedFileURL else {
                    throw FileCopyError.unsafeFile
                }
                return try VerifiedFileCopy.stage(source: coordinated, root: root, temporary: temporary,
                                                  checkCancellation: { _ = try source(id) }, progress: progress)
            }
        }
        if let error { throw error }
        guard let copy else { throw FileCopyError.unsafeFile }
        return try copy.get()
    }
}
