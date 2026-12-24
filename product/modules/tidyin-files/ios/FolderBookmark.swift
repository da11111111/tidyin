import CryptoKit
import Darwin
import Foundation
import UIKit
import UniformTypeIdentifiers

enum FolderError: Error {
    case requiresAccess
    case invalidChild
    case unavailable
}

/// Adds up what each per-item step of a listing takes. Release builds only run the step.
private struct StepTimes {
#if DEBUG
    private var spent = [String: TimeInterval]()
#endif

    func mark() -> TimeInterval { ProcessInfo.processInfo.systemUptime }

    mutating func add(_ stage: String, since began: TimeInterval) {
#if DEBUG
        spent[stage, default: 0] += ProcessInfo.processInfo.systemUptime - began
#endif
    }

    func report(to trace: RootSelectionTrace) {
#if DEBUG
        for (stage, total) in spent {
            trace.record(stage, started: ProcessInfo.processInfo.systemUptime - total)
        }
#endif
    }
}

final class FolderBookmark {
    private let lock = NSLock()
    private let manager = FileManager.default
    private(set) var records: FolderRecords!
    private(set) var share: SmbShare!

    init() {
        records = FolderRecords { [unowned self] in try self.managedFolder() }
        share = SmbShare(records: records)
    }

    /// The share being managed, when the managed folder is one the app connects to itself.
    func managedShare(_ scope: String? = nil) throws -> FolderRecord? {
        guard let record = try records.activeShare(), scope == nil || record.id == scope else { return nil }
        return record
    }

    private func scopeIdentifier(_ bookmark: Data) -> String {
        SHA256.hash(data: bookmark).map { String(format: "%02x", $0) }.joined()
    }

    private func knownFolders() throws -> URL {
        try managedFolder().appendingPathComponent("known-folders", isDirectory: true)
    }

    // Failing to remember only means organizing that folder again, never a failed selection.
    private func remember(_ bookmark: Data) {
        guard let folder = diagnosticOptional("knownFolders", "locate", { try knownFolders() }) else { return }
        _ = diagnosticOptional("knownFolders", "create") { try manager.createDirectory(at: folder, withIntermediateDirectories: true) }
        do { try bookmark.write(to: folder.appendingPathComponent(scopeIdentifier(bookmark)),
                            options: [.atomic, .completeFileProtection])
        } catch { tidyinDiagnostic("knownFolders", "write", error) }
    }

    private func knownBookmark(for url: URL) -> Data? {
        guard let folder = diagnosticOptional("knownFolders", "locate", { try knownFolders() }) else { return nil }
        let files = diagnosticOptional("knownFolders", "list", ignoreMissing: true) {
            try manager.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        } ?? []
        for file in files {
            var stale = false
            guard let saved = diagnosticOptional("knownFolders", "readSaved", { try Data(contentsOf: file) }),
                  let resolved = diagnosticOptional("knownFolders", "resolveSaved", {
                      try URL(resolvingBookmarkData: saved, bookmarkDataIsStale: &stale)
                  }),
                  !stale, resolved.standardizedFileURL == url.standardizedFileURL,
                  resolved.startAccessingSecurityScopedResource() else { continue }
            resolved.stopAccessingSecurityScopedResource()
            return saved
        }
        return nil
    }

    // The retained picker scope is owned until the selection changes or this instance is released.
    private var sessionSelection: Selection?
    // Keep a resolved bookmark URL without retaining an active scope. Each
    // operation still acquires and checks its own security scope.
    private var restoredSelection: Selection?

    deinit { sessionSelection?.root.stopAccessingSecurityScopedResource() }

    private struct Selection {
        let root: URL
        let id: String
        let securityScoped: Bool
    }

    private func currentSelection() throws -> Selection? {
        // A folder on this device must not come back while a share is managed.
        if try records.activeShare() != nil { return nil }
        if let sessionSelection { return sessionSelection }
        if let restoredSelection { return restoredSelection }
#if targetEnvironment(simulator)
        // A preview in the browser cannot pass a launch environment, so its build says so in Info.plist.
        let preview = Bundle.main.object(forInfoDictionaryKey: "TidyinPreviewFixture") as? Bool == true
        if let value = ProcessInfo.processInfo.environment["TIDYIN_SIMULATOR_FIXTURE"]
            ?? (preview ? "00000000-0000-4000-8000-000000000001" : nil),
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
                if preview { try writePreviewPhotos(into: root) }
            }
            return Selection(root: root, id: "simulator-" + fixture.uuidString, securityScoped: false)
        }
