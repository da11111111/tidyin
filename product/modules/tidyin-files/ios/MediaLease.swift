import Foundation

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
