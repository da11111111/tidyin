import Foundation

// One instance per picker request. Only closed classifications and numbers
// cross the bridge. No file names, volume labels, or provider text.
final class RootSelectionTrace {
    private struct NameSnapshot {
        let url: URL
        let component: String
        let localized: String?
    }
    private var previousName: NameSnapshot?
    let operation: String
    var attempt = 1
    private(set) var rows = [[String: Any]]()

    init(_ operation: String, includeEnvironment: Bool = true) {
        self.operation = operation
        guard includeEnvironment else { return }
        if let id = Bundle.main.infoDictionary?["TidyinBuildID"] as? String, let run = UInt64(id) {
            record("build", value: "run\(run)")
        }
        let os = ProcessInfo.processInfo.operatingSystemVersion
        let build = (Bundle.main.infoDictionary?["CFBundleVersion"] as? String).flatMap(Int.init) ?? 0
        record("environment", value: "smb2Ios\(os.majorVersion)v\(os.minorVersion)v\(os.patchVersion)b\(build)")
    }

    // Report only fixed classifications and depths, never URL or name text.
    func inspectTarget(root: URL, target: URL) {
        let rootParts = root.pathComponents
        let targetParts = target.pathComponents
        let underRoot = root.scheme == target.scheme && root.host == target.host
            && targetParts.count >= rootParts.count
            && zip(rootParts, targetParts).allSatisfy { pair in pair.0.utf8.elementsEqual(pair.1.utf8) }
        record("isTargetUnderRoot", measurement: .flag(.isTargetUnderRoot, underRoot))
        record("rootDepth", measurement: .depth(.rootDepth, rootParts.count))
        record("targetDepth", measurement: .depth(.targetDepth, targetParts.count))
        let hasNonASCII = targetParts.contains { $0.utf8.contains(where: { $0 > 127 }) }
        record("hasNonASCII", measurement: .flag(.hasNonASCII, hasNonASCII))
    }

    struct ChildFailureCounts {
        struct Key: Hashable {
            let stage: String
            let domain: DiagnosticDomain
            let code: Int
            let nonASCII: Bool
            let dotPrefixed: Bool
            let knownSystemName: Bool
        }
        struct Group {
            var count: Int
            let error: Error
        }
        var nonASCII = 0
        var total = 0
        var dotPrefixed = 0
        var knownSystemName = 0
        var groups: [Key: Group] = [:]
        var overflow = 0

        mutating func add(_ url: URL, stage: String, error: Error) {
            total += 1
            let name = url.lastPathComponent
            let known = [".ds_store", "__macosx", "desktop.ini", "thumbs.db", "system volume information", "$recycle.bin"]
            let nonASCII = name.utf8.contains(where: { $0 > 127 })
            let dotPrefixed = name.hasPrefix(".")
            let knownSystemName = known.contains(name.lowercased())
            if nonASCII { self.nonASCII += 1 }
            if dotPrefixed { self.dotPrefixed += 1 }
            if knownSystemName { self.knownSystemName += 1 }
            let native = ((error as? DiagnosticFailure)?.cause ?? error) as NSError
            let key = Key(stage: stage, domain: .classify(native.domain), code: native.code,
                          nonASCII: nonASCII, dotPrefixed: dotPrefixed, knownSystemName: knownSystemName)
            if var group = groups[key] {
                group.count += 1
                groups[key] = group
            } else if groups.count < 16 {
                groups[key] = Group(count: 1, error: error)
            } else {
                overflow += 1
            }
        }
    }

    func recordChildFailures(_ counts: ChildFailureCounts, total: Int, label: String = "childAttributeFailures") {
        record(label, value: "count\(total)")
        guard total > 0 else { return }
        record("isNonASCII", value: "count\(counts.nonASCII)")
        record("isDotPrefixed", value: "count\(counts.dotPrefixed)")
        record("isKnownSystemName", value: "count\(counts.knownSystemName)")
        for (key, group) in counts.groups {
            let flags = (key.nonASCII ? "nonASCII" : "ascii")
                + (key.dotPrefixed ? "Dot" : "Plain") + (key.knownSystemName ? "Known" : "Other")
            record(key.stage, value: flags + "Count\(group.count)", error: group.error)
        }
        if counts.overflow > 0 { record("childFailureOverflow", value: "count\(counts.overflow)") }
    }

    func recordBoundaryRejections(_ counts: ChildBoundaryRejections) {
        guard counts.total > 0 else { return }
        record("childBoundaryDepth", value: "count\(counts.depth)")
        record("childBoundaryParent", value: "count\(counts.parent)")
        record("childBoundaryDepthAndParent", value: "count\(counts.depthAndParent)")
    }

