import AVFoundation
import CryptoKit
import ImageIO
import UIKit

final class ThumbnailStore {
    private let manager = FileManager.default
    private let limit = 500_000_000
    private var bytesOnDisk: Int?

    func thumbnail(lease: MediaLease, key: String, video: Bool, timeMs: Double) throws -> URL? {
        let cache = try manager.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("tidyin-thumbnails-v1", isDirectory: true)
        try manager.createDirectory(at: cache, withIntermediateDirectories: true)
        let name = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        var result = cache.appendingPathComponent(name + ".jpg")
        if (try? result.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true {
            var timestamp = URLResourceValues()
            timestamp.contentModificationDate = .now
            try? result.setResourceValues(timestamp)
            try makeRoom(in: cache, incoming: 0, keeping: result)
            return result
        }
        guard let bytes = imageData(lease: lease, video: video, timeMs: timeMs) else { return nil }
        if let free = try? cache.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity,
           free < bytes.count { return nil }
        try makeRoom(in: cache, incoming: bytes.count, keeping: nil)
        guard (bytesOnDisk ?? limit) + bytes.count <= limit else { return nil }
        try bytes.write(to: result, options: .atomic)
        bytesOnDisk = (bytesOnDisk ?? 0) + bytes.count
        return result
    }

    func imageData(lease: MediaLease, video: Bool, timeMs: Double) -> Data? {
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
            image = try? extractor.copyCGImage(at: CMTime(seconds: seconds, preferredTimescale: 600), actualTime: nil)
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
        return UIImage(cgImage: image).jpegData(compressionQuality: 0.82)
    }

    private func makeRoom(in cache: URL, incoming: Int, keeping: URL?) throws {
        if let bytesOnDisk, bytesOnDisk + incoming <= limit { return }
        let keys: Set<URLResourceKey> = [.fileSizeKey, .contentModificationDateKey, .isRegularFileKey, .isSymbolicLinkKey]
        let entries = try manager.contentsOfDirectory(at: cache, includingPropertiesForKeys: Array(keys))
            .compactMap { url -> (URL, Int, Date)? in
                guard url.pathExtension == "jpg",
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
            } catch { continue }
        }
        bytesOnDisk = total
    }
}
