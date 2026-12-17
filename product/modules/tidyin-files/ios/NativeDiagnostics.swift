import Darwin
import Foundation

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
