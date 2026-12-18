import AVKit
import UIKit

extension MediaPresentation: UIGestureRecognizerDelegate {
    func makeVideoViewer(resumeMs: Double, options: [String: String]) async -> UIViewController? {
    let asset = AVURLAsset(url: lease.url)
    do {
        guard try await asset.load(.isPlayable) else { return nil }
    } catch {
        tidyinDiagnostic("playback", "isPlayable", error)
        return nil
    }
    let item = AVPlayerItem(asset: asset)
    let currentPlayer = AVPlayer(playerItem: item)
    let controller = AVPlayerViewController()
    controller.player = currentPlayer
    controller.allowsPictureInPicturePlayback = false
    controller.entersFullScreenWhenPlaybackBegins = false
    controller.exitsFullScreenWhenPlaybackEnds = false
    player = currentPlayer
    controller.loadViewIfNeeded()
    let seek = UITapGestureRecognizer(target: self, action: #selector(skipByTenSeconds(_:)))
    seek.numberOfTapsRequired = 2
    seek.cancelsTouchesInView = false
    seek.delegate = self
    controller.view.addGestureRecognizer(seek)
    for direction: UISwipeGestureRecognizer.Direction in [.left, .right, .up, .down] {
        let swipe = UISwipeGestureRecognizer(target: self, action: #selector(swipedVideo(_:)))
        swipe.direction = direction
        swipe.delegate = self
        controller.view.addGestureRecognizer(swipe)
    }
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
        let duration: Double
        do { duration = try await asset.load(.duration).seconds }
        catch { tidyinDiagnostic("playback", "duration", error); duration = 0 }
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
    return controller
    }

    @objc private func skipByTenSeconds(_ gesture: UITapGestureRecognizer) {
        guard let view = gesture.view, let player, let item = player.currentItem else { return }
        let position = player.currentTime().seconds
        let duration = item.duration.seconds
        guard position.isFinite, duration.isFinite else { return }
        let offset: Double = gesture.location(in: view).x < view.bounds.midX ? -10 : 10
        player.seek(to: CMTime(seconds: max(0, min(duration, position + offset)), preferredTimescale: 600))
    }

    @objc private func swipedVideo(_ gesture: UISwipeGestureRecognizer) {
        handleSwipe(gesture.direction)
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

}
