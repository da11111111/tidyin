import AVFoundation
import AVKit
import ImageIO
import UIKit

/// A video is something the user chose to watch, so it sounds even with the silent switch on.
/// Photos never ask for this, and leave music from another app playing.
@MainActor
enum ViewerAudio {
    private static var held = false

    static func hold() {
        guard !held else { return }
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
            held = true
        } catch { tidyinDiagnostic("playback", "audioSession", error) }
    }

    /// Gives the sound back, so music that the video stopped can resume.
    static func release() {
        guard held else { return }
        held = false
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setActive(false, options: .notifyOthersOnDeactivation)
            try session.setCategory(.soloAmbient)
        } catch { tidyinDiagnostic("playback", "audioRelease", error) }
    }
}

struct MediaPageDescriptor: Decodable {
    let path: String
    let video: Bool
    let identity: String?
    let resumeMs: Double?
    let favorite: Bool?
    let cover: Bool?
}

/// Pages sideways, but leaves drags on the playback controls to the player.
private final class PagingScrollView: UIScrollView {
    var allowsPaging: ((UIPanGestureRecognizer) -> Bool)?

    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        if gestureRecognizer === panGestureRecognizer {
            let velocity = panGestureRecognizer.velocity(in: self)
            if abs(velocity.y) > abs(velocity.x) || allowsPaging?(panGestureRecognizer) == false { return false }
        }
        return super.gestureRecognizerShouldBegin(gestureRecognizer)
    }
}

/// One horizontally paged viewer. Only the current page and its neighbours are kept.
final class MediaPagerController: UIViewController, UIScrollViewDelegate, UIGestureRecognizerDelegate {
    var onSwipe: ((UISwipeGestureRecognizer.Direction) -> Void)?
    var onTap: (() -> Void)?
    var onAction: ((String) -> Void)?
    var onSave: ((MediaPageDescriptor) -> Void)?

    private let items: [MediaPageDescriptor]
    private var index: Int
    private let initialIndex: Int
    private var initialLease: MediaLease?
    private let leaseFor: (String, String?) -> MediaLease?
    private let options: [String: String]
    private let pager = PagingScrollView()
    private var pages: [Int: MediaPageController] = [:]
    private var playbacks: [Int: [String: Any]] = [:]
    private var rate: Float = 1
    private var immersive = false
    private var started = false
    private var stopped = false
    private var relayouting = false
    private var laidOutSize = CGSize.zero
    private let gap: CGFloat = 10

