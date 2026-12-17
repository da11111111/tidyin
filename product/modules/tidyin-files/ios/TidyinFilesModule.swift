import CryptoKit
import Darwin
import ExpoModulesCore
import Foundation
import UIKit
import UniformTypeIdentifiers

private enum FolderError: Error {
    case requiresAccess
    case invalidChild
    case unavailable
}

private final class FolderBookmark {
    private let lock = NSLock()
    private let manager = FileManager.default

    private func scopeIdentifier(_ bookmark: Data) -> String {
        SHA256.hash(data: bookmark).map { String(format: "%02x", $0) }.joined()
    }

    private struct Selection {
        let root: URL
        let id: String
        let securityScoped: Bool
    }

    private func currentSelection() throws -> Selection? {
#if targetEnvironment(simulator)
        if let value = ProcessInfo.processInfo.environment["TIDYIN_SIMULATOR_FIXTURE"],
           let fixture = UUID(uuidString: value) {
            let root = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                       appropriateFor: nil, create: true)
                .appendingPathComponent("tidyin-simulator-" + fixture.uuidString, isDirectory: true)
            if !manager.fileExists(atPath: root.path) {
                try manager.createDirectory(at: root, withIntermediateDirectories: false)
                try manager.createDirectory(at: root.appendingPathComponent("tidyin-target"),
                                            withIntermediateDirectories: false)
                try Data("tidyin simulator fixture".utf8).write(
                    to: root.appendingPathComponent("tidyin-fixture.txt"), options: .withoutOverwriting)
                try Data("existing simulator fixture".utf8).write(
                    to: root.appendingPathComponent("tidyin-existing.txt"), options: .withoutOverwriting)
            }
            return Selection(root: root, id: "simulator-" + fixture.uuidString, securityScoped: false)
        }
#endif
        let bookmark: Data
        do { bookmark = try Data(contentsOf: storage()) }
        catch CocoaError.fileReadNoSuchFile { return nil }
        var stale = false
        let root = try URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &stale)
        guard !stale else { throw FolderError.requiresAccess }
        return Selection(root: root, id: scopeIdentifier(bookmark), securityScoped: true)
    }

    private func storage() throws -> URL {
        var folder = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                     appropriateFor: nil, create: true)
            .appendingPathComponent("managed-root", isDirectory: true)
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try folder.setResourceValues(values)
        return folder.appendingPathComponent("root.bookmark")
    }

    func select(_ url: URL) throws {
        lock.lock()
        defer { lock.unlock() }
        guard url.startAccessingSecurityScopedResource() else { throw FolderError.requiresAccess }
        defer { url.stopAccessingSecurityScopedResource() }
        let bookmark = try url.bookmarkData(options: .minimalBookmark,
                                            includingResourceValuesForKeys: nil, relativeTo: nil)
        try bookmark.write(to: storage(), options: [.atomic, .completeFileProtection])
    }

    func read(segments: [String]) throws -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        guard let selection = try currentSelection() else { return ["status": "unselected"] }
        let root = selection.root
        guard !selection.securityScoped || root.startAccessingSecurityScopedResource() else {
            throw FolderError.requiresAccess
        }
        defer { if selection.securityScoped { root.stopAccessingSecurityScopedResource() } }

        var target = root
        for segment in segments {
            guard !segment.isEmpty, segment != ".", segment != "..",
                  !segment.contains("/"), !segment.contains("\0") else { throw FolderError.invalidChild }
            target.appendPathComponent(segment, isDirectory: true)
            let values = try target.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            guard values.isDirectory == true, values.isSymbolicLink == false else {
                throw FolderError.invalidChild
            }
        }

        let keys: Set<URLResourceKey> = [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey,
                                         .contentTypeKey, .contentModificationDateKey, .fileSizeKey]
        var error: NSError?
        var listing: Result<[[String: Any]], Error>?
        NSFileCoordinator().coordinate(readingItemAt: target, options: [], error: &error) { directory in
            listing = Result {
                let boundary = root.resolvingSymlinksInPath().standardizedFileURL.pathComponents
                let resolved = directory.resolvingSymlinksInPath().standardizedFileURL.pathComponents
                guard resolved.starts(with: boundary) else { throw FolderError.invalidChild }
                let children = try manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(keys))
                let descriptor = open(directory.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
                defer { if descriptor >= 0 { close(descriptor) } }
                return try children.compactMap { child in
                    let values = try child.resourceValues(forKeys: keys)
                    if values.isSymbolicLink == true { return nil }
                    guard values.isDirectory == true || values.isRegularFile == true else { return nil }
                    let kind: String
                    if values.isDirectory == true { kind = "folder" }
                    else if values.contentType?.conforms(to: .image) == true { kind = "photo" }
                    else if values.contentType?.conforms(to: .movie) == true { kind = "video" }
                    else if values.contentType?.conforms(to: .archive) == true { kind = "archive" }
                    else { kind = "other" }
                    let identity = ExclusiveMove.indexIdentity(directory: descriptor, name: child.lastPathComponent)
                    var entry: [String: Any] = ["name": child.lastPathComponent, "kind": kind,
                                                "stableIdentity": identity.map { $0 as Any } ?? NSNull()]
                    if let date = values.contentModificationDate {
                        entry["modifiedAt"] = (date.timeIntervalSince1970 * 1000).rounded()
                    }
                    if values.isRegularFile == true, let size = values.fileSize { entry["sizeBytes"] = size }
                    return entry
                }
            }
        }
        guard error == nil, let listing else { throw FolderError.unavailable }
        return ["status": "complete", "label": root.lastPathComponent,
                "rootId": selection.id, "entries": try listing.get()]
    }

    func withSelectedRoot<T>(matching scope: String, _ body: (URL) throws -> T) throws -> T {
        lock.lock()
        defer { lock.unlock() }
        guard let selection = try currentSelection(), selection.id == scope else { throw FolderError.requiresAccess }
        let root = selection.root
        guard !selection.securityScoped || root.startAccessingSecurityScopedResource() else {
            throw FolderError.requiresAccess
        }
        defer { if selection.securityScoped { root.stopAccessingSecurityScopedResource() } }
        return try body(root)
    }

    func activeRootID() throws -> String? {
        lock.lock()
        defer { lock.unlock() }
        guard let selection = try currentSelection() else { return nil }
        if selection.securityScoped {
            guard selection.root.startAccessingSecurityScopedResource() else { return nil }
            selection.root.stopAccessingSecurityScopedResource()
        }
        return selection.id
    }

    func mediaLease(scope: String, path: String, expected: String?) throws -> MediaLease {
        lock.lock()
        defer { lock.unlock() }
        guard let selection = try currentSelection(), selection.id == scope else { throw FolderError.requiresAccess }
        let root = selection.root
        guard !selection.securityScoped || root.startAccessingSecurityScopedResource() else {
            throw FolderError.requiresAccess
        }
        do {
            let address = try RelativeFileAddress(path)
            guard case .present(let fingerprint) = ExclusiveMove.observe(root: root, address: address),
                  expected == nil || expected == fingerprint else { throw FolderError.invalidChild }
            let url = address.url(in: root)
            let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
            guard info.isRegularFile == true, info.isSymbolicLink == false else { throw FolderError.invalidChild }
            return MediaLease(url: url, root: root, scoped: selection.securityScoped)
        } catch {
            if selection.securityScoped { root.stopAccessingSecurityScopedResource() }
            throw error
        }
    }
}

