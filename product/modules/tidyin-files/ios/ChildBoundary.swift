import Foundation

// Compare the resolved path components. Only a direct child is accepted.
enum ChildBoundaryAssessment: Equatable {
    case valid, depth, parent, depthAndParent

    static func assess(directory: [String], child: [String]) -> Self {
        let depthMatches = child.count == directory.count + 1
        let parentMatches = child.starts(with: directory)
        switch (depthMatches, parentMatches) {
        case (true, true): return .valid
        case (false, true): return .depth
        case (true, false): return .parent
        case (false, false): return .depthAndParent
        }
    }
}

// Keep only counts. No URL or child name is retained for boundary diagnostics.
struct ChildBoundaryRejections {
    private(set) var depth = 0
    private(set) var parent = 0
    private(set) var depthAndParent = 0

    mutating func record(_ assessment: ChildBoundaryAssessment) {
        switch assessment {
        case .valid: break
        case .depth: depth += 1
        case .parent: parent += 1
        case .depthAndParent: depthAndParent += 1
        }
    }

    var total: Int { depth + parent + depthAndParent }
}

enum ChildListingDisposition: Equatable {
    case complete, partial, failed

    static func assess(validCount: Int, failureCount: Int) -> Self {
        guard failureCount > 0 else { return .complete }
        return validCount > 0 ? .partial : .failed
    }
}
