import Darwin
import FileProvider
import Foundation

enum ScriptDiagnosticReason: String {
    case permission, notFound, network, timeout, cancelled, capacity, conflict, invalid, database, unsupported, unknown
}

struct ScriptDiagnosticContext {
    let reason: ScriptDiagnosticReason
    let source: String?
    let line: Int?

    init?(reason: String, source: String?, line: Int?) {
        guard let reason = ScriptDiagnosticReason(rawValue: reason) else { return nil }
        self.reason = reason
        if let source, source.range(of: #"^(src|app)/[A-Za-z_][A-Za-z0-9_-]{0,39}$"#, options: .regularExpression) != nil,
           let line, (1...9_999_999).contains(line) {
            self.source = source
            self.line = line
        } else {
            self.source = nil
            self.line = nil
        }
    }
}

// Never persist an arbitrary NSError domain. Providers can embed private
// identifiers in domains as well as in error messages and userInfo.
enum DiagnosticDomain: String, Hashable {
    case cocoa, posix, url, osStatus, mach, fileProvider, other

    static func classify(_ domain: String) -> DiagnosticDomain {
        switch domain {
        case NSCocoaErrorDomain: return .cocoa
        case NSPOSIXErrorDomain: return .posix
        case NSURLErrorDomain: return .url
        case NSOSStatusErrorDomain: return .osStatus
        case NSMachErrorDomain: return .mach
        case NSFileProviderErrorDomain: return .fileProvider
        default: return .other
        }
    }

    var foundationName: String? {
        switch self {
        case .cocoa: return NSCocoaErrorDomain
        case .posix: return NSPOSIXErrorDomain
        case .url: return NSURLErrorDomain
        case .osStatus: return NSOSStatusErrorDomain
        case .mach: return NSMachErrorDomain
        case .fileProvider: return NSFileProviderErrorDomain
        case .other: return nil
        }
    }
}

// Reconstruct the system description from the classified domain and code.
// Never copy userInfo, provider-supplied text, URLs or paths into diagnostics.
struct DiagnosticDetails {
    let message: String?
    let reason: String?

    // Only emit fixed, non-identifying phrases from provider text. Unknown
    // descriptions fall back to the system's description without userInfo.
    private static func safePhrase(_ text: String?) -> String? {
        guard let text else { return nil }
        let phrases = [
            "Permission denied", "Operation not permitted", "No such file or directory",
            "Invalid argument", "File exists", "Input/output error",
            "The network connection was lost", "The Internet connection appears to be offline"
        ]
        return phrases.first { text.range(of: $0, options: .caseInsensitive) != nil }
    }

    init(domain: DiagnosticDomain, error: NSError) {
        guard let name = domain.foundationName else {
            message = nil
            reason = nil
            return
        }
        let safeError = NSError(domain: name, code: error.code, userInfo: nil)
        message = Self.safePhrase(error.localizedDescription) ?? safeError.localizedDescription
        reason = Self.safePhrase(error.localizedFailureReason) ?? safeError.localizedFailureReason
    }
}

struct DiagnosticFailure: Error {
    let stage: String
    let cause: Error
}

func diagnosticStep<T>(_ stage: String, _ action: () throws -> T) throws -> T {
    do { return try action() }
    catch let failure as DiagnosticFailure { throw failure }
    catch { throw DiagnosticFailure(stage: stage, cause: error) }
}

func diagnosticSummary(_ error: Error) -> String {
    let failure = error as? DiagnosticFailure
    let native = (failure?.cause ?? error) as NSError
    let domain = DiagnosticDomain.classify(native.domain)
    return "stage=\(failure?.stage ?? "unknown") domain=\(domain.rawValue) code=\(native.code)"
}

/// Something was refused without an error to report. The stage says which check refused it.
func tidyinRefusal(_ operation: String, _ stage: String) {
    NSLog("[tidyin-diag] operation=%@ stage=%@ type=refused", operation, stage)
    DiagnosticStore.shared.append(operation, stage, "refused", nil)
}

/// Records which check gave up, with the system's error number when a call failed,
/// and hands back what the caller was already going to return or throw.
func tidyinFailed<T>(_ operation: String, _ stage: String, _ value: T, code: Int32 = 0) -> T {
    tidyinRefusal(operation, stage)
    if code != 0 { tidyinDiagnostic(operation, stage, POSIXError(POSIXErrorCode(rawValue: code) ?? .EIO)) }
    return value
}

/// Records the file and line that gave up, and hands the answer back unchanged.
/// Only source positions are written, never a value from the failing call.
func tidyinGaveUp<T>(_ value: T, file: String = #fileID, line: Int = #line) -> T {
    let name = String(file.split(separator: "/").last?.dropLast(6) ?? "unknown").filter { $0.isLetter || $0.isNumber }
    tidyinRefusal(String(name.prefix(40)), "line\(line)")
    return value
}

func tidyinDiagnostic(_ operation: String, _ stage: String, _ error: Error) {
    let failure = error as? DiagnosticFailure
    let resolvedStage = failure?.stage ?? stage
    var pending: [(NSError, Int)] = [((failure?.cause ?? error) as NSError, 0)]
    var seen = Set<ObjectIdentifier>()
    while !pending.isEmpty && seen.count < 16 {
        let (native, depth) = pending.removeFirst()
        guard seen.insert(ObjectIdentifier(native)).inserted else { continue }
        let domain = DiagnosticDomain.classify(native.domain)
        let category = depth == 0 ? "native" : "underlying"
        let details = DiagnosticDetails(domain: domain, error: native)
        NSLog("[tidyin-diag] operation=%@ stage=%@ type=%@ domain=%@ code=%ld depth=%ld",
              operation, resolvedStage, category, domain.rawValue, native.code, depth)
        DiagnosticStore.shared.append(operation, resolvedStage, category, native.code,
                                     domain: domain, details: details, depth: depth)
        guard depth < 6 else { continue }
        if let underlying = native.userInfo[NSUnderlyingErrorKey] as? NSError {
            pending.append((underlying, depth + 1))
        }
        if let underlying = native.userInfo[NSMultipleUnderlyingErrorsKey] as? [NSError] {
            pending.append(contentsOf: underlying.prefix(16).map { ($0, depth + 1) })
        }
    }
}

func tidyinCleanup(_ operation: String, _ stage: String, _ cleanup: () throws -> Void) {
    do { try cleanup() }
    catch { tidyinDiagnostic(operation, stage, error) }
}

// Optional reads may legitimately miss (for example a thumbnail cache entry).
// Other failures still need a diagnostic even when the caller can continue.
func diagnosticOptional<T>(_ operation: String, _ stage: String, ignoreMissing: Bool = false,
                           _ action: () throws -> T) -> T? {
    do { return try action() }
    catch {
        let native = ((error as? DiagnosticFailure)?.cause ?? error) as NSError
        let missing = (native.domain == NSPOSIXErrorDomain && native.code == Int(ENOENT))
            || (native.domain == NSCocoaErrorDomain && [CocoaError.Code.fileNoSuchFile.rawValue,
                                                         CocoaError.Code.fileReadNoSuchFile.rawValue].contains(native.code))
        if !ignoreMissing || !missing { tidyinDiagnostic(operation, stage, error) }
        return nil
    }
}

// Keep provider errors and archive failures distinct while retaining the original
// diagnostic before converting them into a safe response for the interface.
func tidyinFailure(_ operation: String, _ stage: String, _ error: Error) -> [String: Any] {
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
