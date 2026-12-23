import Foundation

/// Stores only the most recent confirmed impression date.
struct AdImpressionDay {
    static let key = "tidyin.lastAdImpressionDay"
    static let legacyKey = "tidyin.adImpressions"

    private let defaults: UserDefaults
    private var lastDay: String? = nil

    init(today: String, defaults: UserDefaults = .standard) {
        self.defaults = defaults
        if let saved = defaults.string(forKey: Self.key) {
            lastDay = saved
        } else if let legacy = defaults.stringArray(forKey: Self.legacyKey), let last = legacy.last {
            // Preserve today's impression even if the old history was recorded out of order.
            let saved = legacy.contains(today) ? today : last
            lastDay = saved
            defaults.set(saved, forKey: Self.key)
        }
        if defaults.object(forKey: Self.legacyKey) != nil {
            defaults.removeObject(forKey: Self.legacyKey)
        }
    }

    func hasShown(on day: String) -> Bool { lastDay == day }

    /// For trying test ads again on the same day.
    mutating func reset() {
        lastDay = nil
        defaults.removeObject(forKey: Self.key)
    }

    mutating func record(on day: String) {
        guard lastDay != day else { return }
        lastDay = day
        defaults.set(day, forKey: Self.key)
    }
}
