import QuickLook
import UIKit

struct PhotoPreviewDescriptor: Decodable {
    let path: String
    let identity: String?
}

final class PhotoPreviewItem: NSObject, QLPreviewItem {
    let previewItemURL: URL?
    let previewItemTitle: String?
    private let lease: MediaLease?

    init(url: URL, lease: MediaLease?) {
        previewItemURL = url
        previewItemTitle = url.lastPathComponent
        self.lease = lease
    }
}

final class PhotoPresentation: QLPreviewController, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    private let initialLease: MediaLease
    private let photoItems: [PhotoPreviewDescriptor]
    private let initialIndex: Int
    private let leaseFor: (String, String?) -> MediaLease?
    private let options: [String: String]
    private let finish: (String?) -> Void
    private var retainedItems: [Int: PhotoPreviewItem] = [:]
    private var retentionOrder: [Int] = []
    var selectedPhotoIndex: Int {
        photoItems.indices.contains(currentPreviewItemIndex) ? currentPreviewItemIndex : initialIndex
    }

    init(lease: MediaLease, path: String, identity: String?, descriptors: [PhotoPreviewDescriptor],
         selectedIndex: Int, leaseFor: @escaping (String, String?) -> MediaLease?,
         options: [String: String], finish: @escaping (String?) -> Void) {
        let safeDescriptors = descriptors.isEmpty ? [PhotoPreviewDescriptor(path: path, identity: identity)] : descriptors
        initialLease = lease
        photoItems = safeDescriptors
        initialIndex = safeDescriptors.indices.contains(selectedIndex)
            ? selectedIndex
            : (safeDescriptors.firstIndex(where: { $0.path == path }) ?? 0)
        self.leaseFor = leaseFor
        self.options = options
        self.finish = finish
        super.init(nibName: nil, bundle: nil)
        dataSource = self
        delegate = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        currentPreviewItemIndex = initialIndex
        let actions = [
            options["favoriteTitle"].map { title in UIAction(title: title) { [weak self] _ in self?.finish("favorite") } },
            options["coverTitle"].map { title in UIAction(title: title) { [weak self] _ in self?.finish("cover") } },
        ].compactMap { $0 }
        if !actions.isEmpty {
            navigationItem.rightBarButtonItem = UIBarButtonItem(
                title: nil, image: UIImage(systemName: "ellipsis.circle"), primaryAction: nil,
                menu: UIMenu(children: actions)
            )
        }
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { photoItems.count }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem {
        guard photoItems.indices.contains(index) else {
            return PhotoPreviewItem(url: URL(fileURLWithPath: "/__tidyin_unavailable_photo__"), lease: nil)
        }
        if let cached = retainedItems[index] { return cached }
        let descriptor = photoItems[index]
        let lease = index == initialIndex
            ? initialLease
            : leaseFor(descriptor.path, descriptor.identity)
        let url = lease?.url ?? URL(fileURLWithPath: "/__tidyin_unavailable_photo__")
        let item = PhotoPreviewItem(url: url, lease: lease)
        retainedItems[index] = item
        retentionOrder.removeAll(where: { $0 == index })
        retentionOrder.append(index)
        while retentionOrder.count > 5 {
            retainedItems.removeValue(forKey: retentionOrder.removeFirst())
        }
        return item
    }

    func previewControllerDidDismiss(_ controller: QLPreviewController) {
        finish(nil)
    }
}
