import CryptoKit
import Darwin
import ExpoModulesCore
import Foundation
import PhotosUI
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
                let gallery = root.appendingPathComponent("tidyin-gallery", isDirectory: true)
                let child = gallery.appendingPathComponent("tidyin-subfolder", isDirectory: true)
                try manager.createDirectory(at: child, withIntermediateDirectories: true)
                if let png = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAABAAAAAYCAIAAAB8wupbAAAAGklEQVR4nGMQSzlBEmIY1TCqYVTDqAbaagAAnoTjEBtv2HgAAAAASUVORK5CYII=") {
                    for folder in [gallery, child] {
                        try png.write(to: folder.appendingPathComponent("tidyin-photo.png"), options: .withoutOverwriting)
                    }
                }
                // Generated 32×32 H.264 fixture with no audio.
                if let video = Data(base64Encoded: """
                    AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAPRbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAVfAAAQAAAQAA
                    AAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAA
                    Avx0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAVfAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAA
                    AAAAAAAAAAAAAABAAAAAACAAAAAgAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAFXwAAAAAAABAAAAAAJ0bWRpYQAAACBtZGhk
                    AAAAAAAAAAAAAAAAAABAAAAFgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAACH21p
                    bmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAd9zdGJsAAAAt3N0c2QA
                    AAAAAAAAAQAAAKdhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAACAAIABIAAAASAAAAAAAAAABFUxhdmM2MS4xOS4xMDAgbGli
                    eDI2NAAAAAAAAAAAAAAAGP//AAAALWF2Y0MBQsAK/+EAFmdCwAraJbARAAADAAEAAAMABA8SJqABAARozg/IAAAAEHBhc3AAAAAB
                    AAAAAQAAABRidHJ0AAAAAAAAAX8AAAF/AAAAGHN0dHMAAAAAAAAAAQAAACwAACAAAAAAFHN0c3MAAAAAAAAAAQAAAAEAAAAcc3Rz
                    YwAAAAAAAAABAAAAAQAAACwAAAABAAAAxHN0c3oAAAAAAAAAAAAAACwAAAJwAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAA
                    AAoAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoA
                    AAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAAAAoAAAAKAAAACgAAABRzdGNv
                    AAAAAAAAAAEAAAQBAAAAYXVkdGEAAABZbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAsaWxzdAAA
                    ACSpdG9vAAAAHGRhdGEAAAABAAAAAExhdmY2MS43LjEwMAAAAAhmcmVlAAAEJm1kYXQAAAJTBgX//0/cRem95tlIt5Ys2CDZI+7v
                    eDI2NCAtIGNvcmUgMTY0IHIzMTkyIGMyNGUwNmMgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDI0
                    IC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MCByZWY9MSBkZWJsb2NrPTA6MDow
                    IGFuYWx5c2U9MDowIG1lPWRpYSBzdWJtZT0wIHBzeT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTAgbWVfcmFuZ2U9MTYg
                    Y2hyb21hX21lPTEgdHJlbGxpcz0wIDh4OGRjdD0wIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBf
                    b2Zmc2V0PTAgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50
                    ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTI1
                    MCBrZXlpbnRfbWluPTIgc2NlbmVjdXQ9MCBpbnRyYV9yZWZyZXNoPTAgcmM9Y3JmIG1idHJlZT0wIGNyZj0yMy4wIHFjb21wPTAu
                    NjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTAAgAAAABVliIQ6EYoAAjFxwABDyjgACAXJ114A
                    AAAGQZogEqLAAAAABkGaQBOiwAAAAAZBmmATosAAAAAGQZqAE6LAAAAABkGaoBOiwAAAAAZBmsATosAAAAAGQZrgE6LAAAAABkGb
                    ABOiwAAAAAZBmyATosAAAAAGQZtAE6LAAAAABkGbYBOiwAAAAAZBm4ATosAAAAAGQZugE6LAAAAABkGbwBOiwAAAAAZBm+ATosAA
                    AAAGQZoAE6LAAAAABkGaIBOiwAAAAAZBmkATosAAAAAGQZpgE6LAAAAABkGagBOiwAAAAAZBmqATosAAAAAGQZrAE6LAAAAABkGa
                    4BOiwAAAAAZBmwATosAAAAAGQZsgE6LAAAAABkGbQBOiwAAAAAZBm2ATosAAAAAGQZuAE6LAAAAABkGboBOiwAAAAAZBm8ATosAA
                    AAAGQZvgE6LAAAAABkGaABOiwAAAAAZBmiATosAAAAAGQZpAE6LAAAAABkGaYBOiwAAAAAZBmoATosAAAAAGQZqgE6LAAAAABkGa
                    wBOiwAAAAAZBmuATosAAAAAGQZsAE6LAAAAABkGbIBOiwAAAAAZBm0ATosAAAAAGQZtgE6LA
                    """, options: .ignoreUnknownCharacters) {
                    try video.write(to: gallery.appendingPathComponent("tidyin-video.mp4"), options: .withoutOverwriting)
                }
                try Data("Unsupported video fixture".utf8).write(
                    to: gallery.appendingPathComponent("unsupported.mp4"), options: .withoutOverwriting)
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
                    else if values.contentType?.conforms(to: .archive) == true
                                || child.lastPathComponent.range(of: "\\.(zip|rar|[r-z][0-9]{2})$",
                                                                options: [.regularExpression, .caseInsensitive]) != nil {
                        kind = "archive"
                    }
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
        var result: [String: Any] = ["status": "complete", "label": root.lastPathComponent,
                                     "rootId": selection.id, "entries": try listing.get()]
        if let bytes = try? root.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity {
            result["availableBytes"] = bytes
        }
        return result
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
    let completion: ([URL]) -> Void

    init(completion: @escaping ([URL]) -> Void) { self.completion = completion }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        completion(urls)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        completion([])
    }
}