#endif
        // A previous persistent selection remains on disk for recovery, but is
        // not implicitly restored after a session-only selection.
        if try hasSessionMarker() { return nil }
        let bookmark: Data
        do { bookmark = try Data(contentsOf: storage()) }
        catch CocoaError.fileReadNoSuchFile { return nil }
        var stale = false
        let root = try URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &stale)
        guard !stale else { throw tidyinGaveUp(FolderError.requiresAccess) }
        let selection = Selection(root: root, id: scopeIdentifier(bookmark), securityScoped: true)
        restoredSelection = selection
        return selection
    }

#if targetEnvironment(simulator)
    /// Enough pictures of different shapes to judge a layout by.
    private func writePreviewPhotos(into root: URL) throws {
        let photos = root.appendingPathComponent("sample-photos", isDirectory: true)
        try manager.createDirectory(at: photos, withIntermediateDirectories: false)
        for index in 0..<24 {
            let size = index % 3 == 0 ? CGSize(width: 600, height: 800) : CGSize(width: 800, height: 600)
            let data = UIGraphicsImageRenderer(size: size).jpegData(withCompressionQuality: 0.8) { context in
                UIColor(hue: CGFloat(index) / 24, saturation: 0.55, brightness: 0.85, alpha: 1).setFill()
                context.fill(CGRect(origin: .zero, size: size))
                ("\(index + 1)" as NSString).draw(at: CGPoint(x: 40, y: 40), withAttributes: [
                    .font: UIFont.boldSystemFont(ofSize: 160), .foregroundColor: UIColor.white])
            }
            // The first few also sit at the top, where the app opens.
            let folder = index < 8 ? root : photos
            try data.write(to: folder.appendingPathComponent(String(format: "sample-%02d.jpg", index + 1)),
                           options: .withoutOverwriting)
        }
    }
