import Darwin
import Foundation
import ZIPFoundation

enum ZipCreation {
    struct Input {
        let source: RelativeFileAddress
        let fingerprint: String
        let prefix: String
    }

    enum Failure: Error { case inputChanged, unsupportedItem, destinationExists, insufficientCapacity, verification }

    /// The destination is a new archive inside the operation's private staging folder.
    /// The caller owns cleanup and publishes the verified result exclusively.
    static func write(root: URL, inputs: [Input], stagedArchive: URL, checkCancellation: () throws -> Void,
                      progress: (UInt64, UInt64) -> Void) throws {
        guard !inputs.isEmpty else { throw tidyinGaveUp(Failure.unsupportedItem) }
        let plan = try scan(root: root, inputs: inputs, checkCancellation: checkCancellation)
        let bytes = try plan.reduce(UInt64(0)) { total, entry in
            let (next, overflow) = total.addingReportingOverflow(entry.size)
            guard !overflow else { throw tidyinGaveUp(Failure.insufficientCapacity) }
            return next
        }
        let directory = stagedArchive.deletingLastPathComponent()
        if let free = diagnosticOptional("zipCreate", "capacity", {
            try directory.resourceValues(forKeys: [.volumeAvailableCapacityKey])
        })?.volumeAvailableCapacity,
           free >= 0, UInt64(free) < bytes { throw Failure.insufficientCapacity }
        guard !FileManager.default.fileExists(atPath: stagedArchive.path) else { throw tidyinGaveUp(Failure.destinationExists) }
        var processed: UInt64 = 0
        try create(plan, root: root, zip: stagedArchive, checkCancellation: checkCancellation) { chunk in
            processed += chunk
            progress(processed, bytes)
        }
        try checkCancellation()
        let readback = try Archive(url: stagedArchive, accessMode: .read)
        var checked = 0
        for entry in readback {
            try checkCancellation()
            guard checked < plan.count else { throw tidyinGaveUp(Failure.verification) }
            let expected = plan[checked]
            guard entry.path == expected.name, entry.uncompressedSize == expected.size,
                  entry.type == (expected.directory ? .directory : .file) else { throw tidyinGaveUp(Failure.verification) }
            let crc = try readback.extract(entry, bufferSize: 1024 * 1024) { _ in try checkCancellation() }
            guard crc == entry.checksum else { throw tidyinGaveUp(Failure.verification) }
            checked += 1
        }
        guard checked == plan.count else { throw tidyinGaveUp(Failure.verification) }
    }

    private struct EntryPlan {
        let source: RelativeFileAddress
        let name: String
        let fingerprint: String
        let directory: Bool
        let size: UInt64
    }

    private static func scan(root: URL, inputs: [Input], checkCancellation: () throws -> Void) throws -> [EntryPlan] {
        var stack = Array(inputs.reversed())
        var plan: [EntryPlan] = []
        var names = Set<String>()
        while let input = stack.popLast() {
            try checkCancellation()
            let parent = try input.source.openParent(in: root)
            let entry: EntryPlan
            do {
                defer { close(parent) }
                var info = stat()
                guard ExclusiveMove.indexIdentity(directory: parent, name: input.source.name) == input.fingerprint,
                      fstatat(parent, input.source.name, &info, AT_SYMLINK_NOFOLLOW) == 0,
                      info.st_size >= 0 else { throw tidyinGaveUp(Failure.inputChanged) }
                let kind = Int32(info.st_mode) & Int32(S_IFMT)
                guard kind == Int32(S_IFDIR) || kind == Int32(S_IFREG) else { throw tidyinGaveUp(Failure.unsupportedItem) }
                let directory = kind == Int32(S_IFDIR)
                entry = EntryPlan(source: input.source, name: directory ? input.prefix + "/" : input.prefix,
                                  fingerprint: input.fingerprint, directory: directory,
                                  size: directory ? 0 : UInt64(info.st_size))
            }
            if !input.prefix.isEmpty {
                try ArchiveOutput.validate(entry.name, directory: entry.directory)
                guard names.insert(input.prefix.precomposedStringWithCanonicalMapping.lowercased()).inserted else {
                    throw tidyinGaveUp(Failure.unsupportedItem)
                }
                plan.append(entry)
            } else if !entry.directory {
                throw Failure.unsupportedItem
            }
            if entry.directory {
                let url = entry.source.url(in: root)
                let children = try FileManager.default.contentsOfDirectory(atPath: url.path).sorted()
                for name in children.reversed() {
                    let address = try RelativeFileAddress((entry.source.segments + [name]).joined(separator: "/"))
                    guard case .present(let identity?) = ExclusiveMove.observe(root: root, address: address) else {
                        throw tidyinGaveUp(Failure.unsupportedItem)
                    }
                    let prefix = input.prefix.isEmpty ? name : input.prefix + "/" + name
                    stack.append(Input(source: address, fingerprint: identity, prefix: prefix))
                }
            }
        }
        return plan
    }

    private static func create(_ plan: [EntryPlan], root: URL, zip: URL, checkCancellation: () throws -> Void,
                               progress: (UInt64) -> Void) throws {
        let archive = try Archive(url: zip, accessMode: .create)
        for entry in plan {
            try checkCancellation()
            if entry.directory {
                try archive.addEntry(with: entry.name, type: .directory, uncompressedSize: Int64(0)) { _, _ in Data() }
                continue
            }
            let parent = try entry.source.openParent(in: root)
            defer { close(parent) }
            let fd = openat(parent, entry.source.name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
            guard fd >= 0 else { throw tidyinGaveUp(Failure.inputChanged) }
            let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            defer { tidyinCleanup("zipCreate", "closeInput") { try file.close() } }
            var info = stat()
            guard fstat(fd, &info) == 0, Int32(info.st_mode) & Int32(S_IFMT) == Int32(S_IFREG),
                  info.st_size >= 0, UInt64(info.st_size) == entry.size,
                  ExclusiveMove.indexIdentity(directory: parent, name: entry.source.name) == entry.fingerprint else {
                throw tidyinGaveUp(Failure.inputChanged)
            }
            try archive.addEntry(with: entry.name, type: .file, uncompressedSize: Int64(entry.size),
                                 compressionMethod: .deflate, bufferSize: 1024 * 1024) { position, size in
                try checkCancellation()
                try file.seek(toOffset: UInt64(position))
                let data = try file.read(upToCount: size) ?? Data()
                guard data.count == size else { throw tidyinGaveUp(Failure.inputChanged) }
                progress(UInt64(data.count))
                return data
            }
            var after = stat()
            guard fstat(fd, &after) == 0,
                  info.st_ctimespec.tv_sec == after.st_ctimespec.tv_sec,
                  info.st_ctimespec.tv_nsec == after.st_ctimespec.tv_nsec,
                  ExclusiveMove.indexIdentity(directory: parent, name: entry.source.name) == entry.fingerprint else {
                throw tidyinGaveUp(Failure.inputChanged)
            }
        }
    }
}
