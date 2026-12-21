import Foundation

@main
struct ChildBoundaryTests {
    static func main() {
        let directory = ["/", "root", "folder"]
        precondition(ChildBoundaryAssessment.assess(directory: directory, child: directory + ["item"]) == .valid)
        precondition(ChildBoundaryAssessment.assess(directory: directory, child: directory) == .depth)
        precondition(ChildBoundaryAssessment.assess(directory: directory, child: directory + ["nested", "item"]) == .depth)
        precondition(ChildBoundaryAssessment.assess(directory: directory, child: ["/", "root", "other", "item"]) == .parent)
        precondition(ChildBoundaryAssessment.assess(directory: directory, child: ["/", "outside"]) == .depthAndParent)

        var counts = ChildBoundaryRejections()
        let results: [ChildBoundaryAssessment] = [.valid, .depth, .depth, .parent, .depthAndParent]
        for result in results { counts.record(result) }
        precondition(counts.total == 4 && counts.depth == 2 && counts.parent == 1 && counts.depthAndParent == 1)

        precondition(ChildListingDisposition.assess(validCount: 2, failureCount: 1) == .partial)
        precondition(ChildListingDisposition.assess(validCount: 0, failureCount: 1) == .failed)
        precondition(ChildListingDisposition.assess(validCount: 0, failureCount: 0) == .complete)
        // Links are ignored, so a links-only enumeration also has zero valid and zero failed children.
        precondition(ChildListingDisposition.assess(validCount: 0, failureCount: 0) == .complete)
        precondition(ChildListingDisposition.assess(validCount: 1, failureCount: 0) == .complete)
    }
}
