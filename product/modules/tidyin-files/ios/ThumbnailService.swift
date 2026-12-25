import Foundation

/// One picture to show: where its file is, and which version of the file it is of.
struct ThumbnailSource {
    let scope: String
    let path: String
    let identity: String
    let video: Bool
    let timeMs: Double

    func key(modified: Double, size: Double) -> String {
        [scope, path, identity, String(video), String(timeMs), String(modified), String(size)]
            .map { "\($0.utf8.count):\($0)" }.joined()
    }

    static func durationKey(identity: String, modified: Double, size: Double) -> String {
        [identity, String(modified), String(size)].joined(separator: "|")
    }
}

/// Answers at once with what is already made, and makes the rest beside it, so a
/// picture that exists never waits for one that is being made.
final class ThumbnailService {
    typealias Finish = (Any?) -> Void

    /// The store and everything remembered here are touched only on this queue.
    /// Nothing that reads a source file may run on it.
    let queue = DispatchQueue(label: "tidyin.thumbnails", qos: .utility)
    let store = ThumbnailStore()
    private let making: OperationQueue = {
        let making = OperationQueue()
        making.name = "tidyin.thumbnails.making"
        making.qualityOfService = .utility
        making.maxConcurrentOperationCount = 2
        return making
    }()
    private var shownScope: String?
    private var jobs: [String: Job] = [:]
    private var timingsLeft = 300

    private final class Job {
        let scope: String
        let path: String
        var stale = false
        var waiting: [Finish]
        init(scope: String, path: String, finish: @escaping Finish) {
            self.scope = scope
            self.path = path
            waiting = [finish]
        }
    }

    // MARK: Forgetting

    func show(scope: String) {
        queue.async { [self] in shownScope = scope }
    }

    func invalidate(scope: String, path: String) {
        queue.async { [self] in forget(scope: scope, path: path) }
    }

    func invalidateShownScope() {
        queue.async { [self] in
            if let shownScope { forget(scope: shownScope, path: "") }
            shownScope = nil
        }
    }

    /// What is being made for a file that moved or went away must not be kept after it.
    private func forget(scope: String, path: String) {
        for job in jobs.values where job.scope == scope
            && (path.isEmpty || job.path == path || job.path.hasPrefix(path + "/")) { job.stale = true }
        store.invalidate(scope: scope, path: path)
    }

    // MARK: Answering, on `queue`

    /// The picture made before for this version of the file; the file itself is not read.
    func saved(_ source: ThumbnailSource, revision: [String: Double]?, from bookmark: FolderBookmark) -> String? {
        guard usable(source.scope, source.path, source.identity, bookmark) else { return nil }
        return cached(source, revision: revision)
    }

    func thumbnail(_ source: ThumbnailSource, revision: [String: Double]?, from bookmark: FolderBookmark,
                   lease: @escaping () -> MediaLease?, finish: @escaping Finish) {
        guard usable(source.scope, source.path, source.identity, bookmark) else { return finish(nil) }
        if let hit = cached(source, revision: revision) { return finish(hit) }
        let id = "picture|" + source.key(modified: revision?["modifiedAt"] ?? -1, size: revision?["sizeBytes"] ?? -1)
        make(id, scope: source.scope, path: source.path, finish: finish) { [self] in picture(source, lease: lease) }
    }

    func duration(scope: String, path: String, identity: String, revision: [String: Double],
                  from bookmark: FolderBookmark, lease: @escaping () -> MediaLease?, finish: @escaping Finish) {
        guard usable(scope, path, identity, bookmark) else { return finish(nil) }
        let key = ThumbnailSource.durationKey(identity: identity, modified: revision["modifiedAt"] ?? -1,
                                              size: revision["sizeBytes"] ?? -1)
        do {
            if let hit = try store.cachedDuration(scope: scope, path: path, key: key) { return finish(hit) }
        } catch { tidyinDiagnostic("thumbnail", "durationLookup", error) }
        make("duration|\(scope)|\(path)|\(key)", scope: scope, path: path, finish: finish) { [self] in
            guard let milliseconds = lease().flatMap({ ThumbnailStore.duration(of: $0.asset()) }) else { return { nil } }
            return { [self] in
                keepDuration(milliseconds, scope: scope, path: path, key: key)
                return milliseconds
            }
        }
    }

    /// Made from the file for the person's own cover, so nothing is kept here.
    func cover(video: Bool, timeMs: Double, lease: @escaping () -> MediaLease?, finish: @escaping Finish) {
        making.addOperation {
            finish(lease().flatMap { ThumbnailStore.render(lease: $0, video: video, timeMs: timeMs) }?
                .data.base64EncodedString())
        }
    }