@MainActor
private final class ImportPhotoPicker: NSObject, PHPickerViewControllerDelegate {
    let completion: ([NSItemProvider]) -> Void

    init(completion: @escaping ([NSItemProvider]) -> Void) { self.completion = completion }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true) { [completion] in completion(results.map(\.itemProvider)) }
    }
}

public final class TidyinFilesModule: Module {
    private let bookmark = FolderBookmark()
    private let thumbnailStore = ThumbnailStore()
    private let thumbnailQueue = DispatchQueue(label: "tidyin.thumbnails", qos: .utility)
    private let importSources = SelectedImportFiles()
    private let importQueue = DispatchQueue(label: "tidyin.import", qos: .userInitiated)
    @MainActor private var selection: FolderPicker?
    @MainActor private var photoSelection: ImportPhotoPicker?
    @MainActor private var media: MediaPresentation?

    public func definition() -> ModuleDefinition {
        Name("TidyinFiles")
        Events("onImportProgress")

        Function("descendantAccessibilityLabel") { (language: String) -> String? in
            guard let url = Bundle.main.url(forResource: "TidyinFilesStrings", withExtension: "bundle"),
                  let bundle = Bundle(url: url),
                  let localized = bundle.url(forResource: language == "ja" ? "ja" : "en", withExtension: "lproj"),
                  let strings = Bundle(url: localized) else { return nil }
            let key = "library.descendants"
            let label = strings.localizedString(forKey: key, value: nil, table: "DescendantAccessibility")
            return label == key ? nil : label
        }

        AsyncFunction("selectRoot") { (promise: Promise) in
            Task { @MainActor in
                guard self.selection == nil,
                      let parent = self.appContext?.utilities?.currentViewController(),
                      parent.presentedViewController == nil else {
                    promise.reject("ERR_PICKER_UNAVAILABLE", "The folder picker is unavailable")
                    return
                }
                let controller = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
                let delegate = FolderPicker { [weak self] urls in
                    guard let self else { return }
                    self.selection = nil
                    guard let url = urls.first else {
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

        AsyncFunction("pickImportFiles") { (promise: Promise) in
            Task { @MainActor in
                guard self.selection == nil, self.media == nil,
                      let parent = self.appContext?.utilities?.currentViewController(),
                      parent.presentedViewController == nil else {
                    promise.reject("ERR_PICKER_UNAVAILABLE", "The file picker is unavailable")
                    return
                }
                let controller = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: false)
                controller.allowsMultipleSelection = true
                let delegate = FolderPicker { [weak self] urls in
                    guard let self else { promise.resolve([]); return }
                    self.selection = nil
                    promise.resolve(self.importSources.select(urls))
                }
                self.selection = delegate
                controller.delegate = delegate
                controller.modalPresentationStyle = .fullScreen
                parent.present(controller, animated: true)
            }
        }

        AsyncFunction("pickImportPhotos") { (promise: Promise) in
            Task { @MainActor in
                guard self.selection == nil, self.photoSelection == nil, self.media == nil,
                      let parent = self.appContext?.utilities?.currentViewController(),
                      parent.presentedViewController == nil else { promise.resolve([]); return }
                var config = PHPickerConfiguration()
                config.filter = .any(of: [.images, .videos])
                config.selectionLimit = 0
                config.preferredAssetRepresentationMode = .current
                let controller = PHPickerViewController(configuration: config)
                let delegate = ImportPhotoPicker { [weak self] providers in
                    guard let self else { promise.resolve([]); return }
                    self.photoSelection = nil
                    promise.resolve(self.importSources.selectPhotos(providers))
                }
                self.photoSelection = delegate
                controller.delegate = delegate
                parent.present(controller, animated: true)
            }
        }

        Function("cancelImport") { self.importSources.cancel() }
        Function("releaseImportSources") { self.importSources.release() }
        AsyncFunction("sameImportedBytes") {
            (scope: String, staged: String, fingerprint: String, candidate: String, candidateIdentity: String) -> Bool in
            (try? self.bookmark.withSelectedRoot(matching: scope) {
                try VerifiedFileCopy.identical(root: $0, first: RelativeFileAddress(staged),
                                               second: RelativeFileAddress(candidate),
                                               firstIdentity: fingerprint, secondIdentity: candidateIdentity)
            }) ?? false
        }.runOnQueue(importQueue)
        AsyncFunction("discardStagedImport") { (scope: String, staged: String, fingerprint: String) -> Bool in
            (try? self.bookmark.withSelectedRoot(matching: scope) {
                try VerifiedFileCopy.discard(root: $0, staged: RelativeFileAddress(staged), identity: fingerprint)
            }) ?? false
        }.runOnQueue(importQueue)
        AsyncFunction("stageImport") { (scope: String, token: String, temporary: String, promise: Promise) in
            if let (provider, type) = self.importSources.photo(token) {
                _ = provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
                    guard let url else { promise.resolve(["status": "unavailable"]); return }
                    // The provider owns this URL until its completion callback returns.
                    promise.resolve(self.stageImportedFile(scope: scope, token: token, temporary: temporary, photoURL: url))
                }
            } else {
                promise.resolve(self.stageImportedFile(scope: scope, token: token, temporary: temporary, photoURL: nil))
            }
        }.runOnQueue(importQueue)
        AsyncFunction("readDirectory") { (segments: [String]) -> [String: Any] in
            do { return try self.bookmark.read(segments: segments) }
            catch FolderError.requiresAccess { return ["status": "needs_access"] }
            catch { return ["status": "incomplete"] }
        }

        AsyncFunction("activeRootId") { () -> String? in
            try? self.bookmark.activeRootID()
        }

        AsyncFunction("openMedia") {
            (scope: String, path: String, identity: String?, video: Bool, resumeMs: Double, options: [String: String], promise: Promise) in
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
                if !(await presentation.present(from: host, video: video, resumeMs: resumeMs, options: options)) {
                    self.media = nil
                    promise.resolve(["status": "unavailable"])
                }
            }
        }

        AsyncFunction("thumbnail") { (scope: String, path: String, identity: String, video: Bool, timeMs: Double) -> String? in
            guard !identity.isEmpty,
                  let lease = try? self.bookmark.mediaLease(scope: scope, path: path, expected: identity) else { return nil }
            let revision = try? lease.url.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
            let key = "\(scope)|\(path)|\(identity)|\(video)|\(timeMs)|\(revision?.contentModificationDate?.timeIntervalSinceReferenceDate ?? 0)|\(revision?.fileSize ?? -1)"
            return (try? self.thumbnailStore.thumbnail(lease: lease, key: key, video: video, timeMs: timeMs))?.absoluteString
        }.runOnQueue(thumbnailQueue)

        AsyncFunction("coverImage") { (scope: String, path: String, identity: String, video: Bool, timeMs: Double) -> String? in
            guard let lease = try? self.bookmark.mediaLease(scope: scope, path: path, expected: identity) else { return nil }
            return self.thumbnailStore.imageData(lease: lease, video: video, timeMs: timeMs)?.base64EncodedString()
        }.runOnQueue(thumbnailQueue)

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

    private func stageImportedFile(scope: String, token: String, temporary: String, photoURL: URL?) -> [String: Any] {
        do {
            let address = try RelativeFileAddress(temporary)
            guard address.name.range(of: "^\\.tidyin-import-[a-f0-9]{32}\\.partial$", options: .regularExpression) != nil else {
                return ["status": "unavailable"]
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
        } catch is CancellationError {
            return ["status": "cancelled"]
        } catch FileCopyError.insufficientCapacity {
            return ["status": "capacity"]
        } catch {
            return ["status": "unavailable"]
        }
    }

}
