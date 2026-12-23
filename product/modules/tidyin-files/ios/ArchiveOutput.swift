import Darwin
import Foundation

/// Writes validated archive entries into a private staging directory owned by this operation.
/// Callers publish the directory only after every entry and archive checksum validates.
enum ArchiveOutput {
    enum Failure: Error { case invalidEntry, unexpectedSize, outputUnavailable }

    private static func openDirectory(_ segments: ArraySlice<String>, under root: URL) throws -> Int32 {
        let directories = O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
        var fd = open(root.path, directories)
        guard fd >= 0 else { throw tidyinGaveUp(fileSystemError()) }
        for segment in segments {
            if mkdirat(fd, segment, mode_t(0o700)) != 0 && errno != EEXIST {
                let failure = fileSystemError()
                close(fd)
                throw failure
            }
            let child = openat(fd, segment, directories)
            let failure = child < 0 ? fileSystemError() : nil
            close(fd)
            if let failure { throw failure }
            fd = child
        }
        return fd
    }

    private static func segments(_ name: String, directory: Bool) throws -> [String] {
        let relative = directory && name.hasSuffix("/") ? String(name.dropLast()) : name
        let segments = relative.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !segments.isEmpty, segments.allSatisfy({ segment in
            let trimmed = segment.trimmingCharacters(in: .whitespacesAndNewlines)
            return !trimmed.isEmpty && trimmed != "." && trimmed != ".."
                && !segment.contains("\\") && !segment.contains(":")
                && !segment.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 })
        }) else { throw tidyinGaveUp(Failure.invalidEntry) }
        return segments
    }

    static func createDirectory(_ name: String, under root: URL) throws {
        let address = try segments(name, directory: true)
        let fd = try openDirectory(address[...], under: root)
        close(fd)
    }

    static func validate(_ name: String, directory: Bool) throws {
        _ = try segments(name, directory: directory)
    }

    static func writeFile(_ name: String, bytes: UInt64, under root: URL,
                          checkCancellation: () throws -> Void,
                          decode: (_ consume: (Data) throws -> Void) throws -> Void) throws {
        try checkCancellation()
        let address = try segments(name, directory: false)
        let parent = try openDirectory(address.dropLast(), under: root)
        defer { close(parent) }
        let fd = openat(parent, address[address.count - 1],
                        O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, mode_t(0o600))
        guard fd >= 0 else { throw tidyinGaveUp(fileSystemError()) }
        let destination = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { tidyinCleanup("extract", "closeOutput") { try destination.close() } }
        var written: UInt64 = 0
        try withoutActuallyEscaping(checkCancellation) { check in
            try decode { chunk in
                try check()
                guard UInt64(chunk.count) <= bytes - written else { throw tidyinGaveUp(Failure.unexpectedSize) }
                try destination.write(contentsOf: chunk)
                written += UInt64(chunk.count)
            }
        }
        try checkCancellation()
        guard written == bytes else { throw tidyinGaveUp(Failure.unexpectedSize) }
        try destination.synchronize()
    }
}

struct ArchiveEntryPaths {
    private var paths: [String: (spelling: String, directory: Bool, explicit: Bool)] = [:]

    mutating func insert(_ path: String, directory: Bool) throws {
        try ArchiveOutput.validate(path, directory: directory)
        let components = path.split(separator: "/")
        var name = ""
        for (index, component) in components.enumerated() {
            name += (name.isEmpty ? "" : "/") + String(component)
            let key = name.precomposedStringWithCanonicalMapping.lowercased()
            let final = index == components.count - 1
            let isDirectory = !final || directory
            if let existing = paths[key],
               existing.spelling != name || existing.directory != isDirectory || (final && existing.explicit) {
                throw ArchiveOutput.Failure.invalidEntry
            }
            paths[key] = (name, isDirectory, final || paths[key]?.explicit == true)
        }
    }
}
