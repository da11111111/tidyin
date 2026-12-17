import AVKit
import ImageIO
import UIKit

final class MediaLease {
    let url: URL
    private let root: URL
    private let scoped: Bool

    init(url: URL, root: URL, scoped: Bool) {
        self.url = url
        self.root = root
        self.scoped = scoped
    }

    deinit {
        if scoped { root.stopAccessingSecurityScopedResource() }
    }
}

@MainActor
final class MediaPresentation: NSObject {
    private let lease: MediaLease
    private let onClose: ([String: Any]) -> Void
    private var navigation: UINavigationController?
    private var player: AVPlayer?
    private var didEnd: NSObjectProtocol?
    private var ended = false
    private var closing = false

    init(lease: MediaLease, onClose: @escaping ([String: Any]) -> Void) {
        self.lease = lease
        self.onClose = onClose
    }

    func present(from host: UIViewController, video: Bool, resumeMs: Double, dismissTitle: String) async -> Bool {
        guard host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return false }
        let viewer: UIViewController
        if video {
            let asset = AVURLAsset(url: lease.url)
            guard (try? await asset.load(.isPlayable)) == true else { return false }
            let item = AVPlayerItem(asset: asset)
            let currentPlayer = AVPlayer(playerItem: item)
            let controller = AVPlayerViewController()
            controller.player = currentPlayer
            controller.allowsPictureInPicturePlayback = false
            player = currentPlayer
            didEnd = NotificationCenter.default.addObserver(
                forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
            ) { [weak self] _ in
                Task { @MainActor in self?.ended = true }
            }
            if resumeMs.isFinite && resumeMs > 0 {
                let duration = (try? await asset.load(.duration))?.seconds ?? 0
                let seconds = resumeMs / 1000
                if duration.isFinite && seconds < duration {
                    currentPlayer.seek(to: CMTime(seconds: seconds, preferredTimescale: 600))
                }
            }
            viewer = controller
        } else {
            let url = lease.url
            guard let image = await Task.detached(priority: .userInitiated, operation: { Self.decode(url) }).value else {
                return false
            }
            viewer = PhotoPresentation(image: UIImage(cgImage: image))
        }
        guard host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return false }
        viewer.title = lease.url.lastPathComponent
        viewer.navigationItem.leftBarButtonItem = UIBarButtonItem(
            title: dismissTitle, style: .done, target: self, action: #selector(close)
        )
        let navigation = UINavigationController(rootViewController: viewer)
        navigation.modalPresentationStyle = .fullScreen
        self.navigation = navigation
        host.present(navigation, animated: true) { [weak self] in self?.player?.play() }
        return true
    }

    @objc private func close() {
        guard !closing else { return }
        closing = true
        var result: [String: Any] = ["status": "closed"]
        if let player {
            player.pause()
            if let item = player.currentItem, item.status == .readyToPlay {
                let position = player.currentTime().seconds
                let duration = item.duration.seconds
                if position.isFinite && position >= 0 { result["positionMs"] = position * 1000 }
                if duration.isFinite && duration >= 0 { result["durationMs"] = duration * 1000 }
                result["completed"] = ended && duration.isFinite && position >= max(0, duration - 0.5)
            } else {
                result["status"] = "unavailable"
            }
            player.replaceCurrentItem(with: nil)
        }
        let response = result
        navigation?.dismiss(animated: true) { [self] in
            onClose(response)
        }
    }

    deinit {
        if let didEnd { NotificationCenter.default.removeObserver(didEnd) }
    }

    nonisolated private static func decode(_ url: URL) -> CGImage? {
        var image: CGImage?
        var error: NSError?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &error) { coordinated in
            guard let source = CGImageSourceCreateWithURL(coordinated as CFURL, nil) else { return }
            image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 4096,
            ] as CFDictionary)
        }
        return error == nil ? image : nil
    }
}

private final class PhotoPresentation: UIViewController, UIScrollViewDelegate {
    private let imageView: UIImageView

    init(image: UIImage) {
        imageView = UIImageView(image: image)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        let scroll = UIScrollView()
        scroll.delegate = self
        scroll.maximumZoomScale = 4
        scroll.backgroundColor = .black
        imageView.contentMode = .scaleAspectFit
        view.addSubview(scroll)
        scroll.addSubview(imageView)
        scroll.translatesAutoresizingMaskIntoConstraints = false
        imageView.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            imageView.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            imageView.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            imageView.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            imageView.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            imageView.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
            imageView.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor),
        ])
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }
}
