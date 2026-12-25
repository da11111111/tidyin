import AVFoundation
import CryptoKit
import ImageIO
import UIKit

final class ThumbnailStore {
    private let manager = FileManager.default
    private(set) var quality: CGFloat = 0.82
    private var directoryURL: URL?
    private var reportedDiskFull = false
    private func hash(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
    }
    // Each source owns a hashed directory. Removing a folder invalidates its
    // descendants without touching unrelated thumbnails or exposing paths.
    private func sourceDirectory(scope: String, path: String) throws -> URL {
        let root = try cacheDirectory().appendingPathComponent("v2", isDirectory: true)
            .appendingPathComponent(hash(scope), isDirectory: true)
        if path.isEmpty { return root }
        _ = try RelativeFileAddress(path)
        return path.split(separator: "/").reduce(root) { directory, component in
            directory.appendingPathComponent(hash(String(component)), isDirectory: true)
        }
    }

    func invalidate(scope: String? = nil, path: String = "") {
        do {
            let directory: URL
            if let scope { directory = try sourceDirectory(scope: scope, path: path) }
            else { directory = try cacheDirectory().appendingPathComponent("v2", isDirectory: true) }
            if manager.fileExists(atPath: directory.path) { try manager.removeItem(at: directory) }
        } catch { tidyinDiagnostic("thumbnailCache", "invalidate", error) }
    }

    func cachedThumbnail(scope: String, path: String, key: String) throws -> URL? {
        let directory = try sourceDirectory(scope: scope, path: path)
        let result = directory.appendingPathComponent(hash("\(quality)|\(key)") + ".jpg")
        let values = diagnosticOptional("thumbnailCache", "entryAttributes", ignoreMissing: true) {
            try result.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
        }
        if values?.isRegularFile == true && values?.isSymbolicLink == false {
            return result
        }
        return nil
    }

    /// The length is kept beside the thumbnails, so it is dropped together with them.
    private func durationFile(scope: String, path: String, key: String) throws -> URL {
        try sourceDirectory(scope: scope, path: path).appendingPathComponent(hash(key) + ".duration")
    }

    func cachedDuration(scope: String, path: String, key: String) throws -> Double? {
        let file = try durationFile(scope: scope, path: path, key: key)
        guard manager.fileExists(atPath: file.path) else { return nil }
        return Double(try String(contentsOf: file, encoding: .utf8))
    }

    func saveDuration(_ milliseconds: Double, scope: String, path: String, key: String) throws {
        try manager.createDirectory(at: try sourceDirectory(scope: scope, path: path), withIntermediateDirectories: true)
        try String(milliseconds).write(to: try durationFile(scope: scope, path: path, key: key), atomically: true, encoding: .utf8)
    }

    /// `quality` is the one the picture was made with; the setting may have changed since.
    func save(_ bytes: Data, scope: String, path: String, key: String, quality: CGFloat) throws -> URL? {
        let cache = try cacheDirectory()
        let directory = try sourceDirectory(scope: scope, path: path)
        try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        let result = directory.appendingPathComponent(hash("\(quality)|\(key)") + ".jpg")
        guard let free = try cache.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity else {
            throw tidyinGaveUp(CocoaError(.fileReadUnknown))
        }
        guard free >= bytes.count else {
            if !reportedDiskFull {
                tidyinDiagnostic("thumbnailCache", "diskCapacity", CocoaError(.fileWriteOutOfSpace))
                reportedDiskFull = true
            }
            return nil
        }
        reportedDiskFull = false
        try bytes.write(to: result, options: .atomic)
        return result
    }

    static func duration(of asset: AVURLAsset) -> Double? {
        let seconds = CMTimeGetSeconds(asset.duration)
        guard seconds.isFinite, seconds > 0 else { return tidyinGaveUp(nil) }
        return (seconds * 1000).rounded()
    }

    /// Reads the source file and keeps nothing, so it may run on any thread.
    static func render(lease: MediaLease, video: Bool, timeMs: Double, quality: CGFloat = 0.82) -> (data: Data, durationMs: Double?)? {
        let image: CGImage?
        var durationMs: Double?
        if video {
            let asset = lease.asset()
            let extractor = AVAssetImageGenerator(asset: asset)
            extractor.appliesPreferredTrackTransform = true
            extractor.maximumSize = CGSize(width: 512, height: 512)
            let seconds = timeMs.isFinite ? min(max(0, timeMs), 315_360_000_000) / 1000 : 0
            if timeMs > 0 {
                extractor.requestedTimeToleranceBefore = .zero
                extractor.requestedTimeToleranceAfter = .zero
            }
            do { image = try extractor.copyCGImage(at: CMTime(seconds: seconds, preferredTimescale: 600), actualTime: nil) }
            catch {
                tidyinDiagnostic("thumbnail", "videoFrame", error)
                MediaProbe.reportSome("thumbnail", lease: lease)
                return nil
            }
            durationMs = duration(of: asset)
        } else {
            var photo: CGImage?
            var error: NSError?
            guard let file = diagnosticOptional("thumbnail", "readSource", { try lease.readableURL() }) else { return nil }
            NSFileCoordinator().coordinate(readingItemAt: file, options: [], error: &error) { url in
                guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return tidyinGaveUp(()) }
                photo = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: 512,
                ] as CFDictionary)
            }
            if let error { tidyinDiagnostic("thumbnail", "coordinateImage", error) }
            image = error == nil ? photo : nil
        }
        guard let image else {
            DiagnosticStore.shared.append("thumbnail", "decodeImage", "unavailable", nil)
            return nil
        }
        guard let data = UIImage(cgImage: image).jpegData(compressionQuality: quality) else {
            DiagnosticStore.shared.append("thumbnail", "encodeImage", "unavailable", nil)
            return nil
        }
        return (data, durationMs)
    }

    private func cacheDirectory() throws -> URL {
        if let directoryURL { return directoryURL }
        let directory = try manager.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("tidyin-thumbnails-v1", isDirectory: true)
        try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        directoryURL = directory
        return directory
    }

    private func generatedFiles(in directory: URL) throws -> [URL] {
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey]
        var enumerationError: Error?
        guard let entries = manager.enumerator(at: directory, includingPropertiesForKeys: Array(keys),
            errorHandler: { _, error in enumerationError = error; return false }) else { throw tidyinGaveUp(CocoaError(.fileReadUnknown)) }
        var files: [URL] = []
        for case let url as URL in entries {
            let values = try url.resourceValues(forKeys: keys)
            if values.isSymbolicLink == true { entries.skipDescendants(); continue }
            if values.isRegularFile == true && url.lastPathComponent.range(of: #"^[a-f0-9]{64}\.jpg$"#, options: .regularExpression) != nil {
                files.append(url)
            }
        }
        if let enumerationError { throw enumerationError }
        return files
    }

    func cacheBytes() throws -> Int {
        try generatedFiles(in: cacheDirectory()).reduce(0) { total, url in
            total + (try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
        }
    }

    func clear() throws {
        for url in try generatedFiles(in: cacheDirectory()) { try manager.removeItem(at: url) }
        invalidate()
    }

    func configure(qualityName: String) throws -> Bool {
        let qualities: [String: CGFloat] = ["low": 0.55, "balanced": 0.82, "high": 0.95]
        guard let nextQuality = qualities[qualityName] else { return tidyinGaveUp(false) }
        // Quality is part of the cache key. Keep existing images for other
        // quality settings and for manual removal.
        quality = nextQuality
        return true
    }
}