    func record(_ stage: String, value: String? = nil, started: TimeInterval? = nil, error: Error? = nil,
                measurement: DiagnosticMeasurement? = nil) {
        let elapsed = started.map { Int((ProcessInfo.processInfo.systemUptime - $0) * 1000) } ?? 0
        var row: [String: Any] = ["stage": stage, "attempt": attempt, "ok": error == nil, "elapsedMs": elapsed]
        var domain: DiagnosticDomain?
        var code: Int?
        if let value { row["value"] = value }
        measurement?.apply(to: &row)
        if let error {
            let native = ((error as? DiagnosticFailure)?.cause ?? error) as NSError
            domain = DiagnosticDomain.classify(native.domain)
            code = native.code
            row["domain"] = domain?.rawValue
            row["code"] = native.code
            tidyinDiagnostic(operation, stage, error)
        }
        rows.append(row)
        DiagnosticStore.shared.append(operation, stage, error == nil ? "success" : "failure", code,
                                      domain: domain, attempt: attempt, elapsedMs: elapsed, value: value,
                                      measurement: measurement)
    }

    func measure<T>(_ stage: String, _ action: () throws -> T) throws -> T {
        let start = ProcessInfo.processInfo.systemUptime
        do {
            let result = try action()
            record(stage, started: start)
            return result
        } catch {
            record(stage, started: start, error: error)
            if error is DiagnosticFailure { throw error }
            throw DiagnosticFailure(stage: stage, cause: error)
        }
    }

    // Compare actual representations in memory. Only relationships leave the app.
    func inspectName(_ url: URL, stage: String) {
        let localized: String?
        do {
            localized = try url.resourceValues(forKeys: [.localizedNameKey]).localizedName
            record(stage + "NameRead", value: localized == nil ? "nil" : "available")
        } catch {
            localized = nil
            record(stage + "NameRead", error: error)
        }
        let component = url.lastPathComponent
        let current = NameSnapshot(url: url, component: component, localized: localized)
        func comparison(_ a: String?, _ b: String?) -> String {
            guard let a, let b else { return "unavailable" }
            if a.utf8.elementsEqual(b.utf8) { return "same" }
            if a.precomposedStringWithCanonicalMapping.utf8.elementsEqual(b.precomposedStringWithCanonicalMapping.utf8) {
                return "nfcEquivalent"
            }
            return "changed"
        }
        func compareURL(_ a: URL, _ b: URL) -> String {
            if a.absoluteString.utf8.elementsEqual(b.absoluteString.utf8) { return "same" }
            guard a.scheme == b.scheme, a.host == b.host, a.port == b.port else { return "changed" }
            return a == b ? "equivalentURL" : "changed"
        }
        record(stage + "URL", value: previousName.map { compareURL($0.url, current.url) } ?? "initial")
        record(stage + "Component", value: previousName.map { comparison($0.component, component) } ?? "initial")
        record(stage + "Localized", value: localized == nil ? "unavailable" :
            (previousName.map { comparison($0.localized, localized) } ?? "initial"))
        let relation: String
        if let localized, !localized.isEmpty {
            if component.utf8.elementsEqual(localized.utf8) { relation = "equal" }
            else if component.utf8.count > localized.utf8.count &&
                    component.utf8.suffix(localized.utf8.count).elementsEqual(localized.utf8) {
                relation = "componentPrefixed"
            } else {
                let normalizedComponent = component.precomposedStringWithCanonicalMapping
                let normalizedName = localized.precomposedStringWithCanonicalMapping
                if normalizedComponent.utf8.elementsEqual(normalizedName.utf8) { relation = "nfcEqual" }
                else if normalizedComponent.utf8.count > normalizedName.utf8.count &&
                            normalizedComponent.utf8.suffix(normalizedName.utf8.count).elementsEqual(normalizedName.utf8) {
                    relation = "componentPrefixedNFC"
                } else { relation = "different" }
            }
        } else { relation = "unavailable" }
        record(stage + "NameRelation", value: relation)
        previousName = current
    }

    // The selected directory must be identifiable before reading its children.
    func targetAttributes(_ url: URL, requireNonSymlink: Bool = false) throws {
        try measure("targetAttributes") {
            var keys: Set<URLResourceKey> = [.isDirectoryKey]
            if requireNonSymlink { keys.insert(.isSymbolicLinkKey) }
            let values = try url.resourceValues(forKeys: keys)
            record("directory", value: flag(values.isDirectory))
            guard values.isDirectory == true else { throw FolderError.invalidChild }
            if requireNonSymlink && values.isSymbolicLink != false { throw FolderError.invalidChild }
        }
    }