#endif

    private func managedFolder() throws -> URL {
        var folder = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                     appropriateFor: nil, create: true)
            .appendingPathComponent("managed-root", isDirectory: true)
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try folder.setResourceValues(values)
        return folder
    }

    private func storage() throws -> URL {
        try managedFolder().appendingPathComponent("root.bookmark")
    }

    private func sessionMarker() throws -> URL {
        try storage().appendingPathExtension("session-only")
    }

    private func hasSessionMarker() throws -> Bool {
        do { _ = try Data(contentsOf: sessionMarker()); return true }
        catch CocoaError.fileReadNoSuchFile { return false }
    }

    private func removeSessionMarker() throws {
        do { try manager.removeItem(at: sessionMarker()) }
        catch CocoaError.fileNoSuchFile { }
    }

    private func releaseSession() {
        restoredSelection = nil
        if let sessionSelection {
            sessionSelection.root.stopAccessingSecurityScopedResource()
            self.sessionSelection = nil
        }
    }

    private func selectedBookmark(_ url: URL, trace: RootSelectionTrace) throws -> Data {
        try trace.measure("bookmark") {
            try diagnosticStep("bookmark") {
                try url.bookmarkData(options: .minimalBookmark,
                                     includingResourceValuesForKeys: nil, relativeTo: nil)
            }
        }
    }

    func select(_ url: URL) throws {
        let trace = RootSelectionTrace("selectRoot")
        try trace.measure("selectTotal") { try select(url, trace: trace) }
    }

    private func select(_ url: URL, trace: RootSelectionTrace) throws {
        lock.lock()
        defer { lock.unlock() }
        try trace.measure("access") {
            try diagnosticStep("access") {
                guard url.startAccessingSecurityScopedResource() else { throw tidyinGaveUp(FolderError.requiresAccess) }
            }
        }
        var ownsScope = true
        defer {
            if ownsScope {
                url.stopAccessingSecurityScopedResource()
                trace.record("release")
            }
        }
        trace.inspectName(url, stage: "picker")
        trace.attributes(url)
        // Probe both operations independently, even if listing fails.
        let listing = Result { try trace.probeList(url, stage: "directList") }
        let bookmarkResult = Result { try selectedBookmark(url, trace: trace) }
        // No selection is committed if the directory cannot be listed.
        try listing.get()
        let bookmark: Data
        do {
            bookmark = try bookmarkResult.get()
        } catch {
            // Retain the original URL and its already-open scope. Keep any old
            // persistent bookmark intact, and prevent it being auto-restored
            // as the new selection on a later launch.
            try trace.measure("sessionMarker") {
                try Data("session-only".utf8).write(to: sessionMarker(), options: [.atomic, .completeFileProtection])
            }
            try records.activate(nil)
            releaseSession()
            sessionSelection = Selection(root: url, id: "session-" + UUID().uuidString, securityScoped: true)
            ownsScope = false
            trace.record("sessionOnly")
            return
        }
        // Verify without the picker lease so the stored bookmark is tested
        // independently of the temporary grant.
        url.stopAccessingSecurityScopedResource()
        ownsScope = false
        trace.record("release")
        try trace.verify(bookmark)
        let destination = try trace.measure("prepare") {
            try diagnosticStep("prepare") { try storage() }
        }
        try trace.measure("write") {
            try diagnosticStep("write") {
                // The folder id comes from the bookmark's bytes, so a folder chosen before
                // keeps the bookmark it had then.
                if let current = try? Data(contentsOf: destination) { remember(current) }
                let known = knownBookmark(for: url)
                trace.record("knownFolder", value: known == nil ? "new" : "reused")
                let kept = known ?? bookmark
                try kept.write(to: destination, options: [.atomic, .completeFileProtection])
                remember(kept)
                try removeSessionMarker()
                try records.activate(nil)
                _ = diagnosticOptional("folderHistory", "add") { try records.record(localRecord(kept, url: url)) }
            }
        }
        releaseSession()
    }

    private func localRecord(_ bookmark: Data, url: URL) -> FolderRecord {
        FolderRecord(id: scopeIdentifier(bookmark), kind: "local", label: Self.displayName(url),
                     used: Date().timeIntervalSince1970 * 1000, bookmark: bookmark,
                     network: ExclusiveMove.isNetworkLocation(url))
    }

    /// The last folders, newest first. A folder chosen before this list existed is added to it.
    func history() throws -> [[String: Any]] {
        lock.lock()
        defer { lock.unlock() }
        let shared = try records.activeShare()
        var current = shared?.id
        if shared == nil, try !hasSessionMarker() {
            let saved = diagnosticOptional("folderHistory", "readCurrent", ignoreMissing: true) {
                try Data(contentsOf: storage())
            }
            if let saved {
                current = scopeIdentifier(saved)
                if !records.all().contains(where: { $0.id == current }) {
                    _ = diagnosticOptional("folderHistory", "addCurrent") {
                        var stale = false
                        let url = try URL(resolvingBookmarkData: saved, bookmarkDataIsStale: &stale)
                        let scoped = url.startAccessingSecurityScopedResource()
                        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                        try records.record(localRecord(saved, url: url))
                    }
                }
            }
        }
        return records.all().map { record in
            var item: [String: Any] = ["id": record.id, "kind": record.kind, "label": record.label,
                                       "used": record.used, "active": record.id == current]
            if let server = record.server { item["server"] = server }
            if let user = record.user { item["user"] = user }
            if let shareName = record.share { item["share"] = shareName }
            if let path = record.path { item["path"] = path }
            if record.network == true { item["network"] = true }
            return item
        }
    }

    /// Opens a folder of the list again. The share is read before anything is switched.
    func openRecent(_ id: String) throws {
        guard var record = records.all().first(where: { $0.id == id }) else {
            throw tidyinGaveUp(FolderError.unavailable)
        }
        record.used = Date().timeIntervalSince1970 * 1000
        if record.kind == "smb" {
            try manage(record, account: try share.account(record))
            return
        }
        guard let bookmark = record.bookmark else { throw tidyinGaveUp(FolderError.requiresAccess) }
        lock.lock()
        defer { lock.unlock() }
        var stale = false
        let url = try diagnosticStep("resolve") {
            try URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &stale)
        }
        guard !stale, url.startAccessingSecurityScopedResource() else { throw tidyinGaveUp(FolderError.requiresAccess) }
        defer { url.stopAccessingSecurityScopedResource() }
        let trace = RootSelectionTrace("openRecent", includeEnvironment: false)
        try trace.probeList(url, stage: "directList")
        remember(bookmark)
        try bookmark.write(to: storage(), options: [.atomic, .completeFileProtection])
        try removeSessionMarker()
        try records.activate(nil)
        releaseSession()
        try records.record(record)
    }

    /// Makes a share the managed folder once it has been listed.
    func manage(_ record: FolderRecord, account: SmbAccount) throws {
        let path = try SmbShare.safe(record.path ?? "")
        _ = try share.browse.run(account, stage: "open", seconds: 120) { try await $0.listDirectory(path: path) }
        // Cancelled while it was still being read: the managed folder stays as it was.
        if share.browse.wasCancelled { throw SmbFailure("cancelled") }
        lock.lock()
        defer { lock.unlock() }
        try records.activate(record)
        releaseSession()
        try records.record(record)
    }

