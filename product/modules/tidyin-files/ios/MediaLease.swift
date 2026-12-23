import AVFoundation
import Foundation

final class MediaLease {
    let url: URL
    private let root: URL?
    private let scoped: Bool
    let remote: SmbFile?

    init(url: URL, root: URL, scoped: Bool) {
        self.url = url
        self.root = root
        self.scoped = scoped
        remote = nil
    }

    /// A file on a share the app connects to itself. It has no path on this device.
    init(remote: SmbFile) {
        url = remote.url
        root = nil
        scoped = false
        self.remote = remote
    }

    func asset() -> AVURLAsset { remote?.asset() ?? AVURLAsset(url: url) }

    /// A URL whose bytes can be read directly. Copies a remote file, so not for videos.
    func readableURL() throws -> URL { try remote?.localCopy() ?? url }

    func revision() -> (modified: Double, size: Int)? {
        if let remote {
            return ((remote.entry.modified.timeIntervalSince1970 * 1000).rounded(), Int(remote.entry.size))
        }
        let actual = diagnosticOptional("thumbnail", "sourceAttributes") {
            try url.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
        }
        guard let actual, let date = actual.contentModificationDate, let size = actual.fileSize else { return nil }
        return ((date.timeIntervalSince1970 * 1000).rounded(), size)
    }

    deinit {
        if scoped { root?.stopAccessingSecurityScopedResource() }
    }
}
