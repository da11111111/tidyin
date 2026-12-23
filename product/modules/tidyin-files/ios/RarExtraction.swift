import Foundation
import TidyinRARBridge

enum RarExtraction {
    enum Failure: Error { case invalidArchive, encrypted, missing(String), unsupportedEntry, insufficientCapacity }

    private struct Entry: Equatable {
        let name: String
        let size: UInt64
        let directory: Bool
        let splitAfter: Bool
    }

    private final class ChunkSink {
        let consume: (Data) throws -> Void
        var failure: Error?
        init(_ consume: @escaping (Data) throws -> Void) { self.consume = consume }
    }

    private final class Reader {
        let handle: OpaquePointer
        let flags: UInt32

        init(_ source: URL) throws {
            var flags: UInt32 = 0
            var error: UInt32 = 0
            guard let reader = source.path.withCString({ tidyin_rar_open($0, &flags, &error) }) else {
                NSLog("[tidyin-diag] operation=extractRar stage=open type=unrar code=%u", error)
                if error == 22 || error == 24 { throw Failure.encrypted }
                throw Failure.invalidArchive
            }
            if flags & 0x0080 != 0 {
                tidyin_rar_close(reader)
                throw Failure.encrypted
            }
            handle = reader
            self.flags = flags
        }

        deinit { tidyin_rar_close(handle) }

        func next() throws -> Entry? {
            var name: UnsafePointer<CChar>?
            var size: UInt64 = 0
            var flags: UInt32 = 0
            var redirect = false
            let code = tidyin_rar_next(handle, &name, &size, &flags, &redirect)
            if code == 10, tidyin_rar_missing_volume(handle) == nil { return nil }
            try check(code)
            if flags & 0x04 != 0 { throw Failure.encrypted }
            guard !redirect, flags & 0x01 == 0, let name, let path = String(validatingUTF8: name) else {
                NSLog("[tidyin-diag] operation=extractRar stage=header type=unsupported code=%u", flags)
                throw Failure.unsupportedEntry
            }
            return Entry(name: path.replacingOccurrences(of: "\\", with: "/"), size: size, directory: flags & 0x20 != 0, splitAfter: flags & 0x02 != 0)
        }

        func skip() throws { try check(tidyin_rar_skip(handle), stage: "skip") }

        func decode(_ sink: (Data) throws -> Void) throws {
            try withoutActuallyEscaping(sink) { synchronousSink in
                let handler = ChunkSink(synchronousSink)
                let pointer = Unmanaged.passUnretained(handler).toOpaque()
                let status = tidyin_rar_read(handle, { context, bytes, count in
                    guard let context, let bytes else { return tidyinGaveUp(count == 0) }
                    let state = Unmanaged<ChunkSink>.fromOpaque(context).takeUnretainedValue()
                    do {
                        try state.consume(Data(bytes: bytes, count: count))
                        return true
                    } catch {
                        state.failure = error
                        return false
                    }
                }, pointer)
                if let failure = handler.failure { throw failure }
                try check(status, stage: "decode")
            }
        }

        private func check(_ code: Int32, stage: String = "header") throws {
            if code != 0 {
                NSLog("[tidyin-diag] operation=extractRar stage=%@ type=unrar code=%d", stage, code)
            }
            if let missing = tidyin_rar_missing_volume(handle), let path = String(validatingUTF8: missing) {
                let name = (path as NSString).lastPathComponent
                if (try? ArchiveOutput.validate(name, directory: false)) != nil, !name.contains("/") {
                    throw Failure.missing(name)
                }
            }
            if code == 22 || code == 24 { throw Failure.encrypted }
            if code != 0 { throw Failure.invalidArchive }
        }
    }

    static func header(_ url: URL) -> String {
        guard let reader = diagnosticOptional("rarHeaders", "open", { try Reader(url) }) else { return "unreadable" }
        if reader.flags & 0x0001 == 0 { return "standalone" }
        return reader.flags & 0x0100 != 0 ? "first" : "continuation"
    }

    /// All selected volumes are already verified copies in a private directory.
    static func read(first: URL, staging: URL, checkCancellation: () throws -> Void,
                     progress: (UInt64, UInt64) -> Void) throws {
        var plan: [Entry] = []
        var total: UInt64 = 0
        do {
            let manifest = try Reader(first)
            var paths = ArchiveEntryPaths()
            while let entry = try manifest.next() {
                try checkCancellation()
                try paths.insert(entry.name, directory: entry.directory)
                let (next, overflow) = total.addingReportingOverflow(entry.size)
                guard !overflow else { throw tidyinGaveUp(Failure.insufficientCapacity) }
                total = next
                plan.append(entry)
                // RAR_SKIP can expose a continuation header as a separate entry.
                // Decode split streams without writing to advance across all volumes.
                if entry.splitAfter {
                    try manifest.decode { _ in try checkCancellation() }
                } else {
                    try manifest.skip()
                }
            }
        }
        if let available = diagnosticOptional("rarExtract", "capacity", {
            try staging.resourceValues(forKeys: [.volumeAvailableCapacityKey])
        })?.volumeAvailableCapacity,
           available >= 0, UInt64(available) < total { throw Failure.insufficientCapacity }
        let reader = try Reader(first)
        var processed: UInt64 = 0
        for entry in plan {
            try checkCancellation()
            guard try reader.next() == entry else { throw tidyinGaveUp(Failure.invalidArchive) }
            if entry.directory {
                try ArchiveOutput.createDirectory(entry.name, under: staging)
                try reader.skip()
                continue
            }
            try ArchiveOutput.writeFile(entry.name, bytes: entry.size, under: staging,
                                        checkCancellation: checkCancellation) { consume in
                try reader.decode { data in
                    try consume(data)
                    processed += UInt64(data.count)
                    progress(processed, total)
                }
            }
        }
        guard try reader.next() == nil else { throw tidyinGaveUp(Failure.invalidArchive) }
    }
}
