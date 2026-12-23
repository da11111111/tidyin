import Foundation
import UniformTypeIdentifiers

final class SelectedImportFiles {
    private let lock = NSLock()
    private var urls: [String: URL] = [:]
    private var photos: [String: (NSItemProvider, String)] = [:]
    private var cancelled = false

    func select(_ selected: [URL]) -> [[String: String]] {
        lock.lock()
        defer { lock.unlock() }
        urls.removeAll()
        photos.removeAll()
        cancelled = false
        return selected.map { url in
            let id = UUID().uuidString
            urls[id] = url
            return ["id": id, "name": url.lastPathComponent]
        }
    }

    func selectPhotos(_ providers: [NSItemProvider]) -> [[String: String]] {
        lock.lock()
        defer { lock.unlock() }
        urls.removeAll()
        photos.removeAll()
        cancelled = false
        return providers.compactMap { provider in
            guard let type = provider.registeredTypeIdentifiers.compactMap({ UTType($0) }).first(where: {
                ($0.conforms(to: .image) || $0.conforms(to: .movie)) && $0.preferredFilenameExtension != nil
            }), let suffix = type.preferredFilenameExtension else { return tidyinGaveUp(nil) }
            let id = UUID().uuidString
            let suggested = provider.suggestedName ?? id
            let currentExtension = (suggested as NSString).pathExtension
            let name = currentExtension.isEmpty ? suggested + "." + suffix : suggested
            photos[id] = (provider, type.identifier)
            return ["id": id, "name": name]
        }
    }

    func photo(_ id: String) -> (NSItemProvider, String)? {
        lock.lock()
        defer { lock.unlock() }
        return photos[id]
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
        photos.removeAll()
        cancelled = true
    }

    private func checkCancellation() throws {
        lock.lock()
        defer { lock.unlock() }
        if cancelled { throw CancellationError() }
    }

    private func source(_ id: String) throws -> URL {
        lock.lock()
        defer { lock.unlock() }
        if cancelled { throw CancellationError() }
        guard let url = urls[id] else { throw tidyinGaveUp(FileCopyError.unsafeFile) }
        return url
    }

    func stage(
        id: String, root: URL, temporary: RelativeFileAddress, progress: (UInt64, UInt64) -> Void
    ) throws -> VerifiedCopy {
        let url = try source(id)
        guard url.startAccessingSecurityScopedResource() else { throw tidyinGaveUp(FileCopyError.unsafeFile) }
        defer { url.stopAccessingSecurityScopedResource() }
        return try stageRepresentation(url, root: root, temporary: temporary, progress: progress)
    }

    func removeOriginal(id: String, root: URL, destination: RelativeFileAddress, identity: String, digest: String) throws -> Bool {
        let url = try source(id)
        guard url.startAccessingSecurityScopedResource() else { return tidyinGaveUp(false) }
        defer { url.stopAccessingSecurityScopedResource() }
        return try VerifiedFileCopy.removeExternalOriginal(source: url, root: root, destination: destination,
                                                           destinationIdentity: identity, digest: digest)
    }

    func stageRepresentation(_ url: URL, root: URL, temporary: RelativeFileAddress,
                             progress: (UInt64, UInt64) -> Void) throws -> VerifiedCopy {
        try checkCancellation()
        let destination = temporary.url(in: root)
        var error: NSError?
        var copy: Result<VerifiedCopy, Error>?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [],
                                       writingItemAt: destination, options: [], error: &error) { coordinated, staging in
            copy = Result {
                guard staging.standardizedFileURL == destination.standardizedFileURL else {
                    throw tidyinGaveUp(FileCopyError.unsafeFile)
                }
                return try VerifiedFileCopy.stage(source: coordinated, root: root, temporary: temporary,
                                                  checkCancellation: { try self.checkCancellation() }, progress: progress)
            }
        }
        if let error { throw error }
        guard let copy else { throw tidyinGaveUp(FileCopyError.unsafeFile) }
        return try copy.get()
    }
}
