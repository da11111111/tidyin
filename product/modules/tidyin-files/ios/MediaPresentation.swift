import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Notes every touch in the viewer for the idle lock without taking it from anything.
private final class ViewerActivityRecognizer: UIGestureRecognizer {
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        MainActor.assumeIsolated { AppSecurity.shared.activity() }
        state = .failed
    }
}

@MainActor
private final class ViewerNavigationController: UINavigationController {
    var immersive = false
    var onEscape: (() -> Void)?
    override var childForStatusBarHidden: UIViewController? { nil }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .allButUpsideDown }
    override var prefersStatusBarHidden: Bool { immersive }
    override func accessibilityPerformEscape() -> Bool {
        onEscape?()
        return true
    }
}

/// Presents one viewer for photos and videos; moving between them never closes it.
@MainActor
final class MediaPresentation: NSObject {
    private let lease: MediaLease
    private let onClose: ([String: Any]) -> Void
    private let leaseFor: (String, String?) -> MediaLease?
    private let save: PhotoSaver
    private var saving = false
    private var navigation: ViewerNavigationController?
    private var pager: MediaPagerController?
    private var fullscreen = false
    private var closing = false
    /// Why the viewer never appeared, for the screen that asked for it.
    private(set) var failure: [String: String] = [:]

    init(lease: MediaLease, photoLeaseFor: @escaping (String, String?) -> MediaLease?,
         save: @escaping PhotoSaver,
         onClose: @escaping ([String: Any]) -> Void) {
        self.lease = lease
        self.leaseFor = photoLeaseFor
        self.save = save
        self.onClose = onClose
    }

    func present(from host: UIViewController, video: Bool, resumeMs: Double, options: [String: String]) async -> Bool {
        guard !closing, host.viewIfLoaded?.window != nil, host.presentedViewController == nil else {
            tidyinRefusal("openMedia", "hostBusy")
            failure = ["reason": "busy"]
            return false
        }
        fullscreen = options["fullscreen"] == "true"
        var items = options["mediaItems"].flatMap { $0.data(using: .utf8) }
            .flatMap { data in diagnosticOptional("mediaViewer", "decodeItems") {
                try JSONDecoder().decode([MediaPageDescriptor].self, from: data)
            } } ?? []
        var index = Int(options["mediaIndex"] ?? "0") ?? 0
        if !items.indices.contains(index) {
            items = [MediaPageDescriptor(path: options["path"] ?? lease.url.lastPathComponent, video: video,
                                         identity: options["identity"], resumeMs: resumeMs,
                                         favorite: options["favoriteTitle"] != nil, cover: options["coverTitle"] != nil)]
            index = 0
        }
        let pager = MediaPagerController(items: items, index: index, initialLease: lease, leaseFor: leaseFor,
                                         options: options)
        pager.onSwipe = { [weak self] direction in self?.handleSwipe(direction) }
        pager.onTap = { [weak self] in
            guard let self else { return }
            self.setFullscreen(!self.fullscreen)
        }
        pager.onAction = { [weak self] action in self?.finish(action: action) }
        pager.onSave = { [weak self] item in self?.saveToPhotos(item, options: options) }
        pager.loadViewIfNeeded()
        guard await pager.prepareInitialPage() else {
            tidyinRefusal("openMedia", video ? "videoNotPlayable" : "photoNotReadable")
            failure = pager.initialFailure
            return false
        }
        guard !closing, host.viewIfLoaded?.window != nil, host.presentedViewController == nil else {
            tidyinRefusal("openMedia", "hostBusyAfterLoad")
            return false
        }
        pager.navigationItem.leftBarButtonItem = UIBarButtonItem(
            image: UIImage(systemName: "chevron.down"), style: .plain, target: self, action: #selector(close)
        )
        pager.navigationItem.leftBarButtonItem?.accessibilityLabel = options["dismissTitle"]
        pager.navigationItem.leftBarButtonItem?.accessibilityIdentifier = "viewer.close"
        let navigation = ViewerNavigationController(rootViewController: pager)
        navigation.modalPresentationStyle = .fullScreen
        navigation.immersive = fullscreen
        navigation.onEscape = { [weak self] in self?.handleSwipe(.down) }
        navigation.setNavigationBarHidden(fullscreen, animated: false)
        pager.setImmersive(fullscreen)
        self.pager = pager
        self.navigation = navigation
        let touches = ViewerActivityRecognizer(target: nil, action: nil)
        touches.cancelsTouchesInView = false
        touches.delaysTouchesEnded = false
        navigation.view.addGestureRecognizer(touches)
        AppSecurity.shared.viewerPlaying = { [weak pager] in pager?.isPlaying ?? false }
        ViewerOrientation.allowsRotation = true
        host.present(navigation, animated: true) { [weak pager] in pager?.start() }
        return true
    }

    /// Stays in the viewer: the title area says it is working, an alert says how it ended.
    private func saveToPhotos(_ item: MediaPageDescriptor, options: [String: String]) {
        guard !saving, !closing else { return }
        saving = true
        pager?.navigationItem.prompt = options["savingMessage"]
        save(item.path, item.identity, item.video) { [weak self] result in
            Task { @MainActor in
                guard let self else { return }
                self.saving = false
                self.pager?.navigationItem.prompt = nil
                guard !self.closing, let navigation = self.navigation, navigation.presentedViewController == nil,
                      let message = options["saveResult." + result] else { return }
                let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: options["dismissTitle"], style: .default))
                navigation.present(alert, animated: true)
            }
        }
    }

    @objc private func close() {
        finish(action: nil)
    }

    private func handleSwipe(_ direction: UISwipeGestureRecognizer.Direction) {
        guard !closing, navigation?.presentedViewController == nil else { return }
        switch direction {
        case .up where !fullscreen:
            setFullscreen(true)
        case .up where fullscreen, .down where fullscreen:
            pager?.pause()
            setFullscreen(false)
        case .down:
            finish(action: nil)
        default:
            break
        }
    }

    private func setFullscreen(_ value: Bool) {
        fullscreen = value
        navigation?.immersive = value
        navigation?.setNavigationBarHidden(value, animated: true)
        navigation?.setNeedsStatusBarAppearanceUpdate()
        pager?.setImmersive(value)
    }

    func closeForSecurity() { finish(action: nil, animated: false) }

    private func finish(action: String?, animated: Bool = true) {
        guard !closing else { return }
        closing = true
        var result: [String: Any] = pager?.stop() ?? [:]
        result["status"] = "closed"
        result["fullscreen"] = fullscreen
        if let action { result["action"] = action }
        let response = result
        pager?.pause()
        ViewerOrientation.allowsRotation = false
        if let navigation {
            let host = navigation.presentingViewController
            navigation.dismiss(animated: animated) { [self] in
                ViewerAudio.release()
                ViewerOrientation.returnUpright(from: host)
                onClose(response)
            }
        } else { onClose(response) }
    }
}
