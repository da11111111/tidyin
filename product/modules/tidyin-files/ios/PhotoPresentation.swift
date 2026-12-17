import AVFoundation
import ImageIO
import UIKit

final class PhotoPresentation: UIViewController, UIScrollViewDelegate, UIGestureRecognizerDelegate {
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
    nonisolated static func decode(_ url: URL) -> CGImage? {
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
