import CryptoKit
import Darwin
import ExpoModulesCore
import Foundation
import PhotosUI
import UIKit
import UniformTypeIdentifiers

public final class TidyinFilesModule: Module {
    let bookmark = FolderBookmark()
    private let bookmarkQueue = DispatchQueue(label: "tidyin.bookmark", qos: .userInitiated)
    // Waiting for a server must not hold up anything else.
    private let smbQueue = DispatchQueue(label: "tidyin.smb.requests", qos: .userInitiated)
    private func smbAnswer(_ stage: String, _ action: () throws -> [String: Any]) -> [String: Any] {
        do { return try action().merging(["status": "ok"]) { value, _ in value } }
        catch let failure as SmbFailure {
            return ["status": "failed", "reason": failure.kind, "code": failure.code, "step": failure.step]
        }
        catch FolderError.requiresAccess { return ["status": "failed", "reason": "access", "code": ""] }
        catch {
            tidyinDiagnostic("smb", stage, error)
            return ["status": "failed", "reason": "unknown", "code": String((error as NSError).code)]
        }
    }
    private func mediaLease(scope: String, path: String, identity: String?, operation: String) -> MediaLease? {
        do { return try bookmark.mediaLease(scope: scope, path: path, expected: identity, operation: operation) }
        catch { tidyinDiagnostic(operation, "access", error); return nil }
    }
    private let thumbnailStore = ThumbnailStore()
    private let thumbnailQueue = DispatchQueue(label: "tidyin.thumbnails", qos: .utility)
    private var thumbnailScope: String?
    private func invalidateThumbnails(scope: String? = nil, path: String = "") {
        thumbnailQueue.async { [self] in thumbnailStore.invalidate(scope: scope, path: path) }
    }
    private func invalidateUnavailableThumbnailScope() {
        thumbnailQueue.async { [self] in
            if let thumbnailScope { thumbnailStore.invalidate(scope: thumbnailScope) }
            thumbnailScope = nil
        }
    }
    private func thumbnail(scope: String, path: String, identity: String, video: Bool, timeMs: Double,
                           revision: [String: Double]?) -> String? {
        func cacheKey(_ modified: Double, _ size: Double) -> String {
            [scope, path, identity, String(video), String(timeMs), String(modified), String(size)]
                .map { "\($0.utf8.count):\($0)" }.joined()
        }
        guard !identity.isEmpty, (try? RelativeFileAddress(path)) != nil else { return tidyinGaveUp(nil) }
        guard let active = diagnosticOptional("thumbnail", "activeRoot", { try bookmark.activeRootID() }) ?? nil else {
            thumbnailStore.invalidate(scope: scope)
            if thumbnailScope == scope { thumbnailScope = nil }
            return nil
        }
        guard active == scope else { return tidyinGaveUp(nil) }
        thumbnailScope = scope
        // A display cache hit needs no remote file access. A miss still
        // obtains and verifies the actual source before generating anything.
        if let modified = revision?["modifiedAt"], let size = revision?["sizeBytes"] {
            do {
                if let hit = try thumbnailStore.cachedThumbnail(scope: scope, path: path, key: cacheKey(modified, size)) { return hit.absoluteString }
            } catch { tidyinDiagnostic("thumbnail", "cacheLookup", error) }
        }
        guard let lease = mediaLease(scope: scope, path: path, identity: identity, operation: "thumbnail") else { return nil }
        let actual = lease.revision()
        let key = cacheKey(actual?.modified ?? -1, Double(actual?.size ?? -1))
        do { return try thumbnailStore.thumbnail(lease: lease, scope: scope, path: path, key: key, video: video, timeMs: timeMs)?.absoluteString }
        catch { tidyinDiagnostic("thumbnail", "generate", error); return nil }
    }
    private func videoDuration(scope: String, path: String, identity: String, revision: [String: Double]) -> Double? {
        guard !identity.isEmpty, (try? RelativeFileAddress(path)) != nil else { return tidyinGaveUp(nil) }
        guard let active = diagnosticOptional("thumbnail", "activeRoot", { try bookmark.activeRootID() }) ?? nil,
              active == scope else { return tidyinGaveUp(nil) }
        let key = [identity, String(revision["modifiedAt"] ?? -1), String(revision["sizeBytes"] ?? -1)].joined(separator: "|")
        do {
            if let hit = try thumbnailStore.cachedDuration(scope: scope, path: path, key: key) { return hit }
        } catch { tidyinDiagnostic("thumbnail", "durationLookup", error) }
        guard let lease = mediaLease(scope: scope, path: path, identity: identity, operation: "thumbnail") else { return nil }
        do { return try thumbnailStore.duration(lease: lease, scope: scope, path: path, key: key) }
        catch { tidyinDiagnostic("thumbnail", "duration", error); return nil }
    }
    let importSources = SelectedImportFiles()
    private let importQueue = DispatchQueue(label: "tidyin.import", qos: .userInitiated)
    let photoQueue = DispatchQueue(label: "tidyin.photoSave", qos: .userInitiated)
    // Removing for good can take long; browsing must not wait behind it.
    private let purgeQueue = DispatchQueue(label: "tidyin.purge", qos: .utility)
    let archiveLock = NSLock()
    var archiveProgress: Progress?
    @MainActor private var selection: FolderPicker?
    @MainActor private var photoSelection: ImportPhotoPicker?
    @MainActor private var media: MediaPresentation?

