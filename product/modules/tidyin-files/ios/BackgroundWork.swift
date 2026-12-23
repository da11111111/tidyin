import BackgroundTasks
import UIKit

@MainActor
final class BackgroundWork {
    static let shared = BackgroundWork()
    private var token: String?
    private var legacy: UIBackgroundTaskIdentifier = .invalid
    private var continued: AnyObject?
    private var percent = 0.0
    var onExpire: ((String) -> Void)?

    func begin(kind: String, title: String, subtitle: String) -> String? {
        guard token == nil, ["import", "compress", "extract"].contains(kind),
              UIApplication.shared.applicationState == .active else { return tidyinGaveUp(nil) }
        let id = UUID().uuidString
        token = id
        percent = 0
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), submit(id: id, title: title, subtitle: subtitle) { return id }
        #endif
        legacy = UIApplication.shared.beginBackgroundTask(withName: "tidyin." + kind) { [weak self] in
            Task { @MainActor in self?.expire(id) }
        }
        return id
    }

    #if compiler(>=6.2)
    @available(iOS 26.0, *)
    private func submit(id: String, title: String, subtitle: String) -> Bool {
        let identifier = (Bundle.main.bundleIdentifier ?? "local.tidyin.app") + ".processing." + id
        let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: nil) { [weak self] task in
            Task { @MainActor in
                guard let self, let task = task as? BGContinuedProcessingTask else { return }
                guard self.token == id else { task.setTaskCompleted(success: false); return }
                self.continued = task
                task.progress.totalUnitCount = 1000
                task.progress.completedUnitCount = Int64(self.percent * 10)
                task.expirationHandler = { [weak self] in Task { @MainActor in self?.expire(id) } }
            }
        }
        guard registered else { return tidyinGaveUp(false) }
        let request = BGContinuedProcessingTaskRequest(identifier: identifier, title: title, subtitle: subtitle)
        request.strategy = .fail
        do { try BGTaskScheduler.shared.submit(request); return true }
        catch { tidyinDiagnostic("background", "submit", error); return false }
    }
    #endif

    func progress(_ id: String, _ value: Double) {
        guard token == id, value.isFinite else { return }
        percent = max(percent, min(100, max(0, value)))
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), let task = continued as? BGContinuedProcessingTask {
            task.progress.completedUnitCount = Int64(percent * 10)
        }
        #endif
    }

    private func expire(_ id: String) {
        guard token == id else { return }
        end(id, success: false)
        onExpire?(id)
    }

    func end(_ id: String, success: Bool) {
        guard token == id else { return }
        token = nil
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), let task = continued as? BGContinuedProcessingTask {
            task.expirationHandler = nil
            task.setTaskCompleted(success: success)
        }
        #endif
        continued = nil
        if legacy != .invalid { UIApplication.shared.endBackgroundTask(legacy); legacy = .invalid }
    }
}