    private func usable(_ scope: String, _ path: String, _ identity: String, _ bookmark: FolderBookmark) -> Bool {
        guard !identity.isEmpty, (try? RelativeFileAddress(path)) != nil else { return tidyinGaveUp(false) }
        guard let active = diagnosticOptional("thumbnail", "activeRoot", { try bookmark.activeRootID() }) ?? nil else {
            forget(scope: scope, path: "")
            if shownScope == scope { shownScope = nil }
            return false
        }
        guard active == scope else { return tidyinGaveUp(false) }
        shownScope = scope
        return true
    }

    private func cached(_ source: ThumbnailSource, revision: [String: Double]?) -> String? {
        guard let modified = revision?["modifiedAt"], let size = revision?["sizeBytes"] else { return nil }
        do {
            return try store.cachedThumbnail(scope: source.scope, path: source.path,
                                             key: source.key(modified: modified, size: size))?.absoluteString
        } catch {
            tidyinDiagnostic("thumbnail", "cacheLookup", error)
            return nil
        }
    }

    // MARK: Making

    /// Runs `work` beside the queue. What it returns is called on the queue to keep the result.
    /// The same request made meanwhile waits for the same work.
    private func make(_ id: String, scope: String, path: String, finish: @escaping Finish,
                      _ work: @escaping () -> () -> Any?) {
        if let job = jobs[id] {
            job.waiting.append(finish)
            return
        }
        let job = Job(scope: scope, path: path, finish: finish)
        jobs[id] = job
        making.addOperation { [self] in
            let keep = work()
            queue.async { [self] in
                jobs[id] = nil
                let result = job.stale ? nil : keep()
                for finish in job.waiting { finish(result) }
            }
        }
    }

    private func picture(_ source: ThumbnailSource, lease: () -> MediaLease?) -> () -> Any? {
        let began = DispatchTime.now()
        guard let lease = lease() else { return { nil } }
        let actual = lease.revision()
        let modified = actual?.modified ?? -1
        let size = Double(actual?.size ?? -1)
        let key = source.key(modified: modified, size: size)
        let opened = DispatchTime.now()
        // The listing may have held an older date than the file, or none.
        let (hit, quality) = queue.sync { () -> (URL?, CGFloat) in
            let hit = diagnosticOptional("thumbnail", "cacheLookup") {
                try store.cachedThumbnail(scope: source.scope, path: source.path, key: key)
            } ?? nil
            return (hit, store.quality)
        }
        if let hit { return { hit.absoluteString } }
        let rendered = ThumbnailStore.render(lease: lease, video: source.video, timeMs: source.timeMs, quality: quality)
        let done = DispatchTime.now()
        guard let rendered else { return { nil } }
        return { [self] in
            report(video: source.video, remote: lease.remote != nil, began: began, opened: opened, done: done)
            // The file was open for the picture, so its length needs no second opening.
            if let milliseconds = rendered.durationMs {
                keepDuration(milliseconds, scope: source.scope, path: source.path,
                             key: ThumbnailSource.durationKey(identity: source.identity, modified: modified, size: size))
            }
            do {
                return try store.save(rendered.data, scope: source.scope, path: source.path, key: key,
                                      quality: quality)?.absoluteString
            } catch {
                tidyinDiagnostic("thumbnail", "generate", error)
                return nil
            }
        }
    }

    private func keepDuration(_ milliseconds: Double, scope: String, path: String, key: String) {
        do { try store.saveDuration(milliseconds, scope: scope, path: path, key: key) }
        catch { tidyinDiagnostic("thumbnail", "duration", error) }
    }

    /// How long opening and drawing took, so that slowness can be told apart later. No name is recorded.
    private func report(video: Bool, remote: Bool, began: DispatchTime, opened: DispatchTime, done: DispatchTime) {
        guard timingsLeft > 0 else { return }
        timingsLeft -= 1
        func milliseconds(_ from: DispatchTime, _ to: DispatchTime) -> Int {
            Int((to.uptimeNanoseconds - from.uptimeNanoseconds) / 1_000_000)
        }
        DiagnosticStore.shared.append("thumbnail", "made", (video ? "video" : "photo") + (remote ? "Share" : "Device"), nil,
            elapsedMs: milliseconds(began, done), value: "open\(milliseconds(began, opened))draw\(milliseconds(opened, done))")
    }
}
