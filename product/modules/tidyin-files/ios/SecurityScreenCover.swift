import UIKit

@MainActor
final class SecurityScreenCover {
    private var covers: [ObjectIdentifier: UIView] = [:]
    private var accessibilityHidden: [ObjectIdentifier: Bool] = [:]

    var windows: [UIWindow] {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
            .filter { $0.windowLevel == .normal }
    }
    func cover() {
        for window in windows {
            let id = ObjectIdentifier(window)
            if let existing = covers[id] {
                window.bringSubviewToFront(existing)
                continue
            }
            window.endEditing(true)
            accessibilityHidden[id] = window.accessibilityElementsHidden
            window.accessibilityElementsHidden = true
            let view = UIView(frame: window.bounds)
            view.backgroundColor = .systemBackground
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.isAccessibilityElement = false
            window.addSubview(view)
            covers[id] = view
        }
    }
    func uncover() {
        for (id, view) in covers {
            if let window = view.window { window.accessibilityElementsHidden = accessibilityHidden[id] ?? false }
            view.removeFromSuperview()
        }
        covers.removeAll()
        accessibilityHidden.removeAll()
    }
}