    init(items: [MediaPageDescriptor], index: Int, initialLease: MediaLease,
         leaseFor: @escaping (String, String?) -> MediaLease?, options: [String: String]) {
        self.items = items
        self.index = index
        self.initialIndex = index
        self.initialLease = initialLease
        self.leaseFor = leaseFor
        self.options = options
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        view.clipsToBounds = true
        pager.isPagingEnabled = true
        pager.showsHorizontalScrollIndicator = false
        pager.showsVerticalScrollIndicator = false
        pager.contentInsetAdjustmentBehavior = .never
        pager.delegate = self
        pager.allowsPaging = { [weak self] pan in
            guard let self else { return true }
            // A zoomed video is dragged around itself; photos hand their edge to the pager on their own.
            if self.items[self.index].video && self.pages[self.index]?.zoomed == true { return false }
            return !self.touchesControls(pan)
        }
        view.addSubview(pager)
        for direction: UISwipeGestureRecognizer.Direction in [.up, .down] {
            let swipe = UISwipeGestureRecognizer(target: self, action: #selector(swiped(_:)))
            swipe.direction = direction
            swipe.delegate = self
            view.addGestureRecognizer(swipe)
        }
        updateChrome()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard view.bounds.size != laidOutSize, view.bounds.width > 0 else { return }
        laidOutSize = view.bounds.size
        relayouting = true
        pager.frame = view.bounds.insetBy(dx: -gap, dy: 0)
        pager.contentSize = CGSize(width: pager.bounds.width * CGFloat(items.count), height: pager.bounds.height)
        for (page, controller) in pages { controller.view.frame = frame(for: page) }
        pager.contentOffset = CGPoint(x: pager.bounds.width * CGFloat(index), y: 0)
        relayouting = false
    }

    private func frame(for page: Int) -> CGRect {
        CGRect(x: pager.bounds.width * CGFloat(page) + gap, y: 0, width: view.bounds.width, height: view.bounds.height)
    }

    var initialFailure: [String: String] { pages[index]?.failure ?? [:] }

    func prepareInitialPage() async -> Bool {
        view.layoutIfNeeded()
        let page = makePage(index)
        guard let lease = initialLease, await page.load(lease: lease) else { return tidyinGaveUp(false) }
        initialLease = nil
        loadNeighbours(around: index)
        return true
    }

    func start() {
        guard !stopped else { return }
        started = true
        pages[index]?.activate(play: options["autoPlay"] != "false" || options["continuing"] == "true")
    }

    func pause() { pages[index]?.pause() }

    var isPlaying: Bool { pages[index]?.isPlaying ?? false }

    func setImmersive(_ value: Bool) {
        immersive = value
        viewIfLoaded?.backgroundColor = value ? .black : .systemBackground
    }

    /// Stops playback and reports the current page and every video that was watched.
    func stop() -> [String: Any] {
        stopped = true
        var result: [String: Any] = ["mediaIndex": index]
        for (page, controller) in pages { record(page, controller) }
        if let current = playbacks[index], items[index].video {
            result.merge(current) { old, _ in old }
        }
        result["playbacks"] = playbacks.map { page, entry in entry.merging(["index": page]) { old, _ in old } }
        for controller in pages.values { controller.discard() }
        return result
    }

    private func record(_ page: Int, _ controller: MediaPageController) {
        if let entry = controller.playback() { playbacks[page] = entry }
    }

    @discardableResult
    private func makePage(_ page: Int) -> MediaPageController {
        if let existing = pages[page] { return existing }
        let descriptor = items[page]
        var resume = descriptor.resumeMs ?? 0
        if let seen = playbacks[page] {
            resume = (seen["completed"] as? Bool) == true ? 0 : seen["positionMs"] as? Double ?? 0
        }
        let controller = MediaPageController(video: descriptor.video, resumeMs: resume, rate: rate)
        controller.messages = options
        controller.onTap = { [weak self] in self?.onTap?() }
        controller.onEnd = { [weak self] in self?.advance(from: page) }
        pages[page] = controller
        addChild(controller)
        controller.view.frame = frame(for: page)
        pager.addSubview(controller.view)
        controller.didMove(toParent: self)
        return controller
    }

    private func loadNeighbours(around center: Int) {
        for (page, controller) in pages where abs(page - center) > 1 && page != index {
            record(page, controller)
            controller.discard()
            controller.willMove(toParent: nil)
            controller.view.removeFromSuperview()
            controller.removeFromParent()
            pages[page] = nil
        }
        for page in [center, center - 1, center + 1] where items.indices.contains(page) && pages[page] == nil {
            let controller = makePage(page)
            let descriptor = items[page]
            let leaseFor = leaseFor
            // Looking the file up on SMB may block, so it stays off the main thread.
            DispatchQueue.global(qos: .userInitiated).async { [weak controller] in
                let lease = leaseFor(descriptor.path, descriptor.identity)
                DispatchQueue.main.async {
                    guard let controller else { return }
                    Task { @MainActor in _ = await controller.load(lease: lease) }
                }
            }
        }
    }

    private func settle(play: Bool) {
        guard !stopped, pager.bounds.width > 0 else { return }
        let target = min(items.count - 1, max(0, Int((pager.contentOffset.x / pager.bounds.width).rounded())))
        guard target != index else { return }
        if let previous = pages[index] {
            previous.pause()
            record(index, previous)
        }
        index = target
        loadNeighbours(around: index)
        pages[index]?.activate(play: play)
        updateChrome()
    }

    private var autoPlay: Bool { options["autoPlay"] != "false" }
    private var advancing = false

    /// Continuous playback moves to the next video, passing over photos.
    private func advance(from page: Int) {
        guard !stopped, page == index, options["continuous"] == "true",
              let next = items.indices.first(where: { $0 > page && items[$0].video }) else { return }
        let offset = CGPoint(x: pager.bounds.width * CGFloat(next), y: 0)
        advancing = true
        if next == page + 1 {
            pager.setContentOffset(offset, animated: true)
        } else {
            pager.contentOffset = offset
            settle(play: true)
            advancing = false
        }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        guard !relayouting, !stopped, started, pager.bounds.width > 0 else { return }
        loadNeighbours(around: min(items.count - 1, max(0, Int((pager.contentOffset.x / pager.bounds.width).rounded()))))
    }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { settle(play: autoPlay) }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
        if !decelerate { settle(play: autoPlay) }
    }

