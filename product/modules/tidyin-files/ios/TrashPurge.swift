import Darwin
import Foundation

enum TrashPurge {
    enum Failure: Error { case unknownContents, removedPartially }
    enum Outcome: String { case removed, unchanged, pending }

    static func continuousClockMs() -> Double? {
        var timebase = mach_timebase_info_data_t()
        let result = mach_timebase_info(&timebase)
        guard result == KERN_SUCCESS, timebase.denom != 0 else {
            NSLog("[tidyin-diag] operation=trashClock stage=timebase type=mach code=%d", result)
            return nil
        }
        return Double(mach_continuous_time()) * Double(timebase.numer) / Double(timebase.denom) / 1_000_000
    }

    static func matches(root: URL, address: RelativeFileAddress, ownedIdentity: String,
                        manifest: [String: String]) throws -> Bool {
        guard let container = ownedContainer(root: root, address: address, ownedIdentity: ownedIdentity, manifest: manifest) else {
            return false
        }
        let checked = try inspect(root: root, address: address, manifest: manifest)
        guard case .present(let found) = ExclusiveMove.observe(root: root, address: container),
              ExclusiveMove.sameEntry(found, ownedIdentity) else {
            return tidyinFailed("purgeTrash", "containerChanged", false)
        }
        return checked.count == manifest.count
    }

    static func remove(root: URL, address: RelativeFileAddress, ownedIdentity: String,
                       manifest: [String: String]) throws -> Outcome {
        guard let owner = ownedContainer(root: root, address: address, ownedIdentity: ownedIdentity, manifest: manifest) else {
            return .unchanged
        }
        let target = address.url(in: root)
        var error: NSError?
        var result: Result<Bool, Error>?
        NSFileCoordinator().coordinate(writingItemAt: target, options: .forDeleting, error: &error) { coordinated in
            result = Result {
                guard coordinated.standardizedFileURL == target.standardizedFileURL,
                      case .present(let current) = ExclusiveMove.observe(root: root, address: owner),
                      ExclusiveMove.sameEntry(current, ownedIdentity) else { return tidyinFailed("purgeTrash", "notOwned", false) }
                return try removeKnownEntries(root: root, container: owner.name, address: address, manifest: manifest)
            }
        }
        if let error { tidyinDiagnostic("purgeTrash", "coordinate", error) }
        guard let result else { return tidyinGaveUp(error == nil ? .unchanged : .pending) }
        do {
            if try result.get() { return .removed }
            return error == nil ? .unchanged : .pending
        } catch Failure.removedPartially {
            tidyinDiagnostic("purgeTrash", "removedPartially", Failure.removedPartially)
            return .pending
        } catch {
            tidyinDiagnostic("purgeTrash", "remove", error)
            return .unchanged
        }
    }

    private static func ownedContainer(root: URL, address: RelativeFileAddress, ownedIdentity: String,
                                       manifest: [String: String]) -> RelativeFileAddress? {
        guard address.segments.count == 2, let container = address.segments.first,
              container.range(of: "^\\.tidyin-(app)?trash-[a-f0-9]{32}$", options: .regularExpression) != nil,
              let owner = try? RelativeFileAddress(container),
              case .present(let found) = ExclusiveMove.observe(root: root, address: owner),
              ExclusiveMove.sameEntry(found, ownedIdentity), ownedIdentity.hasPrefix("folder:"),
              manifest[address.name] != nil,
              manifest.keys.allSatisfy({ $0 == address.name || $0.hasPrefix(address.name + "/") }) else {
            return tidyinFailed("purgeTrash", "notOwnedContainer", nil)
        }
        return owner
    }

    private static func inspect(root: URL, address: RelativeFileAddress,
                                manifest: [String: String]) throws -> [(RelativeFileAddress, String)] {
        var queue = [address]
        var checked: [(RelativeFileAddress, String)] = []
        while let current = queue.popLast() {
            let key = current.segments.dropFirst().joined(separator: "/")
            guard let expected = manifest[key] else { throw tidyinFailed("purgeTrash", "notInManifest", Failure.unknownContents) }
            switch ExclusiveMove.observe(root: root, address: current) {
            case .absent:
                continue
            case .present(let identity) where ExclusiveMove.sameEntry(identity, expected):
                checked.append((current, expected))
                if expected.hasPrefix("folder:") {
                    let children = try FileManager.default.contentsOfDirectory(atPath: current.url(in: root).path)
                    for child in children {
                        queue.append(try RelativeFileAddress((current.segments + [child]).joined(separator: "/")))
                    }
                }
            default:
                throw tidyinFailed("purgeTrash", "entryChanged", Failure.unknownContents)
            }
        }
        return checked
    }

    private static func removeKnownEntries(root: URL, container: String, address: RelativeFileAddress,
                                           manifest: [String: String]) throws -> Bool {
        let checked = try inspect(root: root, address: address, manifest: manifest)
        var removed = false
        do {
            for (entry, expected) in checked.reversed() {
                guard entry.segments.first == container else { throw tidyinGaveUp(Failure.unknownContents) }
                let parent = try entry.openParent(in: root)
                defer { close(parent) }
                guard ExclusiveMove.sameEntry(ExclusiveMove.indexIdentity(directory: parent, name: entry.name), expected) else {
                    throw tidyinGaveUp(Failure.unknownContents)
                }
                let flags = expected.hasPrefix("folder:") ? AT_REMOVEDIR : 0
                guard unlinkat(parent, entry.name, flags) == 0 else { throw tidyinGaveUp(fileSystemError()) }
                removed = true
            }
        } catch {
            tidyinDiagnostic("purgeTrash", "removeEntries", error)
            if removed { throw Failure.removedPartially }
            throw error
        }
        if case .absent = ExclusiveMove.observe(root: root, address: address) { return true }
        return false
    }
}