    public func definition() -> ModuleDefinition {
        Name("TidyinFiles")

        OnCreate {
            // Only the link the screens wait for reports how far connecting has come.
            self.bookmark.share.browse.onStep = { [weak self] step in
                self?.sendEvent("onDirectoryProgress", ["stage": "connect", "step": step])
            }
            LivePreviewView.leaseFor = { [weak self] scope, path, identity in
                self?.mediaLease(scope: scope, path: path, identity: identity, operation: "livePreview")
            }
        }

        Function("livePreviewSupported") { true }

        View(LivePreviewView.self) {
            Prop("source") { (view: LivePreviewView, source: [String: String]) in view.show(source) }
        }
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
        AsyncFunction("resetAdDay") { (promise: Promise) in
            Task { @MainActor in promise.resolve(Monetization.shared.resetAdDay()) }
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
                    self.bookmark.share.archive.cancel()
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
                  ["unspecified", "type", "range", "error", "unknown"].contains(category) else { return tidyinGaveUp(()) }
            NSLog("[tidyin-diag] operation=%@ stage=%@ type=javascript category=%@ code=%@", operation, stage,
                  category, nativeCode.map(String.init) ?? "none")
            DiagnosticStore.shared.append(operation, stage, category, nativeCode)
            if operation == "runtime" && stage == "fatal" { DiagnosticStore.shared.flushForFatal() }
        }
        Function("recordDiagnosticDetails") { (operation: String, stage: String, category: String, nativeCode: Int?,
                                                reason: String, source: String?, line: Int?) in
            guard operation.range(of: "^[A-Za-z0-9]{1,40}$", options: .regularExpression) != nil,
                  stage.range(of: "^[A-Za-z0-9]{1,40}$", options: .regularExpression) != nil,
                  ["unspecified", "type", "range", "error", "unknown"].contains(category),
                  let context = ScriptDiagnosticContext(reason: reason, source: source, line: line) else { return tidyinGaveUp(()) }
            DiagnosticStore.shared.append(operation, stage, category, nativeCode, scriptContext: context)
            if operation == "runtime" && stage == "fatal" { DiagnosticStore.shared.flushForFatal() }
        }
        Function("recordPerformance") { (stage: String, elapsedMs: Int, count: Int, cached: Bool) in
            let allowed = ["bridgeRoundTrip", "bridgeAndQueue", "cacheLookup", "changesRoundTrip", "dbRecovery",
                           "dbIndex", "descendantOptimization", "refreshTotal",
                           "selectionToDisplay"]
            // The queue names its stages after the kind of change, such as queueRunDelete.
            let queued = stage.range(of: "^queue[A-Za-z]{1,30}$", options: .regularExpression) != nil
            guard allowed.contains(stage) || queued, elapsedMs >= 0, count >= -1 else { return tidyinGaveUp(()) }
            let value = "count\(count < 0 ? 0 : count)" + (cached ? "Cached" : "Fresh")
            DiagnosticStore.shared.append("folderPerformance", stage, "success", nil,
                                          elapsedMs: elapsedMs, value: value)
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
        AsyncFunction("readDevelopmentDiagnostics") { () -> String in
#if DEBUG
            return String(decoding: try DiagnosticStore.shared.exportData(), as: UTF8.self)
#else
            return ""
#endif
        }
        Function("trashUptimeMs") { TrashPurge.continuousClockMs() }
        AsyncFunction("verifyTrashContents") { (scope: String, path: String, owner: String, manifest: [String: String]) -> Bool in
            do {
                if let record = try self.bookmark.managedShare(scope) {
                    return try self.bookmark.share.trashMatches(record, path: path, owner: owner, manifest: manifest)
                }
                return try self.bookmark.withLeasedRoot(matching: scope) { root in
                    try TrashPurge.matches(root: root, address: RelativeFileAddress(path), ownedIdentity: owner, manifest: manifest)
                }
            } catch {
                tidyinDiagnostic("verifyTrash", "inspect", error)
                return false
            }
        }.runOnQueue(purgeQueue)
        AsyncFunction("purgeTrash") { (scope: String, path: String, owner: String, manifest: [String: String]) -> String in
            defer { self.invalidateThumbnails(scope: scope, path: path) }
            do {
                if let record = try self.bookmark.managedShare(scope) {
                    return self.bookmark.share.purge(record, path: path, owner: owner, manifest: manifest).rawValue
                }
                let result = try self.bookmark.withLeasedRoot(matching: scope) { root in
                    try TrashPurge.remove(root: root, address: RelativeFileAddress(path), ownedIdentity: owner, manifest: manifest).rawValue
                }
                return result
            } catch {
                tidyinDiagnostic("purgeTrash", "access", error)
                return "pending"
            }
        }.runOnQueue(purgeQueue)
        Events("onImportProgress")
        Events("onArchiveProgress")
        Events("onDirectoryProgress")

        Function("cancelArchive") {
            self.archiveLock.lock()
            defer { self.archiveLock.unlock() }
            self.archiveProgress?.cancel()
            self.bookmark.share.archive.cancel()
        }

        AsyncFunction("retireShareSources") { (scope: String) -> String in
            do {
                guard let record = try self.bookmark.managedShare(scope) else { return tidyinGaveUp("blocked") }
                return self.bookmark.share.retireFetched(record)
            } catch {
                tidyinDiagnostic("retireShareSources", "access", error)
                return "blocked"
            }
        }.runOnQueue(importQueue)

        AsyncFunction("stageZip") { (scope: String, temporary: String, entries: [[String: String]]) -> [String: Any] in
            self.stageZip(scope: scope, temporary: temporary, entries: entries)
        }.runOnQueue(importQueue)
        AsyncFunction("stageZipExtraction") {
            (scope: String, source: String, fingerprint: String, temporary: String, retainCopy: Bool) -> [String: Any] in
            self.stageZipExtraction(scope: scope, source: source, fingerprint: fingerprint, temporary: temporary, retainCopy: retainCopy)
        }.runOnQueue(importQueue)
        AsyncFunction("rarHeaders") { (scope: String, candidates: [[String: String]]) -> [String: String] in
            do {
                if let record = try self.bookmark.managedShare(scope) {
                    return try self.shareRarHeaders(record, candidates: candidates)
                }
                return try self.bookmark.withSelectedRoot(matching: scope) { root in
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
                  let strings = Bundle(url: localized) else { return tidyinGaveUp(nil) }
            let key = "showDescendants"
            let label = strings.localizedString(forKey: key, value: nil, table: "Localizable")
            return label == key ? nil : label
        }

#if DEBUG
        AsyncFunction("probeRoot") { (check: String, attempts: Int, intervalMs: Int, promise: Promise) in
            guard ["all", "url", "access", "attributes", "list", "bookmark", "resolve"].contains(check),
                  (1...3).contains(attempts), (0...3000).contains(intervalMs) else {
                _ = tidyinGaveUp(())
                promise.reject("ERR_PROBE_OPTIONS", "Invalid folder diagnostics options")
                return
            }
            Task { @MainActor in
                guard self.selection == nil,
                      let parent = self.appContext?.utilities?.currentViewController(),
                      parent.presentedViewController == nil else {
                    _ = tidyinGaveUp(())
                    promise.reject("ERR_PICKER_UNAVAILABLE", "The folder picker is unavailable")
                    return
                }
                let controller = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
                let delegate = FolderPicker { [weak self] urls in
                    guard let self else { promise.resolve([]); return }
                    guard let url = urls.first else {
                        self.selection = nil
                        promise.resolve([])
                        return
                    }
                    // File coordination can wait on a network provider. Keep the
                    // picker guard until it finishes, without blocking the UI.
                    self.bookmarkQueue.async { [self] in
                        let rows = self.bookmark.probe(url, check: check, attempts: attempts, intervalMs: intervalMs)
                        DispatchQueue.main.async { [self] in
                            self.selection = nil
                            promise.resolve(rows)
                        }
                    }
                }
                self.selection = delegate
                controller.delegate = delegate
                controller.presentationController?.delegate = delegate
                controller.modalPresentationStyle = .fullScreen
                parent.present(controller, animated: true)
            }
        }

#endif
        AsyncFunction("selectRoot") { (promise: Promise) in
            Task { @MainActor in
                guard self.selection == nil,
                      let parent = self.appContext?.utilities?.currentViewController(),
                      parent.presentedViewController == nil else {
                    _ = tidyinGaveUp(())
                    promise.reject("ERR_PICKER_UNAVAILABLE", "The folder picker is unavailable")
                    return
                }
                let controller = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
                let delegate = FolderPicker { [weak self] urls in
                    guard let self else { return }
                    guard let url = urls.first else {
                        self.selection = nil
                        promise.resolve(false)
                        return
                    }
                    self.sendEvent("onDirectoryProgress", ["stage": "select"])
                    // File coordination can wait on a network provider. Keep the
                    // picker guard until it finishes, without blocking the UI.
                    self.bookmarkQueue.async { [self] in
                        let result = Result { try self.bookmark.select(url) }
                        DispatchQueue.main.async { [self] in
                            self.selection = nil
                            switch result {
                            case .success:
                                promise.resolve(true)
                            case .failure(let error):
                                tidyinDiagnostic("selectRoot", "save", error)
                                promise.reject("ERR_ROOT_ACCESS", "The selected folder could not be saved (" + diagnosticSummary(error) + ")")
                            }
                        }
                    }
                }
                self.selection = delegate
                controller.delegate = delegate
                controller.presentationController?.delegate = delegate
                controller.modalPresentationStyle = .fullScreen
                parent.present(controller, animated: true)
            }
        }

        AsyncFunction("pickImportFiles") { (promise: Promise) in
            Task { @MainActor in
                guard self.selection == nil, self.media == nil,
                      let parent = self.appContext?.utilities?.currentViewController(),
                      parent.presentedViewController == nil else {
                    _ = tidyinGaveUp(())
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
                controller.presentationController?.delegate = delegate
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
                controller.presentationController?.delegate = delegate
                parent.present(controller, animated: true)
            }
        }

        Function("cancelImport") { () -> Void in self.stopImport() }
        Function("releaseImportSources") { self.importSources.release() }
        AsyncFunction("removeImportedOriginal") { (scope: String, token: String, path: String, identity: String, digest: String) -> Bool in
            do {
                if let record = try self.bookmark.managedShare(scope) {
                    return try self.removeShareImportedOriginal(record, token: token, path: path,
                                                                identity: identity, digest: digest)
                }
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
            do {
                if let record = try self.bookmark.managedShare(scope) {
                    return try self.sameShareBytes(record, staged: staged, fingerprint: fingerprint,
                                                   candidate: candidate, candidateIdentity: candidateIdentity)
                }
                return try self.bookmark.withSelectedRoot(matching: scope) {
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
                if let record = try self.bookmark.managedShare(scope) {
                    let found = try self.bookmark.share.entry(record, path: staged, link: self.bookmark.share.archive)
                    guard found?.identity == fingerprint else { return tidyinGaveUp(false) }
                    try self.bookmark.share.discard(record, staged: staged)
                    return true
                }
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
            catch FolderError.requiresAccess {
                tidyinRefusal("readDirectory", "needsAccess")
                return ["status": "needs_access"]
            }
            catch let failure as DiagnosticFailure {
                tidyinDiagnostic("readDirectory", "read", failure)
                // Attribute lookup on a child is distinct from resolving the saved root.
                let cause = failure.cause as NSError
                if !segments.isEmpty, failure.stage == "targetAttributes",
                   (cause.domain == NSCocoaErrorDomain && cause.code == NSFileReadNoSuchFileError)
                    || (cause.domain == NSPOSIXErrorDomain && cause.code == Int(ENOENT)) {
                    return ["status": "missing"]
                }
                if let folderError = failure.cause as? FolderError, case .requiresAccess = folderError {
                    return ["status": "needs_access"]
                }
                return ["status": "incomplete"]
            }
            catch { tidyinDiagnostic("readDirectory", "read", error); return ["status": "incomplete"] }
        }

        // Describes only the names not in `known`. The app reads everything if this fails.
        AsyncFunction("readDirectoryChanges") { (segments: [String], known: [String]) -> [String: Any] in
            do { return try self.bookmark.read(segments: segments, known: Set(known.map { Data($0.utf8) })) }
            catch FolderError.requiresAccess {
                tidyinRefusal("readDirectory", "needsAccess")
                return ["status": "needs_access"]
            }
            catch { tidyinDiagnostic("readDirectory", "changes", error); return ["status": "incomplete"] }
        }

        AsyncFunction("readDirectoryWithProgress") { (segments: [String], request: String) -> [String: Any] in
            do {
                return try self.bookmark.read(segments: segments) { completed, total in
                    self.sendEvent("onDirectoryProgress", ["stage": "read", "request": request,
                        "completed": completed, "total": total])
                }
            } catch FolderError.requiresAccess {
                tidyinRefusal("readDirectory", "needsAccess")
                return ["status": "needs_access"]
            }
            catch { tidyinDiagnostic("readDirectory", "read", error); return ["status": "incomplete"] }
        }

        AsyncFunction("activeRootId") { () -> String? in
            do {
                let root = try self.bookmark.activeRootID()
                if let root {
                    self.thumbnailQueue.async { [self] in self.thumbnailScope = root }
                } else { self.invalidateUnavailableThumbnailScope() }
                return root
            } catch { self.invalidateUnavailableThumbnailScope(); tidyinDiagnostic("activeRootId", "read", error); return nil }
        }

        AsyncFunction("validateDirectory") { (scope: String, segments: [String], identity: String?) -> Bool in
            do { return try self.bookmark.validateDirectory(scope: scope, segments: segments, identity: identity) }
            catch { tidyinDiagnostic("validateDirectory", "access", error); return false }
        }

        AsyncFunction("saveToPhotos") { (scope: String, path: String, identity: String?, video: Bool) -> String in
            self.saveToPhotos(scope: scope, path: path, identity: identity, video: video)
        }.runOnQueue(photoQueue)

        AsyncFunction("openMedia") {
            (scope: String, path: String, identity: String?, video: Bool, resumeMs: Double, options: [String: String], promise: Promise) in
            guard let lease = self.mediaLease(scope: scope, path: path, identity: identity, operation: "openMedia") else {
                promise.resolve(["status": "unavailable"])
                return
            }
            Task { @MainActor in
                guard AppSecurity.shared.canPresentContent, self.media == nil, self.selection == nil,
                      let host = self.appContext?.utilities?.currentViewController() else {
                    tidyinRefusal("openMedia", !AppSecurity.shared.canPresentContent ? "locked"
                        : self.media != nil ? "viewerOpen" : self.selection != nil ? "pickerOpen" : "noHost")
                    promise.resolve(["status": "unavailable", "reason": "busy"])
                    return
                }
                var photoOptions = options
                photoOptions["path"] = path
                photoOptions["identity"] = identity
                let presentation = MediaPresentation(lease: lease, photoLeaseFor: { [weak self] path, identity in
                    self?.mediaLease(scope: scope, path: path, identity: identity, operation: "openMedia")
                }, save: self.photoSaver(scope: scope)) { [weak self] result in
                    self?.media = nil
                    promise.resolve(result)
                }
                self.media = presentation
                if !(await presentation.present(from: host, video: video, resumeMs: resumeMs, options: photoOptions)) {
                    if self.media === presentation {
                        self.media = nil
                        promise.resolve(["status": "unavailable"].merging(presentation.failure) { status, _ in status })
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
                guard let excluded = values.isExcludedFromBackup else { return tidyinGaveUp("unknown") }
                return excluded ? "excluded" : "eligible"
            } catch { tidyinDiagnostic("backup", "policy", error); return "unknown" }
        }

        AsyncFunction("storageStats") { () -> [String: Double]? in
            do {
                let attributes = try FileManager.default.attributesOfFileSystem(forPath: NSHomeDirectory())
                guard let total = attributes[.systemSize] as? NSNumber,
                      let free = attributes[.systemFreeSize] as? NSNumber else { return tidyinGaveUp(nil) }
                return ["total": total.doubleValue, "free": free.doubleValue,
                        "cache": Double(try self.thumbnailStore.cacheBytes())]
            } catch { tidyinDiagnostic("storage", "read", error); return nil }
        }.runOnQueue(thumbnailQueue)

        AsyncFunction("configureThumbnailCache") { (limit: Int, quality: String) -> Bool in
            do { return try self.thumbnailStore.configure(qualityName: quality) }
            catch { tidyinDiagnostic("thumbnailCache", "configure", error); return false }
        }.runOnQueue(thumbnailQueue)

        AsyncFunction("configureThumbnailQuality") { (quality: String) -> Bool in
            do { return try self.thumbnailStore.configure(qualityName: quality) }
            catch { tidyinDiagnostic("thumbnailCache", "configure", error); return false }
        }.runOnQueue(thumbnailQueue)

        AsyncFunction("clearThumbnailCache") { () -> Bool in
            do { try self.thumbnailStore.clear(); return true }
            catch { tidyinDiagnostic("thumbnailCache", "clear", error); return false }
        }.runOnQueue(thumbnailQueue)

        AsyncFunction("thumbnail") { (scope: String, path: String, identity: String, video: Bool, timeMs: Double) -> String? in
            self.thumbnail(scope: scope, path: path, identity: identity, video: video, timeMs: timeMs, revision: nil)
        }.runOnQueue(thumbnailQueue)

        AsyncFunction("thumbnailWithRevision") { (scope: String, path: String, identity: String, video: Bool,
                                                 timeMs: Double, revision: [String: Double]) -> String? in
            self.thumbnail(scope: scope, path: path, identity: identity, video: video, timeMs: timeMs, revision: revision)
        }.runOnQueue(thumbnailQueue)

        AsyncFunction("videoDuration") { (scope: String, path: String, identity: String,
                                         revision: [String: Double]) -> Double? in
            self.videoDuration(scope: scope, path: path, identity: identity, revision: revision)
        }.runOnQueue(thumbnailQueue)

        AsyncFunction("coverImage") { (scope: String, path: String, identity: String, video: Bool, timeMs: Double) -> String? in
            guard let lease = self.mediaLease(scope: scope, path: path, identity: identity, operation: "coverImage") else { return nil }
            return self.thumbnailStore.imageData(lease: lease, video: video, timeMs: timeMs)?.base64EncodedString()
        }.runOnQueue(thumbnailQueue)

        Function("appTrashAvailable") { true }

        AsyncFunction("folderHistory") { () -> [[String: Any]] in
            do { return try self.bookmark.history() }
            catch { tidyinDiagnostic("folderHistory", "list", error); return [] }
        }.runOnQueue(bookmarkQueue)

        AsyncFunction("openRecentFolder") { (id: String) -> [String: Any] in
            self.smbAnswer("openRecent") { try self.bookmark.openRecent(id); return [:] }
        }.runOnQueue(smbQueue)

        AsyncFunction("removeRecentFolder") { (id: String) -> Bool in
            do { try self.bookmark.records.remove(id); return true }
            catch { tidyinDiagnostic("folderHistory", "remove", error); return false }
        }.runOnQueue(bookmarkQueue)

        AsyncFunction("smbShares") { (server: String, user: String, password: String) -> [String: Any] in
            self.smbAnswer("shares") {
                let account = SmbAccount(server: server, user: user, password: password, share: "")
                let shares = try self.bookmark.share.browse.run(account, stage: "shares") { try await $0.listShares() }
                // Disk shares only, without the administrative ones whose names end in "$".
                return ["names": shares.filter { $0.type.rawValue & 0x0FFFFFFF == 0 && !$0.name.hasSuffix("$") }
                    .map { $0.name }.sorted { $0.localizedStandardCompare($1) == .orderedAscending }]
            }
        }.runOnQueue(smbQueue)

        AsyncFunction("smbFolders") { (server: String, user: String, password: String,
                                      share: String, path: String) -> [String: Any] in
            self.smbAnswer("folders") {
                let account = SmbAccount(server: server, user: user, password: password, share: share)
                let folder = try SmbShare.safe(path)
                let files = try self.bookmark.share.browse.run(account, stage: "folders", seconds: 120) {
                    try await $0.listDirectory(path: folder)
                }
                return ["names": files.filter { $0.isDirectory && SmbShare.visible($0) }
                    .map { $0.name }.sorted { $0.localizedStandardCompare($1) == .orderedAscending }]
            }
        }.runOnQueue(smbQueue)

        AsyncFunction("smbManage") { (server: String, user: String, password: String,
                                     share: String, path: String, remember: Bool) -> [String: Any] in
            self.smbAnswer("manage") {
                let folder = try SmbShare.safe(path)
                let record = FolderRecord(
                    id: FolderRecord.smbID(server: server, user: user, share: share, path: folder), kind: "smb",
                    label: folder.split(separator: "/").last.map(String.init) ?? share,
                    used: Date().timeIntervalSince1970 * 1000, server: server, user: user, share: share,
                    path: folder, remember: remember)
                let account = SmbAccount(server: server, user: user, password: password, share: share)
                // Kept only once it has worked, so a mistyped one does not replace the saved one.
                try self.bookmark.manage(record, account: account)
                self.bookmark.records.keepPassword(password, for: record.id, remember: remember)
                return [:]
            }
        }.runOnQueue(smbQueue)

        Function("smbCancel") { () -> Void in self.bookmark.share.browse.cancel() }

        Function("isSharedRoot") { (scope: String) -> Bool in
            diagnosticOptional("smb", "isShared") { try self.bookmark.managedShare(scope) != nil } ?? false
        }

        Function("isWritableShare") { (scope: String) -> Bool in self.canWriteShare(scope) }

        Function("smbWriteDenied") { (scope: String) -> Bool in self.shareRefusedWrite(scope) }

        Function("smbLastFailure") { () -> [String: String]? in
            let active = diagnosticOptional("smb", "lastFailure") { try self.bookmark.managedShare() }
            guard let record = active ?? nil, let server = record.server, let share = record.share else { return nil }
            return self.bookmark.share.browse.lastFailure(server: server, share: share)
        }

        AsyncFunction("isNetworkRoot") { (scope: String) -> Bool in
            do {
                if try self.bookmark.managedShare(scope) != nil { return true }
                return try self.bookmark.withSelectedRoot(matching: scope) { ExclusiveMove.isNetworkLocation($0) } }
            catch {
                tidyinDiagnostic("isNetworkRoot", "access", error)
                return false
            }
        }
        AsyncFunction("keepsNoTrash") { (scope: String) -> Bool in
            do {
                if try self.bookmark.managedShare(scope) != nil { return true }
                return try self.bookmark.withSelectedRoot(matching: scope) {
                    let network = ExclusiveMove.isNetworkLocation($0)
                    let shared = AppTrash.sharesVolume($0)
                    DiagnosticStore.shared.append("keepsNoTrash", "decided", "probe", nil,
                        value: network ? "network" : shared ? "sameVolume" : "otherVolume")
                    return network || !shared
                }
            } catch {
                tidyinDiagnostic("keepsNoTrash", "access", error)
                return false
            }
        }
        AsyncFunction("observeFile") { (scope: String, path: String) -> [String: Any] in
            do {
                if let record = try self.bookmark.managedShare(scope) {
                    let found = try self.bookmark.share.entry(record, path: path, link: self.bookmark.share.browse)
                    return (found.map { FileEvidence.present($0.identity) } ?? .absent).result
                }
                let address = try RelativeFileAddress(path)
                return try self.bookmark.withSelectedRoot(matching: scope) {
                    ExclusiveMove.observe(root: $0, address: address).result
                }
            } catch {
                tidyinDiagnostic("observeFile", "observe", error)
                return FileEvidence.unknown.result
            }
        }

        AsyncFunction("moveExclusive") { (scope: String, source: String, destination: String, expected: String) throws -> Void in
            do {
            let from = try RelativeFileAddress(source)
            let to = try RelativeFileAddress(destination)
            if let record = try self.bookmark.managedShare(scope) {
                if SmbShare.isStaging(source) {
                    try self.bookmark.share.publish(record, staged: source, destination: destination, expected: expected)
                } else {
                    try self.bookmark.share.move(record, source: source, destination: destination, expected: expected)
                }
                self.invalidateThumbnails(scope: scope, path: source)
                self.invalidateThumbnails(scope: scope, path: destination)
                return
            }
            try self.bookmark.withSelectedRoot(matching: scope) {
                do { try ExclusiveMove.move(root: $0, source: from, destination: to, expected: expected) }
                catch {
                    // A refused move to or from the app trash is most likely about the volume.
                    let inApp = AppTrash.holds(from.segments) || AppTrash.holds(to.segments)
                    DiagnosticStore.shared.append("moveExclusive", inApp ? "appTrashRefused" : "folderRefused", "probe", nil,
                        value: ExclusiveMove.isNetworkLocation($0) ? "network"
                            : AppTrash.sharesVolume($0) ? "sameVolume" : "otherVolume")
                    throw error
                }
            }
            self.invalidateThumbnails(scope: scope, path: source)
            self.invalidateThumbnails(scope: scope, path: destination)
            } catch {
                tidyinDiagnostic("moveExclusive", "execute", error)
                throw error
            }
        }

        AsyncFunction("createFolder") { (scope: String, path: String) throws -> Void in
            do {
            let address = try RelativeFileAddress(path)
            if let record = try self.bookmark.managedShare(scope) {
                try self.bookmark.share.createFolder(record, path: path)
                return
            }
            try self.bookmark.withSelectedRoot(matching: scope) {
                try ExclusiveMove.createFolder(root: $0, address: address)
            }
            } catch {
                tidyinDiagnostic("createFolder", "execute", error)
                throw error
            }
        }
    }


}