    func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) {
        settle(play: advancing || autoPlay)
        advancing = false
    }

    private func updateChrome() {
        let item = items[index]
        title = (item.path as NSString).lastPathComponent
        var menu: [UIMenuElement] = []
        if item.video {
            let speeds = [Float(0.5), 1, 1.25, 1.5, 2].map { speed in
                UIAction(title: "\(speed)×") { [weak self] _ in
                    guard let self else { return }
                    self.rate = speed
                    for controller in self.pages.values { controller.setRate(speed) }
                }
            }
            menu.append(UIMenu(title: options["speedTitle"] ?? "", children: speeds))
        } else if item.favorite == true, let title = options["favoriteTitle"] {
            menu.append(UIAction(title: title) { [weak self] _ in self?.onAction?("favorite") })
        }
        if item.cover == true, let title = options["coverTitle"] {
            menu.append(UIAction(title: title) { [weak self] _ in self?.onAction?("cover") })
        }
        if let title = options["saveTitle"] {
            menu.append(UIAction(title: title) { [weak self] _ in self?.onSave?(item) })
        }
        navigationItem.rightBarButtonItem = menu.isEmpty ? nil : UIBarButtonItem(
            title: nil, image: UIImage(systemName: "ellipsis.circle"), primaryAction: nil, menu: UIMenu(children: menu)
        )
    }

    private func touchesControls(_ pan: UIPanGestureRecognizer) -> Bool {
        var candidate = view.hitTest(pan.location(in: view), with: nil)
        while let current = candidate {
            if current is UIControl { return true }
            candidate = current.superview
        }
        // The seek bar sits at the bottom of the player and is not always a UIControl.
        return items[index].video && !immersive
            && pan.location(in: view).y > view.bounds.height - view.safeAreaInsets.bottom - 110
    }

    @objc private func swiped(_ gesture: UISwipeGestureRecognizer) { onSwipe?(gesture.direction) }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        pages[index]?.zoomed != true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var candidate = touch.view
        while let current = candidate {
            if current is UIControl { return false }
            candidate = current.superview
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true
    }
}

/// A single photo (zoomable) or video page.
final class MediaPageController: UIViewController, UIScrollViewDelegate, UIGestureRecognizerDelegate {
    var onTap: (() -> Void)?
    var onEnd: (() -> Void)?

    private(set) var failure: [String: String] = [:]
    var messages: [String: String] = [:]
    private let video: Bool
    private let resumeMs: Double
    private var rate: Float
    private var lease: MediaLease?
    private var player: AVPlayer?
    private var didEnd: NSObjectProtocol?
    private var itemStatus: NSKeyValueObservation?
    private var ended = false
    private var watched = false
    private var wantsPlay = false
    private var released = false
    private let zoom = UIScrollView()
    private let imageView = UIImageView()
    private var fittedSize = CGSize.zero
    private weak var videoSurface: UIView?
    private var videoPan: UIPanGestureRecognizer?
    private var videoScale: CGFloat = 1
    private var videoOffset = CGPoint.zero

