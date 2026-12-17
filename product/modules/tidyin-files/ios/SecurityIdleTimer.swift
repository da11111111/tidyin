import Foundation

@MainActor
final class SecurityIdleTimer {
    private var timer: Timer?

    func start(check: @escaping @MainActor () -> Void) {
        stop()
        let next = Timer(timeInterval: 1, repeats: true) { _ in
            MainActor.assumeIsolated { check() }
        }
        timer = next
        RunLoop.main.add(next, forMode: .common)
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }
}
