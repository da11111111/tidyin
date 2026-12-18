import AVKit
import UIKit

@MainActor
private final class ViewerNavigationController: UINavigationController {
    var immersive = false
    var onEscape: (() -> Void)?
    override var childForStatusBarHidden: UIViewController? { nil }
    override var prefersStatusBarHidden: Bool { immersive }
    override func accessibilityPerformEscape() -> Bool {
        onEscape?()
        return true
    }
}

@MainActor
final class MediaPresentation: NSObject {
    let lease: MediaLease
    private let onClose: ([String: Any]) -> Void
    private var navigation: ViewerNavigationController?
    private var fullscreen = false
    private var video = false
    private var viewerOptions: [String: String] = [:]
    var player: AVPlayer?
    var didEnd: NSObjectProtocol?
    var ended = false
    var closing = false

    init(lease: MediaLease, onClose: @escaping ([String: Any]) -> Void) {
        self.lease = lease
        self.onClose = onClose
    }

    func present(from host: UIViewController, video: Bool, resumeMs: Double, options: [String: String]) async -> Bool {
        guard !closing, host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return false }
        self.video = video
        self.fullscreen = options["fullscreen"] == "true"
        self.viewerOptions = options
        let viewer: UIViewController
        if video {
            guard let controller = await makeVideoViewer(resumeMs: resumeMs, options: options) else { return false }
            viewer = controller
        } else {
            let url = lease.url
            guard let image = await Task.detached(priority: .userInitiated, operation: { PhotoPresentation.decode(url) }).value else {
                return false
            }
            viewer = PhotoPresentation(image: UIImage(cgImage: image), options: options,
                swipe: { [weak self] direction in self?.handleSwipe(direction) },
                tap: { [weak self] outside in self?.handlePhotoTap(outside: outside) },
                finish: { [weak self] action in self?.finish(action: action) })
        }
        guard !closing, host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return false }
        viewer.title = lease.url.lastPathComponent
        viewer.navigationItem.leftBarButtonItem = UIBarButtonItem(
            title: options["dismissTitle"], style: .done, target: self, action: #selector(close)
        )
        viewer.navigationItem.leftBarButtonItem?.accessibilityIdentifier = "viewer.close"
        let navigation = ViewerNavigationController(rootViewController: viewer)
        navigation.modalPresentationStyle = .fullScreen
        navigation.immersive = fullscreen
        navigation.onEscape = { [weak self] in self?.handleSwipe(.down) }
        navigation.setNavigationBarHidden(fullscreen, animated: false)
        self.navigation = navigation
        host.present(navigation, animated: true) { [weak self] in
            if options["autoPlay"] != "false" || options["continuing"] == "true" { self?.player?.play() }
        }
        return true
    }

    @objc private func close() {
        finish(action: nil)
    }

    func handleSwipe(_ direction: UISwipeGestureRecognizer.Direction) {
        guard !closing, navigation?.presentedViewController == nil else { return }
        switch direction {
        case .up where !fullscreen:
            setFullscreen(true)
        case .up where fullscreen, .down where fullscreen:
            if video { player?.pause() }
            setFullscreen(false)
        case .down:
            finish(action: nil)
        case .left where viewerOptions["next"] == "true":
            finish(action: "next")
        case .right where viewerOptions["previous"] == "true":
            finish(action: "previous")
        default:
            break
        }
    }

    private func setFullscreen(_ value: Bool) {
        fullscreen = value
        navigation?.immersive = value
        navigation?.setNavigationBarHidden(value, animated: true)
        navigation?.setNeedsStatusBarAppearanceUpdate()
    }

    private func handlePhotoTap(outside: Bool) {
        guard !closing else { return }
        if !fullscreen && outside {
            finish(action: nil)
        }
    }

    func closeForSecurity() { finish(action: nil, animated: false) }

    func finish(action: String?, animated: Bool = true) {
        guard !closing else { return }
        closing = true
        var result: [String: Any] = ["status": "closed", "fullscreen": fullscreen]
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


}