    init(video: Bool, resumeMs: Double, rate: Float) {
        self.video = video
        self.resumeMs = resumeMs
        self.rate = rate
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    var zoomed: Bool { video ? videoScale > 1.01 : zoom.zoomScale > zoom.minimumZoomScale + 0.01 }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.clipsToBounds = true
        guard !video else { return }
        zoom.frame = view.bounds
        zoom.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        zoom.delegate = self
        zoom.maximumZoomScale = 5
        zoom.showsHorizontalScrollIndicator = false
        zoom.showsVerticalScrollIndicator = false
        zoom.contentInsetAdjustmentBehavior = .never
        imageView.contentMode = .scaleAspectFit
        imageView.accessibilityIgnoresInvertColors = true
        zoom.addSubview(imageView)
        view.addSubview(zoom)
        let double = UITapGestureRecognizer(target: self, action: #selector(zoomTapped(_:)))
        double.numberOfTapsRequired = 2
        let single = UITapGestureRecognizer(target: self, action: #selector(tapped))
        single.require(toFail: double)
        zoom.addGestureRecognizer(double)
        zoom.addGestureRecognizer(single)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard view.bounds.size != fittedSize else { return }
        if video {
            fittedSize = view.bounds.size
            resetVideoZoom()
        } else { fit() }
    }

    func load(lease: MediaLease?) async -> Bool {
        loadViewIfNeeded()
        guard !released, let lease else {
            showFailure()
            return tidyinFailed("playback", released ? "released" : "noLease", false)
        }
        self.lease = lease
        let loaded = video ? await loadVideo(lease) : await loadPhoto(lease)
        if !loaded && !released {
            failure = await Task.detached { MediaProbe.why(lease) }.value
            showFailure()
        }
        return loaded
    }

    private func loadPhoto(_ lease: MediaLease) async -> Bool {
        let image = await Task.detached(priority: .userInitiated) {
            diagnosticOptional("playback", "readSource", { try lease.readableURL() }).flatMap(MediaPageController.decode)
        }.value
        guard !released, let image else { return tidyinGaveUp(false) }
        imageView.image = image
        fit()
        return true
    }

    nonisolated private static func decode(_ url: URL) -> UIImage? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return tidyinGaveUp(nil) }
        let count = CGImageSourceGetCount(source)
        let animated = (CGImageSourceGetType(source) as String?) == "com.compuserve.gif" && count > 1
        let settings: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: animated ? 1024 : 4096,
        ]
        func frame(_ index: Int) -> UIImage? {
            CGImageSourceCreateThumbnailAtIndex(source, index, settings as CFDictionary).map { UIImage(cgImage: $0) }
        }
        guard animated else { return frame(0) }
        var frames: [UIImage] = []
        var duration = 0.0
        for index in 0..<min(count, 120) {
            guard let next = frame(index) else { continue }
            frames.append(next)
            let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any]
            let gif = properties?[kCGImagePropertyGIFDictionary] as? [CFString: Any]
            duration += max(0.02, gif?[kCGImagePropertyGIFUnclampedDelayTime] as? Double ?? 0.1)
        }
        return UIImage.animatedImage(with: frames, duration: duration)
    }

    private func fit() {
        fittedSize = view.bounds.size
        zoom.zoomScale = 1
        guard let size = imageView.image?.size, size.width > 0, size.height > 0, fittedSize.width > 0 else { return }
        let scale = min(fittedSize.width / size.width, fittedSize.height / size.height)
        imageView.frame = CGRect(x: 0, y: 0, width: size.width * scale, height: size.height * scale)
        zoom.contentSize = imageView.frame.size
        center()
    }

    private func center() {
        let horizontal = max(0, (zoom.bounds.width - zoom.contentSize.width) / 2)
        let vertical = max(0, (zoom.bounds.height - zoom.contentSize.height) / 2)
        zoom.contentInset = UIEdgeInsets(top: vertical, left: horizontal, bottom: vertical, right: horizontal)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }
    func scrollViewDidZoom(_ scrollView: UIScrollView) { center() }

    @objc private func zoomTapped(_ gesture: UITapGestureRecognizer) {
        if zoomed {
            zoom.setZoomScale(1, animated: true)
        } else {
            let point = gesture.location(in: imageView)
            let size = CGSize(width: zoom.bounds.width / 2.5, height: zoom.bounds.height / 2.5)
            zoom.zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2,
                                 width: size.width, height: size.height), animated: true)
        }
    }

    @objc private func tapped() { onTap?() }

    private func loadVideo(_ lease: MediaLease) async -> Bool {
        let asset = lease.asset()
        do {
            guard try await asset.load(.isPlayable) else {
                await Task.detached { MediaProbe.report("openMedia", lease: lease) }.value
                return false
            }
        } catch {
            tidyinDiagnostic("playback", "isPlayable", error)
            await Task.detached { MediaProbe.report("openMedia", lease: lease) }.value
            return false
        }
        guard !released else { return tidyinGaveUp(false) }
        let item = AVPlayerItem(asset: asset)
        // A video can also fail after it was judged playable, such as when a share stops answering.
        itemStatus = item.observe(\.status) { item, _ in
            guard item.status == .failed, let error = item.error else { return }
            tidyinDiagnostic("playback", "itemFailed", error)
            DispatchQueue.global(qos: .utility).async { MediaProbe.report("playback", lease: lease) }
        }
        let player = AVPlayer(playerItem: item)
        player.defaultRate = rate
        if resumeMs.isFinite && resumeMs > 0 {
            let duration: Double
            do { duration = try await asset.load(.duration).seconds }
            catch { tidyinDiagnostic("playback", "duration", error); duration = 0 }
            let seconds = resumeMs / 1000
            if duration.isFinite && seconds < duration {
                let _: Bool = await player.seek(to: CMTime(seconds: seconds, preferredTimescale: 600))
            }
        }
        guard !released else { return tidyinGaveUp(false) }
        let controller = AVPlayerViewController()
        controller.player = player
        controller.allowsPictureInPicturePlayback = false
        controller.entersFullScreenWhenPlaybackBegins = false
        controller.exitsFullScreenWhenPlaybackEnds = false
        addChild(controller)
        controller.view.frame = view.bounds
        controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(controller.view)
        controller.didMove(toParent: self)
        let seek = UITapGestureRecognizer(target: self, action: #selector(skipByTenSeconds(_:)))
        seek.numberOfTapsRequired = 2
        seek.cancelsTouchesInView = false
        seek.delegate = self
        controller.view.addGestureRecognizer(seek)
        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinchedVideo(_:)))
        let pan = UIPanGestureRecognizer(target: self, action: #selector(pannedVideo(_:)))
        for gesture in [pinch, pan] {
            gesture.cancelsTouchesInView = false
            gesture.delegate = self
            controller.view.addGestureRecognizer(gesture)
        }
        videoPan = pan
        didEnd = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                guard let self, !self.released else { return }
                self.ended = true
                self.onEnd?()
            }
        }
        self.player = player
        if wantsPlay { player.play() }
        return true
    }

    private func showFailure() {
        let icon = UIImageView(image: UIImage(systemName: "exclamationmark.triangle"))
        icon.tintColor = .secondaryLabel
        icon.center = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
        icon.autoresizingMask = [.flexibleTopMargin, .flexibleBottomMargin, .flexibleLeftMargin, .flexibleRightMargin]
        view.addSubview(icon)
        let key = failure["reason"] == "unsupported" ? "unsupportedMessage" : "unreadableMessage"
        guard let message = messages[key], !message.isEmpty else { return }
        let label = UILabel(frame: CGRect(x: 24, y: view.bounds.midY + 28, width: view.bounds.width - 48, height: 80))
        label.text = failure["detail"].map { "\(message) (\($0))" } ?? message
        label.numberOfLines = 0
        label.textAlignment = .center
        label.textColor = .secondaryLabel
        label.autoresizingMask = [.flexibleWidth, .flexibleTopMargin, .flexibleBottomMargin]
        view.addSubview(label)
    }

    func activate(play: Bool) {
        if video { ViewerAudio.hold() }
        watched = true
        wantsPlay = play
        guard play, let player else { return }
        if ended {
            ended = false
            player.seek(to: .zero)
        }
        player.play()
    }

    var isPlaying: Bool { player.map { $0.timeControlStatus != .paused } ?? false }

    func pause() {
        wantsPlay = false
        player?.pause()
    }

    func setRate(_ value: Float) {
        rate = value
        guard let player else { return }
        player.defaultRate = value
        if player.rate != 0 { player.rate = value }
    }

    /// The position to keep, only for a video the user was actually shown.
    func playback() -> [String: Any]? {
        guard watched, let player, let item = player.currentItem, item.status == .readyToPlay else { return nil }
        let position = player.currentTime().seconds
        let duration = item.duration.seconds
        guard position.isFinite, position >= 0 else { return nil }
        var entry: [String: Any] = ["positionMs": position * 1000]
        if duration.isFinite && duration >= 0 { entry["durationMs"] = duration * 1000 }
        entry["completed"] = ended && duration.isFinite && position >= max(0, duration - 0.5)
        return entry
    }

    func discard() {
        released = true
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        player = nil
        if let didEnd { NotificationCenter.default.removeObserver(didEnd) }
        didEnd = nil
        imageView.image = nil
        lease = nil
    }

    // The player has no zoom of its own. Only the picture is scaled, so the controls stay as they are.
    @objc private func pinchedVideo(_ gesture: UIPinchGestureRecognizer) {
        guard let view = gesture.view else { return }
        if videoSurface == nil { videoSurface = Self.playerSurface(in: view) }
        guard videoSurface != nil else {
            if gesture.state == .began { DiagnosticStore.shared.append("playback", "videoZoom", "unavailable", nil) }
            return
        }
        guard gesture.state == .began || gesture.state == .changed else { return }
        let next = min(5, max(1, videoScale * gesture.scale))
        let point = gesture.location(in: view)
        let finger = CGPoint(x: point.x - view.bounds.midX, y: point.y - view.bounds.midY)
        // Keeps what is under the fingers where it is.
        let change = next / videoScale
        videoOffset = CGPoint(x: finger.x - (finger.x - videoOffset.x) * change,
                              y: finger.y - (finger.y - videoOffset.y) * change)
        videoScale = next
        gesture.scale = 1
        applyVideoZoom()
    }

    @objc private func pannedVideo(_ gesture: UIPanGestureRecognizer) {
        let moved = gesture.translation(in: gesture.view)
        gesture.setTranslation(.zero, in: gesture.view)
        videoOffset = CGPoint(x: videoOffset.x + moved.x, y: videoOffset.y + moved.y)
        applyVideoZoom()
    }

    private func applyVideoZoom() {
        guard let surface = videoSurface, let layer = surface.layer as? AVPlayerLayer else { return }
        let picture = layer.videoRect.size
        let horizontal = max(0, (picture.width * videoScale - surface.bounds.width) / 2)
        let vertical = max(0, (picture.height * videoScale - surface.bounds.height) / 2)
        videoOffset = CGPoint(x: min(horizontal, max(-horizontal, videoOffset.x)),
                              y: min(vertical, max(-vertical, videoOffset.y)))
        surface.transform = CGAffineTransform(translationX: videoOffset.x, y: videoOffset.y)
            .scaledBy(x: videoScale, y: videoScale)
        surface.superview?.clipsToBounds = true
    }

    private func resetVideoZoom() {
        videoScale = 1
        videoOffset = .zero
        videoSurface?.transform = .identity
    }

    private static func playerSurface(in view: UIView) -> UIView? {
        if view.layer is AVPlayerLayer { return view }
        for child in view.subviews { if let found = playerSurface(in: child) { return found } }
        return nil
    }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        gestureRecognizer !== videoPan || zoomed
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
        while let current = candidate {
            if current is UIControl { return false }
            candidate = current.superview
        }
        // Dragging the seek bar at the bottom must not also drag the picture.
        if gestureRecognizer === videoPan, let view = gestureRecognizer.view {
            return touch.location(in: view).y <= view.bounds.height - view.safeAreaInsets.bottom - 110
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        true
    }
}
