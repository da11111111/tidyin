import Foundation

@main
struct AdImpressionDayTests {
    static func main() {
        let suite = "tidyin.ad-day-test.\(UUID().uuidString)"
        guard let defaults = UserDefaults(suiteName: suite) else { fatalError("Test defaults unavailable") }
        defer { defaults.removePersistentDomain(forName: suite) }

        let first = "2026-12-18"
        let next = "2026-12-19"
        var day = AdImpressionDay(today: first, defaults: defaults)
        precondition(!day.hasShown(on: first))
        precondition(defaults.object(forKey: AdImpressionDay.key) == nil)

        day.record(on: first)
        precondition(day.hasShown(on: first))
        precondition(defaults.string(forKey: AdImpressionDay.key) == first)
        precondition(!day.hasShown(on: next))
        precondition(defaults.string(forKey: AdImpressionDay.key) == first)
        day.record(on: next)
        precondition(day.hasShown(on: next))
        precondition(defaults.string(forKey: AdImpressionDay.key) == next)
        precondition(AdImpressionDay(today: next, defaults: defaults).hasShown(on: next))

        defaults.removeObject(forKey: AdImpressionDay.key)
        defaults.set([first, next, first], forKey: AdImpressionDay.legacyKey)
        let migrated = AdImpressionDay(today: next, defaults: defaults)
        precondition(migrated.hasShown(on: next))
        precondition(defaults.string(forKey: AdImpressionDay.key) == next)
        precondition(defaults.object(forKey: AdImpressionDay.legacyKey) == nil)
        print("Ad impression day tests passed")
    }
}
