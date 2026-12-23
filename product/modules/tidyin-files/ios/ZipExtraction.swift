import Foundation
import ZIPFoundation

enum ZipExtraction {
    enum Failure: Error { case invalidArchive, unsupportedEntry, insufficientCapacity, verification }

    /// The caller coordinates the input and owns the empty staging directory.
    static func read(zip: URL, staging: URL, checkCancellation: () throws -> Void,
                     progress: (UInt64, UInt64) -> Void) throws {
        let declared = try declaredEntries(zip)
        let archive = try Archive(url: zip, accessMode: .read)
        var entries: [ZIPFoundation.Entry] = []
        var sizes: UInt64 = 0
        var paths = ArchiveEntryPaths()
        for entry in archive {
            try checkCancellation()
            guard UInt64(entries.count) < declared else { throw tidyinGaveUp(Failure.invalidArchive) }
            let directory = entry.type == .directory
            guard entry.type == .file || directory else { throw tidyinGaveUp(Failure.unsupportedEntry) }
            try paths.insert(entry.path, directory: directory)
            let (sum, overflow) = sizes.addingReportingOverflow(entry.uncompressedSize)
            guard !overflow else { throw tidyinGaveUp(Failure.insufficientCapacity) }
            sizes = sum
            entries.append(entry)
        }
        // ZIPFoundation's iterator can end early on an encrypted or malformed entry.
        guard UInt64(entries.count) == declared else { throw tidyinGaveUp(Failure.invalidArchive) }
        if let available = diagnosticOptional("zipExtract", "capacity", {
            try staging.resourceValues(forKeys: [.volumeAvailableCapacityKey])
        })?.volumeAvailableCapacity,
           available >= 0, UInt64(available) < sizes { throw Failure.insufficientCapacity }
        var extracted: UInt64 = 0
        for entry in entries {
            try checkCancellation()
            if entry.type == .directory {
                try ArchiveOutput.createDirectory(entry.path, under: staging)
                continue
            }
            try ArchiveOutput.writeFile(entry.path, bytes: entry.uncompressedSize, under: staging,
                                        checkCancellation: checkCancellation) { consume in
                let crc = try archive.extract(entry, bufferSize: 1024 * 1024) { chunk in
                    try consume(chunk)
                    extracted += UInt64(chunk.count)
                    progress(extracted, sizes)
                }
                guard crc == entry.checksum else { throw tidyinGaveUp(Failure.verification) }
            }
        }
    }

    private static func value(_ data: Data, _ start: Int, _ count: Int) -> UInt64 {
        (0..<count).reduce(0) { sum, i in sum | (UInt64(data[data.startIndex + start + i]) << (i * 8)) }
    }

    private static func declaredEntries(_ zip: URL) throws -> UInt64 {
        let input = try FileHandle(forReadingFrom: zip)
        defer { tidyinCleanup("zipExtract", "closeInput") { try input.close() } }
        let size = try input.seekToEnd()
        let footer = 22
        guard size >= UInt64(footer) else { throw tidyinGaveUp(Failure.invalidArchive) }
        let length = Int(min(size, UInt64(footer + 65_535)))
        try input.seek(toOffset: size - UInt64(length))
        guard let tail = try input.read(upToCount: length), tail.count == length else { throw tidyinGaveUp(Failure.invalidArchive) }
        guard let end = stride(from: length - footer, through: 0, by: -1).first(where: {
            value(tail, $0, 4) == 0x06054b50 && $0 + footer + Int(value(tail, $0 + 20, 2)) == length
        }) else { throw tidyinGaveUp(Failure.invalidArchive) }
        guard value(tail, end + 4, 4) == 0 else { throw tidyinGaveUp(Failure.unsupportedEntry) }
        let onDisk = value(tail, end + 8, 2)
        let total = value(tail, end + 10, 2)
        guard onDisk == total else { throw tidyinGaveUp(Failure.unsupportedEntry) }
        let endOffset = size - UInt64(length) + UInt64(end)
        if total != 0xffff { return total }
        let locatorSize: UInt64 = 20
        guard endOffset >= locatorSize else { throw tidyinGaveUp(Failure.invalidArchive) }
        try input.seek(toOffset: endOffset - locatorSize)
        guard let locator = try input.read(upToCount: Int(locatorSize)), locator.count == Int(locatorSize),
              value(locator, 0, 4) == 0x07064b50, value(locator, 4, 4) == 0, value(locator, 16, 4) == 1 else {
            throw tidyinGaveUp(Failure.unsupportedEntry)
        }
        let offset = value(locator, 8, 8)
        guard offset <= endOffset - locatorSize, endOffset - locatorSize - offset >= 56 else { throw tidyinGaveUp(Failure.invalidArchive) }
        try input.seek(toOffset: offset)
        guard let record = try input.read(upToCount: 56), record.count == 56,
              value(record, 0, 4) == 0x06064b50, value(record, 4, 8) >= 44,
              value(record, 16, 8) == 0, value(record, 24, 8) == value(record, 32, 8) else {
            throw tidyinGaveUp(Failure.invalidArchive)
        }
        return value(record, 32, 8)
    }
}
