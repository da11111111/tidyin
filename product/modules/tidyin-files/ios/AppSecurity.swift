import LocalAuthentication
import UIKit

@MainActor
final class AppSecurity {
    static let shared = AppSecurity()
    private let vault = PinVault.shared
    private var observers: [NSObjectProtocol] = []
    private var enabled = false
    private var biometric = false
    private var recoveryRequired = false
    private var locked = true
    private var started = false
    private var lockScreenReady = false
    private var backgroundGeneration = 0
    private var idleSeconds = 300.0
    private var lastActivity: Double?
    private let screenCover = SecurityScreenCover()
    private let idleMonitor = SecurityIdleTimer()
    var onLock: (() -> Void)?
    /// Set by the open viewer: watching a video is using the app.
    var viewerPlaying: (() -> Bool)?

    private func observe() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UIApplication.willResignActiveNotification,
                                            object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.screenCover.cover() }
        })
        observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification,
                                            object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.backgroundGeneration += 1
                if self.enabled {
                    self.locked = true
                    self.lockScreenReady = false
                    self.idleMonitor.stop()
                    self.onLock?()
                }
            }
        })
        observers.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification,
                                            object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                if !self.locked || self.lockScreenReady { self.screenCover.uncover() }
            }
        })
    }
    private func startIdleTimer() {
        idleMonitor.stop()
        guard enabled, !locked else { return }
        idleMonitor.start { [weak self] in self?.checkIdle() }
    }
    private func lockNow() {
        guard enabled, !locked else { return }
        screenCover.cover()
        locked = true
        lockScreenReady = false
        idleMonitor.stop()
        onLock?()
    }
    private func checkIdle() {
        guard enabled, !locked, idleSeconds > 0, UIApplication.shared.applicationState == .active else { return }
        if viewerPlaying?() == true { lastActivity = TrashPurge.continuousClockMs(); return }
        guard let now = TrashPurge.continuousClockMs(), let lastActivity, now >= lastActivity else {
            lockNow(); return
        }
        if now - lastActivity >= idleSeconds * 1000 { lockNow() }
    }
    func activity() {
        checkIdle()
        if !locked { lastActivity = TrashPurge.continuousClockMs() }
    }
    private func biometricAvailable() -> Bool {
        let context = LAContext()
        return context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    }
    func state() -> [String: Any] {
        ["enabled": enabled, "locked": locked, "biometric": biometric, "biometricAvailable": biometricAvailable(),
         "recoveryRequired": recoveryRequired, "idleSeconds": idleSeconds]
    }
    var canPresentContent: Bool { started && !locked }
    func start() async throws -> [String: Any] {
        if started { return state() }
        observe()
        let vault = self.vault
        let current = try await vault.perform { try vault.state() }
        let expected = UserDefaults.standard.bool(forKey: "tidyin.appLockExpected")
        recoveryRequired = expected && !current.enabled
        enabled = current.enabled || recoveryRequired
        if current.enabled { UserDefaults.standard.set(true, forKey: "tidyin.appLockExpected") }
        biometric = current.biometric
        idleSeconds = current.idleSeconds
        locked = enabled
        started = true
        lastActivity = TrashPurge.continuousClockMs()
        if !locked && UIApplication.shared.applicationState == .active { screenCover.uncover() }
        return state()
    }
    func screenReady() async -> Bool {
        guard locked else { return tidyinGaveUp(true) }
        for window in screenCover.windows where window.rootViewController?.presentedViewController != nil {
            window.rootViewController?.dismiss(animated: false)
        }
        for _ in 0..<30 {
            if screenCover.windows.allSatisfy({ $0.rootViewController?.presentedViewController == nil }) {
                lockScreenReady = true
                if UIApplication.shared.applicationState == .active { screenCover.uncover() }
                return true
            }
            do { try await Task.sleep(nanoseconds: 100_000_000) }
            catch is CancellationError { return false }
            catch { tidyinDiagnostic("security", "screenReady", error); return false }
        }
        return false
    }
    private func finishUnlock(generation: Int) -> String {
        guard generation == backgroundGeneration, UIApplication.shared.applicationState == .active else { return tidyinGaveUp("cancelled") }
        locked = false
        lastActivity = TrashPurge.continuousClockMs()
        startIdleTimer()
        lockScreenReady = false
        screenCover.uncover()
        return "ok"
    }
    func unlockPin(_ pin: String) async -> String {
        guard started, enabled, locked else { return tidyinGaveUp("unavailable") }
        let generation = backgroundGeneration
        let vault = self.vault
        do {
            let result = try await vault.perform { try vault.check(pin) }
            return result == .ok ? finishUnlock(generation: generation) : result.rawValue
        } catch { tidyinDiagnostic("security", "unlockPin", error); return "unavailable" }
    }
    func unlockBiometric(_ reason: String) async -> String {
        guard started, enabled, locked, biometric else { return tidyinGaveUp("unavailable") }
        let generation = backgroundGeneration
        let context = LAContext()
        context.localizedFallbackTitle = ""
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return tidyinGaveUp("unavailable") }
        do {
            guard try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) else {
                return tidyinGaveUp("invalid")
            }
            // The system prompt can finish just before the application becomes active.
            for _ in 0..<30 where UIApplication.shared.applicationState == .inactive {
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            return finishUnlock(generation: generation)
        } catch let error as LAError {
            if [.userCancel, .systemCancel, .appCancel, .userFallback].contains(error.code) { return "cancelled" }
            tidyinDiagnostic("security", "biometric", error)
            return "unavailable"
        } catch { tidyinDiagnostic("security", "biometric", error); return "unavailable" }
    }
    func createPin(_ pin: String) async -> String {
        guard started, !enabled, !locked, UIApplication.shared.applicationState == .active else { return tidyinGaveUp("unavailable") }
        let generation = backgroundGeneration
        let vault = self.vault
        do {
            let result = try await vault.perform { try vault.create(pin) }
            if result == .ok {
                UserDefaults.standard.set(true, forKey: "tidyin.appLockExpected")
                enabled = true
                lastActivity = TrashPurge.continuousClockMs()
                if generation != backgroundGeneration || UIApplication.shared.applicationState != .active {
                    locked = true; lockScreenReady = false; screenCover.cover(); onLock?()
                } else { startIdleTimer() }
            }
            return result.rawValue
        } catch { tidyinDiagnostic("security", "createPin", error); return "unavailable" }
    }
    func changePin(_ current: String, _ next: String) async -> String {
        guard started, enabled, !locked, UIApplication.shared.applicationState == .active else { return tidyinGaveUp("unavailable") }
        let vault = self.vault
        do {
            return try await vault.perform {
                let checked = try vault.check(current)
                return checked == .ok ? try vault.replace(next).rawValue : checked.rawValue
            }
        } catch { tidyinDiagnostic("security", "changePin", error); return "unavailable" }
    }
    func disablePin(_ pin: String) async -> String {
        guard started, enabled, !locked, UIApplication.shared.applicationState == .active else { return tidyinGaveUp("unavailable") }
        let vault = self.vault
        do {
            let result = try await vault.perform {
                let checked = try vault.check(pin)
                if checked == .ok { try vault.remove() }
                return checked
            }
            if result == .ok {
                UserDefaults.standard.set(false, forKey: "tidyin.appLockExpected")
                enabled = false; biometric = false; locked = false; screenCover.uncover()
                idleMonitor.stop()
            }
            return result.rawValue
        } catch { tidyinDiagnostic("security", "disablePin", error); return "unavailable" }
    }
    func recover(_ reason: String) async -> String {
        guard started, recoveryRequired, locked else { return tidyinGaveUp("unavailable") }
        let generation = backgroundGeneration
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return tidyinGaveUp("unavailable") }
        do {
            guard try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) else { return tidyinGaveUp("invalid") }
            for _ in 0..<30 where UIApplication.shared.applicationState == .inactive {
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            guard generation == backgroundGeneration, UIApplication.shared.applicationState == .active else { return tidyinGaveUp("cancelled") }
            let vault = self.vault
            let exists = try await vault.perform { try vault.state().enabled }
            guard !exists, generation == backgroundGeneration,
                  UIApplication.shared.applicationState == .active else { return tidyinGaveUp("unavailable") }
            UserDefaults.standard.set(false, forKey: "tidyin.appLockExpected")
            recoveryRequired = false; enabled = false; biometric = false; locked = false
            lockScreenReady = false; screenCover.uncover()
            return "ok"
        } catch let error as LAError {
            if [.userCancel, .systemCancel, .appCancel, .userFallback].contains(error.code) { return "cancelled" }
            tidyinDiagnostic("security", "recover", error)
            return "unavailable"
        } catch { tidyinDiagnostic("security", "recover", error); return "unavailable" }
    }
    func setBiometric(_ next: Bool, _ pin: String) async -> String {
        guard started, enabled, !locked, UIApplication.shared.applicationState == .active,
              !next || biometricAvailable() else { return tidyinGaveUp("unavailable") }
        let vault = self.vault
        do {
            let result = try await vault.perform {
                let checked = try vault.check(pin)
                if checked == .ok { try vault.setBiometric(next) }
                return checked
            }
            if result == .ok { biometric = next }
            return result.rawValue
        } catch { tidyinDiagnostic("security", "setBiometric", error); return "unavailable" }
    }
    func setIdle(_ seconds: Double, _ pin: String) async -> String {
        guard started, enabled, !locked, UIApplication.shared.applicationState == .active else { return tidyinGaveUp("unavailable") }
        let vault = self.vault
        do {
            let result = try await vault.perform {
                let checked = try vault.check(pin)
                if checked == .ok { try vault.setIdleSeconds(seconds) }
                return checked
            }
            if result == .ok { idleSeconds = seconds; lastActivity = TrashPurge.continuousClockMs() }
            return result.rawValue
        } catch { tidyinDiagnostic("security", "setIdle", error); return "unavailable" }
    }
}
