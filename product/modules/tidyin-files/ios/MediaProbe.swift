import AVFoundation
import Foundation

/// Says why a video would not play or show a picture, without its name or path:
/// whether its bytes can be read, and what the system makes of its container and codecs.
enum MediaProbe {
    private static let lock = NSLock()
    private static var probed = 0

    /// The answer for the screen: whether the file could not be read or holds a format
    /// the system cannot play. Reads from the file, so never call it on the main thread.
    static func why(_ lease: MediaLease) -> [String: String] {
        let url = lease.url
        do {
            let head: Data?
            if let remote = lease.remote {
                head = try remote.head(16)
            } else {
                let handle = try FileHandle(forReadingFrom: url)
                defer { try? handle.close() }
                head = try handle.read(upToCount: 16)
            }
            guard let head, !head.isEmpty else { return ["reason": "unreadable"] }
        } catch {
            tidyinDiagnostic("openMedia", "readForReason", error)
            return ["reason": "unreadable"]
        }
        var detail = word(url.pathExtension.lowercased())
        let asset = lease.asset()
        if let track = asset.tracks(withMediaType: .video).first,
           let description = track.formatDescriptions.first {
            let code = CMFormatDescriptionGetMediaSubType(description as! CMFormatDescription)
            detail = word(String(decoding: [24, 16, 8, 0].map { UInt8((code >> $0) & 0xff) }, as: UTF8.self))
        }
        return ["reason": "unsupported", "detail": detail]
    }

    /// A list of thumbnails can fail by the dozen; a few files are enough to tell why.
    static func reportSome(_ operation: String, lease: MediaLease) {
        lock.lock()
        probed += 1
        let allowed = probed <= 8
        lock.unlock()
        if allowed { report(operation, lease: lease) }
    }

    /// Reads from the file, so never call it on the main thread.
    static func report(_ operation: String, lease: MediaLease) {
        let url = lease.url
        record(operation, "probeContainer", value: word(url.pathExtension))
        if let remote = lease.remote {
            record(operation, "probeSizeMB", code: Int(remote.entry.size / 1_000_000))
        } else {
        do {
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            let size = try handle.seekToEnd()
            record(operation, "probeSizeMB", code: Int(size / 1_000_000))
            try handle.seek(toOffset: 0)
            let head = try handle.read(upToCount: 65_536) ?? Data()
            record(operation, "probeReadHead", code: head.count)
            if head.count >= 8 {
                record(operation, "probeFirstBox", value: word(String(decoding: head.dropFirst(4).prefix(4), as: UTF8.self)))
            }
            try handle.seek(toOffset: size > 65_536 ? size - 65_536 : 0)
            record(operation, "probeReadTail", code: try handle.read(upToCount: 65_536)?.count ?? 0)
        } catch { tidyinDiagnostic(operation, "probeRead", error) }
        }

        let asset = lease.asset()
        record(operation, "probePlayable", code: asset.isPlayable ? 1 : 0)
        record(operation, "probeReadable", code: asset.isReadable ? 1 : 0)
        record(operation, "probeProtected", code: asset.hasProtectedContent ? 1 : 0)
        var failure: NSError?
        if asset.statusOfValue(forKey: "tracks", error: &failure) == .failed, let failure {
            tidyinDiagnostic(operation, "probeTracks", failure)
        }
        record(operation, "probeTrackCount", code: asset.tracks.count)
        for track in asset.tracks {
            let stage = track.mediaType == .video ? "probeVideoCodec"
                : track.mediaType == .audio ? "probeAudioCodec" : "probeOtherTrack"
            for description in track.formatDescriptions {
                let code = CMFormatDescriptionGetMediaSubType(description as! CMFormatDescription)
                let bytes = [24, 16, 8, 0].map { UInt8((code >> $0) & 0xff) }
                record(operation, stage, code: track.isPlayable ? 1 : 0, value: word(String(decoding: bytes, as: UTF8.self)))
            }
        }
    }

    /// The store keeps only plain words, so ".mp3" is written as "xmp3".
    private static func word(_ text: String) -> String {
        let kept = text.filter { $0.isASCII && ($0.isLetter || $0.isNumber) }.prefix(30)
        guard let first = kept.first else { return "none" }
        return first.isLetter ? String(kept) : "x" + kept
    }

    private static func record(_ operation: String, _ stage: String, code: Int? = nil, value: String? = nil) {
        NSLog("[tidyin-diag] operation=%@ stage=%@ code=%ld value=%@", operation, stage, code ?? -1, value ?? "")
        DiagnosticStore.shared.append(operation, stage, "probe", code, value: value)
    }
}