#if DEBUG
    func probe(_ url: URL, check: String, attempts: Int, intervalMs: Int) -> [[String: Any]] {
        let trace = RootSelectionTrace("probeRoot")
        for attempt in 1...attempts {
            if attempt > 1 { Thread.sleep(forTimeInterval: Double(intervalMs) / 1000) }
            trace.attempt = attempt
            trace.record("url", value: url.isFileURL ? "file" : "other")
            if check == "url" { continue }
            do {
                let bookmark: Data
                do {
                    try trace.measure("access") {
                        guard url.startAccessingSecurityScopedResource() else { throw tidyinGaveUp(FolderError.requiresAccess) }
                    }
                    defer {
                        url.stopAccessingSecurityScopedResource()
                        trace.record("release")
                    }
                    trace.inspectName(url, stage: "picker")
                    if check == "access" { continue }
                    if check == "all" || check == "attributes" { trace.attributes(url) }
                    if check == "attributes" { continue }
                    if check == "all" || check == "list" {
                        do { try trace.list(url, stage: "directList") }
                        catch { trace.record("listUnavailable", value: "yes") }
                    }
                    if check == "list" { continue }
                    bookmark = try selectedBookmark(url, trace: trace)
                }
                if check != "bookmark" { try trace.verify(bookmark) }
            } catch {
                // measure already captured the failing stage and native chain.
                trace.record("attemptFailed", value: "yes")
            }
        }
        return trace.rows
    }