    // Selection probes remain independent of listing and bookmark creation.
    func attributes(_ url: URL) {
        observe("reachability") {
            self.record("exists", value: try url.checkResourceIsReachable() ? "yes" : "no")
        }
        observe("targetAttributes") {
            let values = try url.resourceValues(forKeys: [.isDirectoryKey, .isReadableKey])
            self.record("directory", value: self.flag(values.isDirectory))
            self.record("readable", value: self.flag(values.isReadable))
        }
        observe("volume") {
            guard #available(iOS 16.4, *) else {
                self.record("volumeKind", value: "unknown")
                return
            }
            do {
                let type = try url.resourceValues(forKeys: [.volumeTypeNameKey]).volumeTypeName?.lowercased()
                let known = ["smbfs", "apfs", "nfs", "exfat", "msdos"]
                self.record("volumeKind", value: type.map { known.contains($0) ? $0 : "other" } ?? "unknown")
            } catch {
                self.record("volumeKind", value: "unknown")
                throw error
            }
        }
    }

    // Call only within a file-coordination accessor. An enumerator can report
    // an error after returning some items, so partial results are discarded.
    static func children(at url: URL, keys: [URLResourceKey]?, trace: RootSelectionTrace? = nil) throws -> [URL] {
        func measured<T>(_ stage: String, _ action: () throws -> T) throws -> T {
            if let trace { return try trace.measure(stage, action) }
            do { return try action() }
            catch { throw DiagnosticFailure(stage: stage, cause: error) }
        }
        do {
            return try measured("enumerator") {
                var failure: Error?
                guard let enumerator = FileManager.default.enumerator(
                    at: url, includingPropertiesForKeys: keys,
                    options: [.skipsHiddenFiles, .skipsSubdirectoryDescendants],
                    errorHandler: { _, error in failure = error; return false }
                ) else { throw FolderError.unavailable }
                var children = [URL]()
                for case let child as URL in enumerator { children.append(child) }
                if let failure { throw failure }
                return children
            }
        } catch {
            if trace == nil { tidyinDiagnostic("readDirectory", "enumerator", error) }
            return try measured("contents") {
                try FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: keys,
                                                            options: [.skipsHiddenFiles])
            }
        }
    }

    private func flag(_ flag: Bool?) -> String {
        guard let flag else { return "unknown" }
        return flag ? "yes" : "no"
    }

    private func observe(_ stage: String, _ action: () throws -> Void) {
        let start = ProcessInfo.processInfo.systemUptime
        do {
            try action()
            record(stage, started: start)
        } catch {
            record(stage, started: start, error: error)
        }
    }

    func list(_ url: URL, stage: String) throws {
        try measure(stage) {
            var coordinationError: NSError?
            var result: Result<Void, Error>?
            NSFileCoordinator().coordinate(readingItemAt: url, options: .withoutChanges, error: &coordinationError) { directory in
                self.record(stage + "URL", value: directory == url ? "same" : "changed")
                self.inspectName(directory, stage: stage == "directList" ? "coordinated" : "verifiedCoordinated")
                result = Result {
                    _ = try Self.children(at: directory, keys: nil, trace: self)
                }
            }
            if let coordinationError { throw DiagnosticFailure(stage: stage + "Coordinate", cause: coordinationError) }
            guard let result else { throw FolderError.unavailable }
            try result.get()
        }
    }

    // Verify that a directory can be enumerated without materializing its
    // entire contents. The error handler also distinguishes an empty folder.
    func probeList(_ url: URL, stage: String) throws {
        try measure(stage) {
            var coordinationError: NSError?
            var result: Result<Void, Error>?
            NSFileCoordinator().coordinate(readingItemAt: url, options: .withoutChanges, error: &coordinationError) { directory in
                self.inspectName(directory, stage: stage == "directList" ? "coordinated" : "verifiedCoordinated")
                var enumerationError: Error?
                let enumerator = FileManager.default.enumerator(at: directory, includingPropertiesForKeys: nil,
                    options: [.skipsHiddenFiles, .skipsSubdirectoryDescendants]) { _, error in
                    enumerationError = error
                    return false
                }
                if let enumerator {
                    _ = enumerator.nextObject()
                    if let enumerationError { result = .failure(enumerationError) }
                    else { result = .success(()) }
                } else { result = .failure(FolderError.unavailable) }
            }
            if let coordinationError { throw DiagnosticFailure(stage: stage + "Coordinate", cause: coordinationError) }
            guard let result else { throw FolderError.unavailable }
            try result.get()
        }
    }

    func verify(_ bookmark: Data) throws {
        let root = try measure("verifyResolve") {
            var stale = false
            let resolved = try URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &stale)
            guard !stale else { throw FolderError.requiresAccess }
            return resolved
        }
        try measure("verifyAccess") {
            guard root.startAccessingSecurityScopedResource() else { throw FolderError.requiresAccess }
        }
        defer {
            root.stopAccessingSecurityScopedResource()
            record("verifyRelease")
        }
        inspectName(root, stage: "restored")
        try probeList(root, stage: "verifyList")
    }
}
