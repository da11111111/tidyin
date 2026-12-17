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
                let archives = root.appendingPathComponent("tidyin-archives", isDirectory: true)
                try manager.createDirectory(at: archives, withIntermediateDirectories: false)
                let samples: [(String, String)] = [
                    ("tidyin-split.part1.rar", "UmFyIRoHAFpucxEBDQAAAAAAAABAo3QCgDIACgAAABcAAAAD0/PV6AAAAAAUMBIApIEAAG5lc3RlZC9maXh0dXJlLnR4dHRpZHlpbiBhcmNh13sBAAcA"),
                    ("tidyin-split.part2.rar", "UmFyIRoHABl6cxEADQAAAAAAAACCy3QBgDIADQAAABcAAAAD+nSRIAAAAAAUMBIApIEAAG5lc3RlZC9maXh0dXJlLnR4dGhpdmUgZml4dHVyZQoEsHsAAAcA"),
                    ("tidyin-incomplete.part1.rar", "UmFyIRoHAFpucxEBDQAAAAAAAABAo3QCgDIACgAAABcAAAAD0/PV6AAAAAAUMBIApIEAAG5lc3RlZC9maXh0dXJlLnR4dHRpZHlpbiBhcmNh13sBAAcA"),
                    ("tidyin-rar.rar", "UmFyIRoHAM+QcwAADQAAAAAAAAA86nQAgDIAFwAAABcAAAAD+nSRIAAAAAAUMBIApIEAAG5lc3RlZC9maXh0dXJlLnR4dHRpZHlpbiBhcmNoaXZlIGZpeHR1cmUKBLB7AAAHAA=="),
                    ("tidyin-zip.zip", "UEsDBBQAAAAIAGZ8kV36dJEgGQAAABcAAAASAAAAbmVzdGVkL2ZpeHR1cmUudHh0K8lMqczMU0gsSs7ILEtVSMusKCktSuUCAFBLAwQUAAAACABmfJFdAAAAAAIAAAAAAAAABgAAAGVtcHR5LwMAUEsBAhQAFAAAAAgAZnyRXfp0kSAZAAAAFwAAABIAAAAAAAAAAAAAAIABAAAAAG5lc3RlZC9maXh0dXJlLnR4dFBLAQIUABQAAAAIAGZ8kV0AAAAAAgAAAAAAAAAGAAAAAAAAAAAAEAD9QUkAAABlbXB0eS9QSwUGAAAAAAIAAgB0AAAAbwAAAAAA"),
                ]
                for (name, encoded) in samples {
                    if let bytes = Data(base64Encoded: encoded) {
                        try bytes.write(to: archives.appendingPathComponent(name), options: .withoutOverwriting)
                    }
                }
                try Data("Invalid ZIP fixture".utf8).write(
                    to: archives.appendingPathComponent("tidyin-invalid.zip"), options: .withoutOverwriting)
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
    private let archiveLock = NSLock()
    private var archiveProgress: Progress?
    @MainActor private var selection: FolderPicker?
    @MainActor private var photoSelection: ImportPhotoPicker?
    @MainActor private var media: MediaPresentation?

    public func definition() -> ModuleDefinition {
        Name("TidyinFiles")
        Events("onMonetizationChange")
        AsyncFunction("startMonetization") { (promise: Promise) in
            Task { @MainActor in
                let service = Monetization.shared
                service.onChange = { [weak self] in self?.sendEvent("onMonetizationChange", Monetization.shared.state()) }
                promise.resolve(await service.start(host: self.appContext?.utilities?.currentViewController()))
            }
        }
        AsyncFunction("purchaseRemoveAds") { (promise: Promise) in
            Task { @MainActor in promise.resolve(await Monetization.shared.purchase()) }
        }
        AsyncFunction("restoreRemoveAds") { (promise: Promise) in
            Task { @MainActor in
                promise.resolve(await Monetization.shared.restore(host: self.appContext?.utilities?.currentViewController()))
            }
        }
        AsyncFunction("offerInterstitial") { (promise: Promise) in
            Task { @MainActor in
                promise.resolve(await Monetization.shared.present(host: self.appContext?.utilities?.currentViewController()))
            }
        }
        AsyncFunction("adPrivacyOptions") { (promise: Promise) in
            Task { @MainActor in
                promise.resolve(await Monetization.shared.privacy(host: self.appContext?.utilities?.currentViewController()))
            }
        }
        AsyncFunction("reportLastAd") { (reason: String, heading: String, promise: Promise) in
            Task { @MainActor in
                promise.resolve(Monetization.shared.report(reason: reason, heading: heading,
                    host: self.appContext?.utilities?.currentViewController()))
            }
        }
        Events("onBackgroundExpired")
        AsyncFunction("beginBackgroundWork") { (kind: String, title: String, subtitle: String, promise: Promise) in
            Task { @MainActor in
                let work = BackgroundWork.shared
                work.onExpire = { [weak self] id in
                    guard let self else { return }
                    self.importSources.cancel()
                    self.archiveLock.lock()
                    self.archiveProgress?.cancel()
                    self.archiveLock.unlock()
                    self.sendEvent("onBackgroundExpired", ["id": id])
                }
                promise.resolve(work.begin(kind: kind, title: title, subtitle: subtitle))
            }
        }
        Function("backgroundProgress") { (id: String, percent: Double) in
            Task { @MainActor in BackgroundWork.shared.progress(id, percent) }
        }
        AsyncFunction("endBackgroundWork") { (id: String, success: Bool, promise: Promise) in
            Task { @MainActor in BackgroundWork.shared.end(id, success: success); promise.resolve(true) }
        }
        Events("onSecurityLock")
        AsyncFunction("startSecurity") { (promise: Promise) in
            Task { @MainActor in
                do {
                    let security = AppSecurity.shared
                    security.onLock = { [weak self] in
                        Monetization.shared.stopPresentation()
                        self?.media?.closeForSecurity()
                        self?.sendEvent("onSecurityLock", [:])
                    }
                    promise.resolve(try await security.start())
                } catch {
                    tidyinDiagnostic("security", "start", error)
                    promise.reject("ERR_SECURITY", "Security storage is unavailable")
                }
            }
        }
        AsyncFunction("securityScreenReady") { (promise: Promise) in
            Task { @MainActor in promise.resolve(await AppSecurity.shared.screenReady()) }
        }
        AsyncFunction("unlockPin") { (pin: String, promise: Promise) in
            Task { @MainActor in promise.resolve(await AppSecurity.shared.unlockPin(pin)) }
        }
        AsyncFunction("unlockBiometric") { (reason: String, promise: Promise) in
            Task { @MainActor in promise.resolve(await AppSecurity.shared.unlockBiometric(reason)) }
        }
        AsyncFunction("recoverSecurity") { (reason: String, promise: Promise) in
            Task { @MainActor in promise.resolve(await AppSecurity.shared.recover(reason)) }
        }
        AsyncFunction("createPin") { (pin: String, promise: Promise) in
            Task { @MainActor in promise.resolve(await AppSecurity.shared.createPin(pin)) }
        }
        AsyncFunction("changePin") { (current: String, next: String, promise: Promise) in
            Task { @MainActor in promise.resolve(await AppSecurity.shared.changePin(current, next)) }
        }
        AsyncFunction("disablePin") { (pin: String, promise: Promise) in
            Task { @MainActor in promise.resolve(await AppSecurity.shared.disablePin(pin)) }
        }
        AsyncFunction("setBiometric") { (enabled: Bool, pin: String, promise: Promise) in
            Task { @MainActor in promise.resolve(await AppSecurity.shared.setBiometric(enabled, pin)) }
        }
        AsyncFunction("setIdle") { (seconds: Double, pin: String, promise: Promise) in
            Task { @MainActor in promise.resolve(await AppSecurity.shared.setIdle(seconds, pin)) }
        }
        AsyncFunction("securityActivity") { (promise: Promise) in
            Task { @MainActor in AppSecurity.shared.activity(); promise.resolve(true) }
        }
        Function("recordDiagnostic") { (operation: String, stage: String, category: String, nativeCode: Int?) in
            guard operation.range(of: "^[A-Za-z0-9]{1,40}$", options: .regularExpression) != nil,
                  stage.range(of: "^[A-Za-z0-9]{1,40}$", options: .regularExpression) != nil,
                  ["unspecified", "type", "range", "error", "unknown"].contains(category) else { return }
            NSLog("[tidyin-diag] operation=%@ stage=%@ type=javascript category=%@ code=%@", operation, stage,
                  category, nativeCode.map(String.init) ?? "none")
            DiagnosticStore.shared.append(operation, stage, category, nativeCode)
        }
        AsyncFunction("clearDiagnostics") { () -> Bool in
            do { try DiagnosticStore.shared.clear(); return true }
            catch { tidyinDiagnostic("diagnostics", "clear", error); return false }
        }
        AsyncFunction("exportDiagnostics") { (promise: Promise) in
            Task { @MainActor in
                do {
                    guard let file = try DiagnosticStore.shared.export() else { promise.resolve("empty"); return }
                    guard let parent = self.appContext?.utilities?.currentViewController(),
                          parent.presentedViewController == nil else {
                        tidyinCleanup("diagnostics", "removeExport") { try FileManager.default.removeItem(at: file) }
                        promise.resolve("failed")
                        return
                    }
                    let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
                    if let popover = sheet.popoverPresentationController {
                        popover.sourceView = parent.view
                        popover.sourceRect = CGRect(x: parent.view.bounds.midX, y: parent.view.bounds.midY, width: 1, height: 1)
                    }
                    sheet.completionWithItemsHandler = { _, completed, _, error in
                        if let error { tidyinDiagnostic("diagnostics", "share", error) }
                        tidyinCleanup("diagnostics", "removeExport") { try FileManager.default.removeItem(at: file) }
                        promise.resolve(error != nil ? "failed" : completed ? "shared" : "cancelled")
                    }
                    parent.present(sheet, animated: true)
                } catch {
                    tidyinDiagnostic("diagnostics", "export", error)
                    promise.resolve("failed")
                }
            }
        }
        Function("trashUptimeMs") { TrashPurge.continuousClockMs() }
        AsyncFunction("verifyTrashContents") { (scope: String, path: String, owner: String, manifest: [String: String]) -> Bool in
            do {
                return try self.bookmark.withSelectedRoot(matching: scope) { root in
                    try TrashPurge.matches(root: root, address: RelativeFileAddress(path), ownedIdentity: owner, manifest: manifest)
                }
            } catch {
                tidyinDiagnostic("verifyTrash", "inspect", error)
                return false
            }
        }
        AsyncFunction("purgeTrash") { (scope: String, path: String, owner: String, manifest: [String: String]) -> String in
            do {
                return try self.bookmark.withSelectedRoot(matching: scope) { root in
                    try TrashPurge.remove(root: root, address: RelativeFileAddress(path), ownedIdentity: owner, manifest: manifest).rawValue
                }
            } catch {
                tidyinDiagnostic("purgeTrash", "access", error)
                return "pending"
            }
        }
        Events("onImportProgress")
        Events("onArchiveProgress")

        Function("cancelArchive") {
            self.archiveLock.lock()
            defer { self.archiveLock.unlock() }
            self.archiveProgress?.cancel()
        }

        AsyncFunction("stageZip") { (scope: String, temporary: String, entries: [[String: String]]) -> [String: Any] in
            self.stageZip(scope: scope, temporary: temporary, entries: entries)
        }.runOnQueue(importQueue)
        AsyncFunction("stageZipExtraction") {
            (scope: String, source: String, fingerprint: String, temporary: String, retainCopy: Bool) -> [String: Any] in
            self.stageZipExtraction(scope: scope, source: source, fingerprint: fingerprint, temporary: temporary, retainCopy: retainCopy)
        }.runOnQueue(importQueue)
        AsyncFunction("rarHeaders") { (scope: String, candidates: [[String: String]]) -> [String: String] in
            do { return try self.bookmark.withSelectedRoot(matching: scope) { root in
                var headers: [String: String] = [:]
                for candidate in candidates {
                    guard let path = candidate["path"], let expected = candidate["fingerprint"],
                          let address = try? RelativeFileAddress(path),
                          case .present(let seen) = ExclusiveMove.observe(root: root, address: address),
                          seen == expected, !expected.hasPrefix("folder:") else { continue }
                    let url = address.url(in: root)
                    var error: NSError?
                    NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &error) { coordinated in
                        if coordinated.standardizedFileURL == url.standardizedFileURL {
                            headers[path] = RarExtraction.header(coordinated)
                        }
                    }
                    if let error { tidyinDiagnostic("rarHeaders", "coordinate", error) }
                }
                return headers
            } } catch {
                tidyinDiagnostic("rarHeaders", "access", error)
                return [:]
            }
        }.runOnQueue(importQueue)

        AsyncFunction("stageRarExtraction") {
            (scope: String, entries: [[String: String]], temporary: String) -> [String: Any] in
            self.stageRarExtraction(scope: scope, entries: entries, temporary: temporary)
        }.runOnQueue(importQueue)

        Function("descendantAccessibilityLabel") { (language: String) -> String? in
            guard let url = Bundle.main.url(forResource: "TidyinFilesStrings", withExtension: "bundle"),
                  let bundle = Bundle(url: url),
                  let localized = bundle.url(forResource: language == "ja" ? "ja" : "en", withExtension: "lproj"),
                  let strings = Bundle(url: localized) else { return nil }
            let key = "showDescendants"
            let label = strings.localizedString(forKey: key, value: nil, table: "Localizable")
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
                        tidyinDiagnostic("selectRoot", "save", error)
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
        AsyncFunction("removeImportedOriginal") { (scope: String, token: String, path: String, identity: String, digest: String) -> Bool in
            do {
                return try self.bookmark.withSelectedRoot(matching: scope) {
                    try self.importSources.removeOriginal(id: token, root: $0, destination: RelativeFileAddress(path),
                                                          identity: identity, digest: digest)
                }
            } catch {
                tidyinDiagnostic("removeImportedOriginal", "verifyOrRemove", error)
                return false
            }
        }.runOnQueue(importQueue)
        AsyncFunction("sameImportedBytes") {
                (scope: String, staged: String, fingerprint: String, candidate: String, candidateIdentity: String) throws -> Bool in
            do { return try self.bookmark.withSelectedRoot(matching: scope) {
                try VerifiedFileCopy.identical(root: $0, first: RelativeFileAddress(staged),
                                               second: RelativeFileAddress(candidate),
                                               firstIdentity: fingerprint, secondIdentity: candidateIdentity)
            } } catch {
                tidyinDiagnostic("sameImportedBytes", "compare", error)
                throw error
            }
        }.runOnQueue(importQueue)
        AsyncFunction("discardStagedImport") { (scope: String, staged: String, fingerprint: String) -> Bool in
            do {
                return try self.bookmark.withSelectedRoot(matching: scope) {
                    try VerifiedFileCopy.discard(root: $0, staged: RelativeFileAddress(staged), identity: fingerprint)
                }
            } catch {
                tidyinDiagnostic("discardStagedImport", "remove", error)
                return false
            }
        }.runOnQueue(importQueue)
        AsyncFunction("stageImport") { (scope: String, token: String, temporary: String, promise: Promise) in
            if let (provider, type) = self.importSources.photo(token) {
                _ = provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
                    guard let url else {
                        promise.resolve(tidyinFailure("import", "loadPhoto", error ?? FolderError.unavailable))
                        return
                    }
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
            catch { tidyinDiagnostic("readDirectory", "read", error); return ["status": "incomplete"] }
        }

        AsyncFunction("activeRootId") { () -> String? in
            do { return try self.bookmark.activeRootID() }
            catch { tidyinDiagnostic("activeRootId", "read", error); return nil }
        }

        AsyncFunction("openMedia") {
            (scope: String, path: String, identity: String?, video: Bool, resumeMs: Double, options: [String: String], promise: Promise) in
            guard let lease = try? self.bookmark.mediaLease(scope: scope, path: path, expected: identity) else {
                promise.resolve(["status": "unavailable"])
                return
            }
            Task { @MainActor in
                guard AppSecurity.shared.canPresentContent, self.media == nil, self.selection == nil,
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
                    if self.media === presentation {
                        self.media = nil
                        promise.resolve(["status": "unavailable"])
                    }
                }
            }
        }

        AsyncFunction("backupPolicy") { () -> String in
            do {
                let manager = FileManager.default
                let database = try manager.url(for: .documentDirectory, in: .userDomainMask,
                                               appropriateFor: nil, create: false)
                    .appendingPathComponent("SQLite/tidyin.db")
                let values = try database.resourceValues(forKeys: [.isExcludedFromBackupKey])
                guard let excluded = values.isExcludedFromBackup else { return "unknown" }
                return excluded ? "excluded" : "eligible"
            } catch { tidyinDiagnostic("backup", "policy", error); return "unknown" }
        }

        AsyncFunction("storageStats") { () -> [String: Double]? in
            do {
                let attributes = try FileManager.default.attributesOfFileSystem(forPath: NSHomeDirectory())
                guard let total = attributes[.systemSize] as? NSNumber,
                      let free = attributes[.systemFreeSize] as? NSNumber else { return nil }
                return ["total": total.doubleValue, "free": free.doubleValue,
                        "cache": Double(try self.thumbnailStore.cacheBytes())]
            } catch { tidyinDiagnostic("storage", "read", error); return nil }
        }.runOnQueue(thumbnailQueue)

        AsyncFunction("configureThumbnailCache") { (limit: Int, quality: String) -> Bool in
            do { return try self.thumbnailStore.configure(limitBytes: limit, qualityName: quality) }
            catch { tidyinDiagnostic("thumbnailCache", "configure", error); return false }
        }.runOnQueue(thumbnailQueue)

        AsyncFunction("clearThumbnailCache") { () -> Bool in
            do { try self.thumbnailStore.clear(); return true }
            catch { tidyinDiagnostic("thumbnailCache", "clear", error); return false }
        }.runOnQueue(thumbnailQueue)

        AsyncFunction("thumbnail") { (scope: String, path: String, identity: String, video: Bool, timeMs: Double) -> String? in
            guard !identity.isEmpty,
                  let lease = try? self.bookmark.mediaLease(scope: scope, path: path, expected: identity) else { return nil }
            let revision = try? lease.url.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
            let key = "\(scope)|\(path)|\(identity)|\(video)|\(timeMs)|\(revision?.contentModificationDate?.timeIntervalSinceReferenceDate ?? 0)|\(revision?.fileSize ?? -1)"
            do { return try self.thumbnailStore.thumbnail(lease: lease, key: key, video: video, timeMs: timeMs)?.absoluteString }
            catch { tidyinDiagnostic("thumbnail", "generate", error); return nil }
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
                tidyinDiagnostic("observeFile", "observe", error)
                return FileEvidence.unknown.result
            }
        }

        AsyncFunction("moveExclusive") { (scope: String, source: String, destination: String, expected: String) in
            do {
            let from = try RelativeFileAddress(source)
            let to = try RelativeFileAddress(destination)
            try self.bookmark.withSelectedRoot(matching: scope) {
                try ExclusiveMove.move(root: $0, source: from, destination: to, expected: expected)
            }
            } catch {
                tidyinDiagnostic("moveExclusive", "execute", error)
                throw error
            }
        }

        AsyncFunction("createFolder") { (scope: String, path: String) in
            do {
            let address = try RelativeFileAddress(path)
            try self.bookmark.withSelectedRoot(matching: scope) {
                try ExclusiveMove.createFolder(root: $0, address: address)
            }
            } catch {
                tidyinDiagnostic("createFolder", "execute", error)
                throw error
            }
        }
    }

    private func stageImportedFile(scope: String, token: String, temporary: String, photoURL: URL?) -> [String: Any] {
        do {
            let address = try RelativeFileAddress(temporary)
            guard address.name.range(of: "^\\.tidyin-import-[a-f0-9]{32}\\.partial$", options: .regularExpression) != nil else {
                throw FileCopyError.unsafeFile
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

    private func stageZip(scope: String, temporary: String, entries: [[String: String]]) -> [String: Any] {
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
                throw FileCopyError.unsafeFile
            }
            let inputs = try entries.map { item in
                guard let path = item["path"], let fingerprint = item["fingerprint"], let prefix = item["prefix"] else {
                    throw ZipCreation.Failure.unsupportedItem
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

    private func stageZipExtraction(scope: String, source: String, fingerprint: String,
                                    temporary: String, retainCopy: Bool) -> [String: Any] {
        stageExtraction(operation: "extractZip", scope: scope, temporary: temporary) { root, staged, check, progress in
            let archive = try RelativeFileAddress(source)
            guard archive.name.lowercased().hasSuffix(".zip") else { throw ZipExtraction.Failure.invalidArchive }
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

    private func stageRarExtraction(scope: String, entries: [[String: String]], temporary: String) -> [String: Any] {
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
                    throw RarExtraction.Failure.invalidArchive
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
            guard let first = volumes.first else { throw RarExtraction.Failure.invalidArchive }
            try RarExtraction.read(first: first.address.url(in: scratch), staging: destination, checkCancellation: check, progress: progress)
            for (volume, retain) in volumes where retain {
                try check()
                let target = volume.url(in: destination)
                guard !files.fileExists(atPath: target.path) else { throw ArchiveOutput.Failure.invalidEntry }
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
              before == fingerprint, !before.hasPrefix("folder:") else { throw ExclusiveMoveError.sourceChanged }
        let original = address.url(in: root)
        var error: NSError?
        var outcome: Result<Void, Error>?
        NSFileCoordinator().coordinate(readingItemAt: original, options: [], error: &error) { coordinated in
            outcome = Result {
                guard coordinated.standardizedFileURL == original.standardizedFileURL,
                      case .present(let seen) = ExclusiveMove.observe(root: root, address: address),
                      seen == fingerprint else { throw ExclusiveMoveError.sourceChanged }
                try use(coordinated)
                guard case .present(let after) = ExclusiveMove.observe(root: root, address: address),
                      after == fingerprint else { throw ZipExtraction.Failure.verification }
            }
        }
        if let error { throw error }
        guard let outcome else { throw ZipExtraction.Failure.invalidArchive }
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
                throw FileCopyError.unsafeFile
            }
            let identity = try bookmark.withSelectedRoot(matching: scope) { root in
                try checkCancellation()
                try ExclusiveMove.createFolder(root: root, address: staged)
                guard case .present(let owner?) = ExclusiveMove.observe(root: root, address: staged),
                      owner.hasPrefix("folder:") else { throw ZipExtraction.Failure.invalidArchive }
                var complete = false
                defer {
                    if !complete, case .present(let current) = ExclusiveMove.observe(root: root, address: staged),
                       current == owner {
                        tidyinCleanup(operationName, "discardStaging") {
                            guard try VerifiedFileCopy.discard(root: root, staged: staged, identity: owner) else {
                                throw ExclusiveMoveError.sourceChanged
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
                    throw ZipExtraction.Failure.verification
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

func tidyinDiagnostic(_ operation: String, _ stage: String, _ error: Error) {
    let native = error as NSError
    NSLog("[tidyin-diag] operation=%@ stage=%@ type=%@ code=%ld", operation, stage, String(reflecting: type(of: error)), native.code)
    DiagnosticStore.shared.append(operation, stage, "native", native.code)
    if let underlying = native.userInfo[NSUnderlyingErrorKey] as? NSError {
        NSLog("[tidyin-diag] operation=%@ stage=%@ type=underlying code=%ld", operation, stage, underlying.code)
        DiagnosticStore.shared.append(operation, stage, "underlying", underlying.code)
    }
}

func tidyinCleanup(_ operation: String, _ stage: String, _ cleanup: () throws -> Void) {
    do { try cleanup() }
    catch { tidyinDiagnostic(operation, stage, error) }
}

// Keep provider errors and archive failures distinct while retaining the original
// diagnostic before converting them into a safe response for the interface.
private func tidyinFailure(_ operation: String, _ stage: String, _ error: Error) -> [String: Any] {
    if error is CancellationError { return ["status": "cancelled"] }
    tidyinDiagnostic(operation, stage, error)
    if let failure = error as? FileCopyError {
        switch failure {
        case .unsafeFile: return ["status": "invalid_input"]
        case .conflictingDestination: return ["status": "conflict"]
        case .insufficientCapacity: return ["status": "capacity"]
        case .changedDuringCopy: return ["status": "changed"]
        case .verificationFailed: return ["status": "verification_failed"]
        }
    }
    if let failure = error as? ZipCreation.Failure {
        switch failure {
        case .inputChanged: return ["status": "changed"]
        case .unsupportedItem: return ["status": "unsupported"]
        case .destinationExists: return ["status": "conflict"]
        case .insufficientCapacity: return ["status": "capacity"]
        case .verification: return ["status": "verification_failed"]
        }
    }
    if let failure = error as? ZipExtraction.Failure {
        switch failure {
        case .invalidArchive: return ["status": "invalid_archive"]
        case .unsupportedEntry: return ["status": "unsupported"]
        case .insufficientCapacity: return ["status": "capacity"]
        case .verification: return ["status": "verification_failed"]
        }
    }
    if let failure = error as? RarExtraction.Failure {
        switch failure {
        case .invalidArchive: return ["status": "invalid_archive"]
        case .encrypted: return ["status": "encrypted"]
        case .missing(let name): return ["status": "missing", "names": [name]]
        case .unsupportedEntry: return ["status": "unsupported"]
        case .insufficientCapacity: return ["status": "capacity"]
        }
    }
    if let failure = error as? ArchiveOutput.Failure {
        switch failure {
        case .invalidEntry: return ["status": "unsupported"]
        case .unexpectedSize: return ["status": "verification_failed"]
        case .outputUnavailable: return ["status": "unavailable"]
        }
    }
    if let failure = error as? FolderError {
        switch failure {
        case .requiresAccess: return ["status": "access"]
        case .invalidChild: return ["status": "invalid_input"]
        case .unavailable: return ["status": "unavailable"]
        }
    }
    if let failure = error as? ExclusiveMoveError {
        switch failure {
        case .invalidPath: return ["status": "invalid_input"]
        case .sourceChanged: return ["status": "changed"]
        case .unavailable: return ["status": "unavailable"]
        }
    }
    let native = error as NSError
    if native.domain == NSPOSIXErrorDomain {
        switch native.code {
        case Int(ENOSPC), Int(EDQUOT): return ["status": "capacity"]
        case Int(EACCES), Int(EPERM): return ["status": "access"]
        case Int(EEXIST): return ["status": "conflict"]
        default: break
        }
    } else if native.domain == NSCocoaErrorDomain {
        switch native.code {
        case NSFileWriteOutOfSpaceError: return ["status": "capacity"]
        case NSFileReadNoPermissionError, NSFileWriteNoPermissionError: return ["status": "access"]
        case NSFileWriteFileExistsError: return ["status": "conflict"]
        default: break
        }
    }
    return ["status": "unavailable"]
}