@MainActor
private final class FolderPicker: NSObject, UIDocumentPickerDelegate {
    let completion: (URL?) -> Void

    init(completion: @escaping (URL?) -> Void) { self.completion = completion }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        completion(urls.first)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        completion(nil)
    }
}

public final class TidyinFilesModule: Module {
    private let bookmark = FolderBookmark()
    @MainActor private var selection: FolderPicker?
    @MainActor private var media: MediaPresentation?

    public func definition() -> ModuleDefinition {
        Name("TidyinFiles")

        AsyncFunction("selectRoot") { (promise: Promise) in
            Task { @MainActor in
                guard self.selection == nil,
                      let parent = self.appContext?.utilities?.currentViewController(),
                      parent.presentedViewController == nil else {
                    promise.reject("ERR_PICKER_UNAVAILABLE", "The folder picker is unavailable")
                    return
                }
                let controller = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
                let delegate = FolderPicker { [weak self] url in
                    guard let self else { return }
                    self.selection = nil
                    guard let url else {
                        promise.resolve(false)
                        return
                    }
                    do {
                        try self.bookmark.select(url)
                        promise.resolve(true)
                    } catch {
                        promise.reject("ERR_ROOT_ACCESS", "The selected folder could not be saved")
                    }
                }
                self.selection = delegate
                controller.delegate = delegate
                controller.modalPresentationStyle = .fullScreen
                parent.present(controller, animated: true)
            }
        }

        AsyncFunction("readDirectory") { (segments: [String]) -> [String: Any] in
            do { return try self.bookmark.read(segments: segments) }
            catch FolderError.requiresAccess { return ["status": "needs_access"] }
            catch { return ["status": "incomplete"] }
        }

        AsyncFunction("activeRootId") { () -> String? in
            try? self.bookmark.activeRootID()
        }

        AsyncFunction("openMedia") {
            (scope: String, path: String, identity: String?, video: Bool, resumeMs: Double, dismissTitle: String, promise: Promise) in
            guard let lease = try? self.bookmark.mediaLease(scope: scope, path: path, expected: identity) else {
                promise.resolve(["status": "unavailable"])
                return
            }
            Task { @MainActor in
                guard self.media == nil, self.selection == nil,
                      let host = self.appContext?.utilities?.currentViewController() else {
                    promise.resolve(["status": "unavailable"])
                    return
                }
                let presentation = MediaPresentation(lease: lease) { [weak self] result in
                    self?.media = nil
                    promise.resolve(result)
                }
                self.media = presentation
                if !(await presentation.present(from: host, video: video, resumeMs: resumeMs, dismissTitle: dismissTitle)) {
                    self.media = nil
                    promise.resolve(["status": "unavailable"])
                }
            }
        }

        AsyncFunction("observeFile") { (scope: String, path: String) -> [String: Any] in
            do {
                let address = try RelativeFileAddress(path)
                return try self.bookmark.withSelectedRoot(matching: scope) {
                    ExclusiveMove.observe(root: $0, address: address).result
                }
            } catch {
                return FileEvidence.unknown.result
            }
        }

        AsyncFunction("moveExclusive") { (scope: String, source: String, destination: String, expected: String) in
            let from = try RelativeFileAddress(source)
            let to = try RelativeFileAddress(destination)
            try self.bookmark.withSelectedRoot(matching: scope) {
                try ExclusiveMove.move(root: $0, source: from, destination: to, expected: expected)
            }
        }

        AsyncFunction("createFolder") { (scope: String, path: String) in
            let address = try RelativeFileAddress(path)
            try self.bookmark.withSelectedRoot(matching: scope) {
                try ExclusiveMove.createFolder(root: $0, address: address)
            }
        }
    }
}
