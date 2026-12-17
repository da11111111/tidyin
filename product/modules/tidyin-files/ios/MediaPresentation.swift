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
final class MediaPresentation: NSObject, UIGestureRecognizerDelegate {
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

    func present(from host: UIViewController, video: Bool, resumeMs: Double, options: [String: String]) async -> Bool {
        guard !closing, host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return false }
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
            controller.loadViewIfNeeded()
            let seek = UITapGestureRecognizer(target: self, action: #selector(skipByTenSeconds(_:)))
            seek.numberOfTapsRequired = 2
            seek.cancelsTouchesInView = false
            seek.delegate = self
            controller.view.addGestureRecognizer(seek)
            didEnd = NotificationCenter.default.addObserver(
                forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
            ) { [weak self] _ in
                Task { @MainActor in
                    guard let self, !self.closing else { return }
                    self.ended = true
                    if options["loop"] == "true" {
                        let completed: Bool = await currentPlayer.seek(to: .zero)
                        guard completed, !self.closing else { return }
                        currentPlayer.play()
                    } else if options["advance"] == "true" {
                        self.finish(action: "advance")
                    }
                }
            }
            if resumeMs.isFinite && resumeMs > 0 {
                let duration = (try? await asset.load(.duration))?.seconds ?? 0
                let seconds = resumeMs / 1000
                if duration.isFinite && seconds < duration {
                    let _: Bool = await currentPlayer.seek(to: CMTime(seconds: seconds, preferredTimescale: 600))
                }
            }
            let speeds = [Float(0.5), 1, 1.25, 1.5, 2].map { rate in
                UIAction(title: "\(rate)×") { [weak currentPlayer] _ in
                    guard let currentPlayer else { return }
                    currentPlayer.defaultRate = rate
                    if currentPlayer.rate != 0 { currentPlayer.rate = rate }
                }
            }
            var menu: [UIMenuElement] = [UIMenu(title: options["speedTitle"] ?? "", children: speeds)]
            if let title = options["coverTitle"] {
                menu.append(UIAction(title: title) { [weak self] _ in self?.finish(action: "cover") })
            }
            controller.navigationItem.rightBarButtonItem = UIBarButtonItem(
                title: nil, image: UIImage(systemName: "ellipsis.circle"), primaryAction: nil, menu: UIMenu(children: menu)
            )
            viewer = controller
        } else {
            let url = lease.url
            guard let image = await Task.detached(priority: .userInitiated, operation: { Self.decode(url) }).value else {
                return false
            }
            viewer = PhotoPresentation(image: UIImage(cgImage: image), options: options) { [weak self] action in
                self?.finish(action: action)
            }
        }
        guard !closing, host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return false }
        viewer.title = lease.url.lastPathComponent
        viewer.navigationItem.leftBarButtonItem = UIBarButtonItem(
            title: options["dismissTitle"], style: .done, target: self, action: #selector(close)
        )
        viewer.navigationItem.leftBarButtonItem?.accessibilityIdentifier = "viewer.close"
        let navigation = UINavigationController(rootViewController: viewer)
        navigation.modalPresentationStyle = .fullScreen
        self.navigation = navigation
        host.present(navigation, animated: true) { [weak self] in
            if options["autoPlay"] != "false" || options["continuing"] == "true" { self?.player?.play() }
        }
        return true
    }

    @objc private func close() {
        finish(action: nil)
    }

    @objc private func skipByTenSeconds(_ gesture: UITapGestureRecognizer) {
        guard let view = gesture.view, let player, let item = player.currentItem else { return }
        let position = player.currentTime().seconds
        let duration = item.duration.seconds
        guard position.isFinite, duration.isFinite else { return }
        let offset: Double = gesture.location(in: view).x < view.bounds.midX ? -10 : 10
        player.seek(to: CMTime(seconds: max(0, min(duration, position + offset)), preferredTimescale: 600))
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var candidate = touch.view
        while let view = candidate {
            if view is UIControl { return false }
            candidate = view.superview
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true
    }

    func closeForSecurity() { finish(action: nil, animated: false) }

    private func finish(action: String?, animated: Bool = true) {
        guard !closing else { return }
        closing = true
        var result: [String: Any] = ["status": "closed"]
        if let action { result["action"] = action }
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
        if let navigation {
            navigation.dismiss(animated: animated) { [self] in onClose(response) }
        } else { onClose(response) }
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

private final class PhotoPresentation: UIViewController, UIScrollViewDelegate, UIGestureRecognizerDelegate {
    private let imageView: UIImageView
    private let scroll = UIScrollView()
    private let options: [String: String]
    private let finish: (String?) -> Void

    init(image: UIImage, options: [String: String], finish: @escaping (String?) -> Void) {
        imageView = UIImageView(image: image)
        self.options = options
        self.finish = finish
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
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
        for direction: UISwipeGestureRecognizer.Direction in [.left, .right, .up, .down] {
            let swipe = UISwipeGestureRecognizer(target: self, action: #selector(swiped(_:)))
            swipe.direction = direction
            swipe.delegate = self
            scroll.panGestureRecognizer.require(toFail: swipe)
            view.addGestureRecognizer(swipe)
        }
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        view.addGestureRecognizer(tap)
        let longPress = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
        view.addGestureRecognizer(longPress)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        scroll.zoomScale <= 1.01
    }

    @objc private func swiped(_ gesture: UISwipeGestureRecognizer) {
        guard scroll.zoomScale <= 1.01 else { return }
        switch gesture.direction {
        case .left where options["next"] == "true": finish("next")
        case .right where options["previous"] == "true": finish("previous")
        case .up: navigationController?.setNavigationBarHidden(true, animated: true)
        case .down:
            if navigationController?.isNavigationBarHidden == true {
                navigationController?.setNavigationBarHidden(false, animated: true)
            } else {
                finish(nil)
            }
        default: break
        }
    }

    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
        guard scroll.zoomScale <= 1.01, let image = imageView.image else { return }
        let frame = AVMakeRect(aspectRatio: image.size, insideRect: imageView.bounds)
        if !frame.contains(gesture.location(in: imageView)) { finish(nil) }
    }

    @objc private func held(_ gesture: UILongPressGestureRecognizer) {
        guard gesture.state == .began, presentedViewController == nil else { return }
        let menu = UIAlertController(title: title, message: nil, preferredStyle: .alert)
        if let title = options["favoriteTitle"] {
            menu.addAction(UIAlertAction(title: title, style: .default) { [weak self] _ in self?.finish("favorite") })
        }
        if let title = options["coverTitle"] {
            menu.addAction(UIAlertAction(title: title, style: .default) { [weak self] _ in self?.finish("cover") })
        }
        menu.addAction(UIAlertAction(title: options["cancelTitle"], style: .cancel))
        present(menu, animated: true)
    }
}