#endif

    private func childBoundary(_ child: URL, in directory: URL) -> ChildBoundaryAssessment {
        // A coordinator may return a different URL for its requested item.
        // Validate each enumerated child against that coordinated directory.
        let boundary = directory.resolvingSymlinksInPath().standardizedFileURL.pathComponents
        let resolved = child.resolvingSymlinksInPath().standardizedFileURL.pathComponents
        return .assess(directory: boundary, child: resolved)
    }

    private func checkChildBoundary(_ child: URL, in directory: URL) throws {
        guard childBoundary(child, in: directory) == .valid else {
            throw DiagnosticFailure(stage: "boundary", cause: FolderError.invalidChild)
        }
    }

    private func selectedChild(_ segment: String, in parent: URL, root: URL, trace: RootSelectionTrace) throws -> URL {
        guard !segment.isEmpty, segment != ".", segment != "..",
              !segment.contains("/"), !segment.contains("\0") else { throw tidyinGaveUp(FolderError.invalidChild) }
        var error: NSError?
        var child: Result<URL, Error>?
        NSFileCoordinator().coordinate(readingItemAt: parent, options: .withoutChanges, error: &error) { directory in
            child = Result {
                let entries = try RootSelectionTrace.children(at: directory, keys: [.isDirectoryKey, .isSymbolicLinkKey])
                let matches = entries.filter { $0.lastPathComponent.utf8.elementsEqual(segment.utf8) }
                guard matches.count == 1, let match = matches.first else { throw tidyinGaveUp(FolderError.invalidChild) }
                trace.inspectTarget(root: root, target: match)
                try trace.targetAttributes(match, requireNonSymlink: true)
                try checkChildBoundary(match, in: directory)
                return match
            }
        }
        if let error { throw DiagnosticFailure(stage: "coordinate", cause: error) }
        guard let child else { throw tidyinGaveUp(DiagnosticFailure(stage: "coordinate", cause: FolderError.unavailable)) }
        return try child.get()
    }

    // A provider may omit URL resource keys. Check the entry relative to the
    // open directory without following links before accepting a fallback.
    private func childType(_ child: URL, directory: Int32, keys: Set<URLResourceKey>,
                           failures: inout RootSelectionTrace.ChildFailureCounts) throws
        -> (isDirectory: Bool, isRegular: Bool, isLink: Bool, metadata: URLResourceValues?) {
        func flags(_ values: URLResourceValues) -> (Bool, Bool, Bool)? {
            if values.isSymbolicLink == true { return (false, false, true) }
            guard values.isSymbolicLink == false else { return nil }
            if values.isDirectory == true { return (true, false, false) }
            if values.isRegularFile == true { return (false, true, false) }
            if values.isDirectory == false && values.isRegularFile == false { return (false, false, false) }
            return nil
        }
        var metadata: URLResourceValues?
        do {
            let values = try child.resourceValues(forKeys: keys)
            metadata = values
            if let (folder, regular, link) = flags(values) {
                return (folder, regular, link, metadata)
            }
        } catch {
            failures.add(child, stage: "childFullAttributes", error: error)
            do {
                metadata = try child.resourceValues(forKeys: [.contentTypeKey, .contentModificationDateKey, .fileSizeKey])
            } catch {
                failures.add(child, stage: "childOptionalMetadata", error: error)
            }
        }
        // Some providers cannot return optional metadata together with type keys.
        do {
            let values = try child.resourceValues(forKeys: [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey])
            if let (folder, regular, link) = flags(values) { return (folder, regular, link, metadata) }
        } catch {
            failures.add(child, stage: "childTypeAttributes", error: error)
        }
        let name = child.lastPathComponent
        guard directory >= 0, !name.isEmpty, name != ".", name != "..",
              !name.contains("/"), !name.contains("\0") else { throw tidyinGaveUp(FolderError.invalidChild) }
        var info = stat()
        guard fstatat(directory, name, &info, AT_SYMLINK_NOFOLLOW) == 0 else {
            let code = Int(errno)
            tidyinRefusal("FolderBookmark", "childStat")
            throw NSError(domain: NSPOSIXErrorDomain, code: code)
        }
        let type = info.st_mode & mode_t(S_IFMT)
        return (type == mode_t(S_IFDIR), type == mode_t(S_IFREG), type == mode_t(S_IFLNK), metadata)
    }

    func read(segments: [String], known: Set<Data>? = nil, progress: ((Int, Int) -> Void)? = nil) throws -> [String: Any] {
        if let record = try managedShare() {
            return try share.list(record, segments: segments, known: known, progress: progress)
        }
        let trace = RootSelectionTrace("readDirectory", includeEnvironment: false)
        let start = ProcessInfo.processInfo.systemUptime
        var result = try trace.measure("readTotal") { try read(segments: segments, known: known, progress: progress, trace: trace) }
        result["nativeReadMs"] = Int((ProcessInfo.processInfo.systemUptime - start) * 1000)
        return result
    }

    private func read(segments: [String], known: Set<Data>?, progress: ((Int, Int) -> Void)?,
                      trace: RootSelectionTrace) throws -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        guard let selection = try diagnosticStep("resolve", { try currentSelection() }) else { return tidyinGaveUp(["status": "unselected"]) }
        let root = selection.root
        guard !selection.securityScoped || root.startAccessingSecurityScopedResource() else {
            releaseSession()
            throw DiagnosticFailure(stage: "access", cause: FolderError.requiresAccess)
        }
        defer { if selection.securityScoped { root.stopAccessingSecurityScopedResource() } }

        var target = root
        for segment in segments {
            target = try trace.measure("resolveChild") { try selectedChild(segment, in: target, root: root, trace: trace) }
        }

        let keys: Set<URLResourceKey> = [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey,
                                         .contentTypeKey, .contentModificationDateKey, .fileSizeKey]
        var listing: Result<(entries: [[String: Any]], skipped: Int, kept: [String]), Error>?
        var directoryLabel: String?
        try trace.measure("coordinate") {
            var error: NSError?
            NSFileCoordinator().coordinate(readingItemAt: target, options: .withoutChanges, error: &error) { directory in
                listing = Result {
                    trace.inspectTarget(root: root, target: directory)
                    // Coordination can change the access context even when the URL text matches.
                    try trace.targetAttributes(directory, requireNonSymlink: !segments.isEmpty)
                    directoryLabel = Self.displayName(directory)
#if DEBUG
                    // Only a full read is measured; a read of changes must not pay for this.
                    if known == nil {
                    // Times a listing that asks for names alone. It runs first, so the real
                    // listing below may be quicker than usual while this is here.
                    let probeStart = ProcessInfo.processInfo.systemUptime
                    let names = try? RootSelectionTrace.children(at: directory, keys: [])
                    trace.record("namesOnly", value: names.map { "count\($0.count)" }, started: probeStart)
                    // Times another way of getting type, size and date: one stat per name.
                    let statStart = ProcessInfo.processInfo.systemUptime
                    let probeDirectory = open(directory.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
                    if probeDirectory >= 0 {
                        var answered = 0
                        for name in names ?? [] {
                            var info = stat()
                            if fstatat(probeDirectory, name.lastPathComponent, &info, AT_SYMLINK_NOFOLLOW) == 0 { answered += 1 }
                        }
                        close(probeDirectory)
                        trace.record("statEach", value: "count\(answered)", started: statStart)
                    }
                    // Can folders be told from files without asking about each one?
                    let marked = names?.filter { $0.hasDirectoryPath }.count ?? 0
                    trace.record("namesMarkedFolders", value: "count\(marked)")
                    let typeListStart = ProcessInfo.processInfo.systemUptime
                    if let stream = opendir(directory.path) {
                        var folders = 0
                        var files = 0
                        var unknown = 0
                        while let item = readdir(stream) {
                            // Hidden entries, "." and ".." included, are not listed.
                            if withUnsafeBytes(of: item.pointee.d_name, { $0.first }) == UInt8(ascii: ".") { continue }
                            let type = Int32(item.pointee.d_type)
                            if type == DT_DIR { folders += 1 } else if type == DT_REG { files += 1 } else { unknown += 1 }
                        }
                        closedir(stream)
                        trace.record("typedFolders", value: "count\(folders)", started: typeListStart)
                        trace.record("typedFiles", value: "count\(files)")
                        trace.record("typedUnknown", value: "count\(unknown)")
                    }
                    }
#endif
                    let children = try trace.measure("list") {
                        // Asking for details with the names is what takes the time, so a read
                        // of changes asks for names alone and then about the new ones.
                        try known == nil ? RootSelectionTrace.children(at: directory, keys: Array(keys), trace: trace)
                            : RootSelectionTrace.children(at: directory, keys: [], trace: trace)
                    }
                    let descriptor = open(directory.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
                    defer { if descriptor >= 0 { close(descriptor) } }
                    var entries = [[String: Any]]()
                    var skipped = 0
                    var kept = [String]()
                    // Looked up once: resolving the folder again for every entry took seconds.
                    let listedPaths = [directory.path, directory.resolvingSymlinksInPath().path]
                    var failureCounts = RootSelectionTrace.ChildFailureCounts()
                    var fallbackFailures = RootSelectionTrace.ChildFailureCounts()
                    var boundaryRejections = ChildBoundaryRejections()
                    var firstFailure: Error?
                    var times = StepTimes()
                    let step = max(1, children.count / 100)
                    progress?(0, children.count)
                    try trace.measure("childProcessing") {
                    for (index, child) in children.enumerated() {
                        defer {
                            if (index + 1) % step == 0 || index + 1 == children.count { progress?(index + 1, children.count) }
                        }
                        if let known, known.contains(Data(child.lastPathComponent.utf8)) {
                            kept.append(child.lastPathComponent)
                            continue
                        }
                        let values: (isDirectory: Bool, isRegular: Bool, isLink: Bool, metadata: URLResourceValues?)
                        let typeStart = times.mark()
                        do {
                            values = try childType(child, directory: descriptor, keys: keys, failures: &fallbackFailures)
                        } catch {
                            failureCounts.add(child, stage: "childItemAttributes", error: error)
                            if firstFailure == nil { firstFailure = DiagnosticFailure(stage: "childItemAttributes", cause: error) }
                            skipped += 1
                            continue
                        }
                        times.add("childTypeTime", since: typeStart)
                        if values.isLink || (!values.isDirectory && !values.isRegular) { continue }
                        let optionalMetadata = values.metadata
                        // Reject this child without exposing or indexing it. Requested paths
                        // still use the strict checkChildBoundary above.
                        let boundaryStart = times.mark()
                        // Links were left out above, so a name lying directly in this folder cannot
                        // lead elsewhere. Anything else gets the full check.
                        let childName = child.lastPathComponent
                        // Compared byte for byte: two spellings of a name can be two folders.
                        let isDirect = childName != ".."
                            && listedPaths.contains { child.path.utf8.elementsEqual("\($0)/\(childName)".utf8) }
                        let boundary: ChildBoundaryAssessment = isDirect ? .valid : childBoundary(child, in: directory)
                        times.add("childBoundaryTime", since: boundaryStart)
                        guard boundary == .valid else {
                            boundaryRejections.record(boundary)
                            if firstFailure == nil { firstFailure = DiagnosticFailure(stage: "boundary", cause: FolderError.invalidChild) }
                            skipped += 1
                            continue
                        }
                        let contentType = optionalMetadata?.contentType ?? UTType(filenameExtension: child.pathExtension)
                        let kind: String
                        if values.isDirectory == true { kind = "folder" }
                        else if contentType?.conforms(to: .image) == true { kind = "photo" }
                        else if contentType?.conforms(to: .movie) == true { kind = "video" }
                        else if contentType?.conforms(to: .archive) == true
                                    || child.lastPathComponent.range(of: "\\.(zip|rar|[r-z][0-9]{2})$",
                                                                    options: [.regularExpression, .caseInsensitive]) != nil {
                            kind = "archive"
                        }
                        else { kind = "other" }
                        let identityStart = times.mark()
                        let identity = ExclusiveMove.indexIdentity(directory: descriptor, name: child.lastPathComponent)
                        times.add("childIdentityTime", since: identityStart)
                        let nameStart = times.mark()
                        var entry: [String: Any] = ["name": child.lastPathComponent, "kind": kind,
                                                    "stableIdentity": identity.map { $0 as Any } ?? NSNull()]
                        if kind == "folder" {
                            entry["displayName"] = Self.displayName(child) { stage, error in
                                fallbackFailures.add(child, stage: stage, error: error)
                            }
                            times.add("childNameTime", since: nameStart)
                        }
                        if let date = optionalMetadata?.contentModificationDate {
                            entry["modifiedAt"] = (date.timeIntervalSince1970 * 1000).rounded()
                        }
                        if values.isRegular, let size = optionalMetadata?.fileSize { entry["sizeBytes"] = size }
                        entries.append(entry)
                    }
                    }
                    times.report(to: trace)
#if DEBUG
                    trace.record("listedFolders", value: "count\(entries.filter { $0["kind"] as? String == "folder" }.count)")
#endif
                    trace.record("listedItems", value: "count\(children.count)")
                    trace.recordChildFailures(failureCounts, total: failureCounts.total)
                    trace.recordBoundaryRejections(boundaryRejections)
                    if fallbackFailures.total > 0 {
                        trace.recordChildFailures(fallbackFailures, total: fallbackFailures.total, label: "childFallbackFailures")
                    }
                    if ChildListingDisposition.assess(validCount: entries.count + kept.count, failureCount: skipped) == .failed {
                        throw firstFailure ?? DiagnosticFailure(stage: "childProcessing", cause: FolderError.unavailable)
                    }
                    return (entries, skipped, kept)
                }
            }
            if let error { throw DiagnosticFailure(stage: "coordinate", cause: error) }
            guard listing != nil else { throw tidyinGaveUp(FolderError.unavailable) }
        }
        guard let listing else { throw tidyinGaveUp(DiagnosticFailure(stage: "coordinate", cause: FolderError.unavailable)) }
        let collected = try listing.get()
        var result: [String: Any] = ["status": "complete", "label": Self.displayName(root),
                                     "rootId": selection.id, "entries": collected.entries]
        if collected.skipped > 0 {
            result["partial"] = true
            result["skippedCount"] = collected.skipped
        }
        if let directoryLabel { result["directoryLabel"] = directoryLabel }
        if known != nil { result["kept"] = collected.kept }
        return result
    }

    private static func displayName(_ url: URL, onFailure: ((String, Error) -> Void)? = nil) -> String {
        func read(_ stage: String, _ key: URLResourceKey) -> URLResourceValues? {
            do { return try url.resourceValues(forKeys: [key]) }
            catch {
                if let onFailure { onFailure(stage, error) }
                else { tidyinDiagnostic("displayName", stage, error) }
                return nil
            }
        }
        if let localized = read("localizedName", .localizedNameKey)?.localizedName, !localized.isEmpty {
            return localized
        }
        if let name = read("name", .nameKey)?.name, !name.isEmpty {
            return name
        }
        return url.lastPathComponent
    }

    func withSelectedRoot<T>(matching scope: String, _ body: (URL) throws -> T) throws -> T {
        lock.lock()
        defer { lock.unlock() }
        guard let selection = try currentSelection(), selection.id == scope else { throw tidyinGaveUp(FolderError.requiresAccess) }
        let root = selection.root
        guard !selection.securityScoped || root.startAccessingSecurityScopedResource() else {
            releaseSession()
            throw FolderError.requiresAccess
        }
        defer { if selection.securityScoped { root.stopAccessingSecurityScopedResource() } }
        return try body(root)
    }

    /// For long work: the folder stays accessible without keeping every other access waiting.
    func withLeasedRoot<T>(matching scope: String, _ body: (URL) throws -> T) throws -> T {
        let (root, leased) = try withSelectedRoot(matching: scope) { ($0, $0.startAccessingSecurityScopedResource()) }
        defer { if leased { root.stopAccessingSecurityScopedResource() } }
        return try body(root)
    }

    func activeRootID() throws -> String? {
        if let record = try managedShare() { return record.id }
        lock.lock()
        defer { lock.unlock() }
        guard let selection = try currentSelection() else { return tidyinGaveUp(nil) }
        if selection.securityScoped {
            guard selection.root.startAccessingSecurityScopedResource() else { releaseSession(); return nil }
            selection.root.stopAccessingSecurityScopedResource()
        }
        return selection.id
    }

    // Check the current security scope and target without enumerating children.
    // A cached listing is never exposed when this check fails.
    func validateDirectory(scope: String, segments: [String], identity: String?) throws -> Bool {
        if let record = try managedShare(scope) {
            if segments.isEmpty {
                _ = try share.browse.run(try share.account(record), stage: "validate", seconds: 10) {
                    try await $0.keepAlive()
                }
                return true
            }
            let found = try share.entry(record, path: segments.joined(separator: "/"), link: share.browse)
            return found?.isDirectory == true && found?.identity == identity
        }
        return try withSelectedRoot(matching: scope) { root in
            let trace = RootSelectionTrace("validateDirectory", includeEnvironment: false)
            var target = root
            if !segments.isEmpty {
                guard let identity else { return tidyinGaveUp(false) }
                let address = try RelativeFileAddress(segments.joined(separator: "/"))
                // openParent walks each component with O_NOFOLLOW. Never trust a
                // joined URL without checking its filesystem identity first.
                guard case .present(let actual) = ExclusiveMove.observe(root: root, address: address),
                      actual == identity else { return tidyinFailed("validateDirectory", "identity", false) }
                target = address.url(in: root)
                let readable = diagnosticOptional("validateDirectory", "attributes") {
                    try target.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .isReadableKey]).isReadable
                }
                if readable != true {
                    target = root
                    for segment in segments {
                        target = try selectedChild(segment, in: target, root: root, trace: trace)
                    }
                }
            }
            let boundary = root.resolvingSymlinksInPath().standardizedFileURL.pathComponents
            let resolved = target.resolvingSymlinksInPath().standardizedFileURL.pathComponents
            guard resolved.starts(with: boundary) else { throw tidyinGaveUp(FolderError.invalidChild) }
            let values = try target.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .isReadableKey])
            return values.isDirectory == true && values.isSymbolicLink == false && values.isReadable == true
        }
    }

    func mediaLease(scope: String, path: String, expected: String?, operation: String = "openMedia") throws -> MediaLease {
        if let record = try managedShare(scope) {
            return try share.lease(record, path: path, expected: expected, operation: operation)
        }
        lock.lock()
        defer { lock.unlock() }
        guard let selection = try currentSelection(), selection.id == scope else { throw tidyinGaveUp(FolderError.requiresAccess) }
        let root = selection.root
        guard !selection.securityScoped || root.startAccessingSecurityScopedResource() else {
            releaseSession()
            throw FolderError.requiresAccess
        }
        do {
            let address = try RelativeFileAddress(path)
            guard case .present(let fingerprint) = ExclusiveMove.observe(root: root, address: address),
                  expected == nil || expected == fingerprint else { throw tidyinGaveUp(FolderError.invalidChild) }
            let url = address.url(in: root)
            let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
            guard info.isRegularFile == true, info.isSymbolicLink == false else { throw tidyinGaveUp(FolderError.invalidChild) }
            return MediaLease(url: url, root: root, scoped: selection.securityScoped)
        } catch {
            if selection.securityScoped { root.stopAccessingSecurityScopedResource() }
            throw error
        }
    }
}
