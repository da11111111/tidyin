import AVFoundation
import CryptoKit
import ImageIO
import UIKit

final class ThumbnailStore {
    private enum Failure: Error { case limitExceeded }
    private let manager = FileManager.default
    private var limit = 500_000_000
    private var quality: CGFloat = 0.82
    private var bytesOnDisk: Int?
    // Access is serialized by thumbnailQueue. Coalesce repeated cache hits.
    private var pendingTouches: [URL: Date] = [:]
    private var lastTouchFlush = ProcessInfo.processInfo.systemUptime
    private var directoryURL: URL?

    func thumbnail(lease: MediaLease, key: String, video: Bool, timeMs: Double) throws -> URL? {
        let cache = try cacheDirectory()
        let name = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        let result = cache.appendingPathComponent(name + ".jpg")
        if (try? result.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true {
            pendingTouches[result] = .now
            if pendingTouches.count >= 64 || ProcessInfo.processInfo.systemUptime - lastTouchFlush >= 30 { flushTouches() }
            try makeRoom(in: cache, incoming: 0, keeping: result)
            return result
        }
        try manager.createDirectory(at: cache, withIntermediateDirectories: true)
        guard let bytes = imageData(lease: lease, video: video, timeMs: timeMs, quality: quality) else { return nil }
        guard let free = try cache.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity,
              free >= bytes.count else { return nil }
        try makeRoom(in: cache, incoming: bytes.count, keeping: nil)
        guard (bytesOnDisk ?? limit) + bytes.count <= limit else { return nil }
        try bytes.write(to: result, options: .atomic)
        bytesOnDisk = (bytesOnDisk ?? 0) + bytes.count
        return result
    }

    func imageData(lease: MediaLease, video: Bool, timeMs: Double, quality: CGFloat = 0.82) -> Data? {
        let image: CGImage?
        if video {
            let extractor = AVAssetImageGenerator(asset: AVURLAsset(url: lease.url))
            extractor.appliesPreferredTrackTransform = true
            extractor.maximumSize = CGSize(width: 512, height: 512)
            let seconds = timeMs.isFinite ? min(max(0, timeMs), 315_360_000_000) / 1000 : 0
            if timeMs > 0 {
                extractor.requestedTimeToleranceBefore = .zero
                extractor.requestedTimeToleranceAfter = .zero
            }
            do { image = try extractor.copyCGImage(at: CMTime(seconds: seconds, preferredTimescale: 600), actualTime: nil) }
            catch { tidyinDiagnostic("thumbnail", "videoFrame", error); return nil }
        } else {
            var photo: CGImage?
            var error: NSError?
            NSFileCoordinator().coordinate(readingItemAt: lease.url, options: [], error: &error) { url in
                guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return }
                photo = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: 512,
                ] as CFDictionary)
            }
            image = error == nil ? photo : nil
        }
        guard let image else { return nil }
        return UIImage(cgImage: image).jpegData(compressionQuality: quality)
    }

    private func cacheDirectory() throws -> URL {
        if let directoryURL { return directoryURL }
        let directory = try manager.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("tidyin-thumbnails-v1", isDirectory: true)
        try manager.createDirectory(at: directory, withIntermediateDirectories: true)
        directoryURL = directory
        return directory
    }

    private func flushTouches() {
        for (url, date) in pendingTouches {
            var file = url
            var values = URLResourceValues()
            values.contentModificationDate = date
            do { try file.setResourceValues(values) }
            catch { tidyinDiagnostic("thumbnailCache", "touch", error) }
        }
        pendingTouches.removeAll(keepingCapacity: true)
        lastTouchFlush = ProcessInfo.processInfo.systemUptime
    }

    private func generatedFiles(in directory: URL) throws -> [URL] {
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey]
        return try manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(keys)).filter { url in
            guard url.lastPathComponent.range(of: #"^[a-f0-9]{64}\.jpg$"#, options: .regularExpression) != nil,
                  let values = try? url.resourceValues(forKeys: keys) else { return false }
            return values.isRegularFile == true && values.isSymbolicLink == false
        }
    }

    func cacheBytes() throws -> Int {
        try generatedFiles(in: cacheDirectory()).reduce(0) { total, url in
            total + (try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0)
        }
    }

    func clear() throws {
        defer { bytesOnDisk = nil; pendingTouches.removeAll() }
        for url in try generatedFiles(in: cacheDirectory()) { try manager.removeItem(at: url) }
    }

    func configure(limitBytes: Int, qualityName: String) throws -> Bool {
        let qualities: [String: CGFloat] = ["low": 0.55, "balanced": 0.82, "high": 0.95]
        guard [100_000_000, 250_000_000, 500_000_000, 1_000_000_000].contains(limitBytes),
              let nextQuality = qualities[qualityName] else { return false }
        if nextQuality != quality { try clear() }
        limit = limitBytes
        quality = nextQuality
        bytesOnDisk = nil
        try makeRoom(in: cacheDirectory(), incoming: 0, keeping: nil)
        return true
    }

    private func makeRoom(in cache: URL, incoming: Int, keeping: URL?) throws {
        if let bytesOnDisk, bytesOnDisk + incoming <= limit { return }
        flushTouches()
        let keys: Set<URLResourceKey> = [.fileSizeKey, .contentModificationDateKey, .isRegularFileKey, .isSymbolicLinkKey]
        let entries = try manager.contentsOfDirectory(at: cache, includingPropertiesForKeys: Array(keys))
            .compactMap { url -> (URL, Int, Date)? in
                guard url.lastPathComponent.range(of: #"^[a-f0-9]{64}\.jpg$"#, options: .regularExpression) != nil,
                      let info = try? url.resourceValues(forKeys: keys),
                      info.isRegularFile == true, info.isSymbolicLink == false,
                      let bytes = info.fileSize else { return nil }
                return (url, bytes, info.contentModificationDate ?? .distantPast)
            }
        var total = entries.reduce(0) { $0 + $1.1 }
        for (url, size, _) in entries.sorted(by: { $0.2 < $1.2 }) where total + incoming > limit && url != keeping {
            do {
                try manager.removeItem(at: url)
                total -= size
            } catch { tidyinDiagnostic("thumbnailCache", "evict", error); continue }
        }
        bytesOnDisk = total
        guard total + incoming <= limit else { throw Failure.limitExceeded }
    }
}
