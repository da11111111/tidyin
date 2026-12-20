import Foundation
import Darwin

// One instance per picker request. Only closed classifications and numbers
// cross the bridge. No file names, volume labels, or provider text.
final class RootSelectionTrace {
    let operation: String
    var attempt = 1
    private(set) var rows = [[String: Any]]()

    init(_ operation: String) {
        self.operation = operation
        if let id = Bundle.main.infoDictionary?["TidyinBuildID"] as? String, let run = UInt64(id) {
            record("build", value: "run\(run)")
        }
        let os = ProcessInfo.processInfo.operatingSystemVersion
        let build = (Bundle.main.infoDictionary?["CFBundleVersion"] as? String).flatMap(Int.init) ?? 0
        record("environment", value: "smb2Ios\(os.majorVersion)v\(os.minorVersion)v\(os.patchVersion)b\(build)")
    }

    func record(_ stage: String, value: String? = nil, started: TimeInterval? = nil, error: Error? = nil) {
        let elapsed = started.map { Int((ProcessInfo.processInfo.systemUptime - $0) * 1000) } ?? 0
        var row: [String: Any] = ["stage": stage, "attempt": attempt, "ok": error == nil, "elapsedMs": elapsed]
        if let value { row["value"] = value }
        if let error {
            let native = ((error as? DiagnosticFailure)?.cause ?? error) as NSError
            row["domain"] = DiagnosticDomain.classify(native.domain).rawValue
            row["code"] = native.code
            tidyinDiagnostic(operation, stage, error)
        }
        rows.append(row)
        DiagnosticStore.shared.append(operation, stage, error == nil ? "success" : "failure", nil,
                                      attempt: attempt, elapsedMs: elapsed, value: value)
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

    // The diagnostic is optional. A provider may support enumeration without stat.
    func attributes(_ url: URL) {
        observe("reachability") {
            self.record("exists", value: try url.checkResourceIsReachable() ? "yes" : "no")
        }
        observe("attributes") {
            let values = try url.resourceValues(forKeys: [.isDirectoryKey, .isReadableKey])
            self.record("directory", value: self.flag(values.isDirectory))
            self.record("readable", value: self.flag(values.isReadable))
        }
        observe("volume") {
            let fd = open(url.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
            guard fd >= 0 else { throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
            defer { close(fd) }
            var info = statfs()
            guard fstatfs(fd, &info) == 0 else { throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
            let type = withUnsafeBytes(of: &info.f_fstypename) {
                String(decoding: $0.prefix(while: { $0 != 0 }), as: UTF8.self).lowercased()
            }
            self.record("volumeKind", value: ["smbfs", "apfs", "nfs", "exfat", "msdos"].contains(type) ? type : "other")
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
                result = Result {
                    _ = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
                }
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
        try list(root, stage: "verifyList")
    }
}
