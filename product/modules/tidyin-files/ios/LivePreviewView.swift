import AVFoundation
import ExpoModulesCore
import ImageIO
import UIKit

/// The original photo, or the video playing without sound, inside the lifted thumbnail.
final class LivePreviewView: ExpoView {
    static var leaseFor: ((String, String, String?) -> MediaLease?)?

    private let imageView = UIImageView()
    private var playerLayer: AVPlayerLayer?
    private var player: AVPlayer?
    private var didEnd: NSObjectProtocol?
    private var lease: MediaLease?
    private var shown = ""
    private var request = 0

    required init(appContext: AppContext? = nil) {
        super.init(appContext: appContext)
        clipsToBounds = true
        layer.cornerRadius = 12
        isUserInteractionEnabled = false
        imageView.contentMode = .scaleAspectFit
        imageView.accessibilityIgnoresInvertColors = true
        addSubview(imageView)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        imageView.frame = bounds
        playerLayer?.frame = bounds
    }

    override func willMove(toWindow window: UIWindow?) {
        super.willMove(toWindow: window)
        if window == nil { stop() }
    }

    func show(_ source: [String: String]) {
        guard let root = source["rootId"], let path = source["path"], let kind = source["kind"] else { return }
        let identity = source["identity"]
        let key = [root, path, identity ?? ""].joined(separator: "\n")
        guard key != shown else { return }
        stop()
        shown = key
        let token = request
        let leaseFor = Self.leaseFor
        // Looking the file up on SMB may block, so it stays off the main thread.
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let lease = leaseFor?(root, path, identity) else { return tidyinGaveUp(()) }
            let file = kind == "photo"
                ? diagnosticOptional("livePreview", "readSource", { try lease.readableURL() }) : nil
            let image = file.flatMap { Self.decode($0) }
            DispatchQueue.main.async {
                guard let self, self.request == token else { return }
                self.lease = lease
                if kind == "video" { self.play(lease.asset()) } else if let image { self.reveal(image) }
            }
        }
    }

    private static func decode(_ url: URL) -> UIImage? {
        var image: UIImage?
        var failure: NSError?
        // A file on a share has to be coordinated before it can be read, as the thumbnails do.
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &failure) { coordinated in
            guard let source = CGImageSourceCreateWithURL(coordinated as CFURL, nil) else { return tidyinGaveUp(()) }
            let settings: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 1536,
            ]
            image = CGImageSourceCreateThumbnailAtIndex(source, 0, settings as CFDictionary).map { UIImage(cgImage: $0) }
        }
        if let failure { tidyinDiagnostic("livePreview", "coordinateImage", failure) }
        if image == nil { DiagnosticStore.shared.append("livePreview", "decodeImage", "unavailable", nil) }
        return image
    }

    private func reveal(_ image: UIImage) {
        // Cover the thumbnail only once there is something to put in its place.
        backgroundColor = .secondarySystemBackground
        imageView.image = image
    }

    private func play(_ asset: AVURLAsset) {
        let item = AVPlayerItem(asset: asset)
        let player = AVPlayer(playerItem: item)
        player.isMuted = true
        player.preventsDisplaySleepDuringVideoPlayback = false
        let layer = AVPlayerLayer(player: player)
        layer.videoGravity = .resizeAspect
        layer.frame = bounds
        self.layer.addSublayer(layer)
        didEnd = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
        ) { [weak player] _ in
            player?.seek(to: .zero)
            player?.play()
        }
        self.player = player
        playerLayer = layer
        player.play()
    }

    private func stop() {
        request += 1
        shown = ""
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        player = nil
        playerLayer?.removeFromSuperlayer()
        playerLayer = nil
        if let didEnd { NotificationCenter.default.removeObserver(didEnd) }
        didEnd = nil
        imageView.image = nil
        backgroundColor = .clear
        lease = nil
    }

    deinit {
        if let didEnd { NotificationCenter.default.removeObserver(didEnd) }
    }
}
