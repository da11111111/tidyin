import ExpoModulesCore
import UIKit

/// The app stays upright; only the photo and video viewer turns with the device.
enum ViewerOrientation {
    @MainActor static var allowsRotation = false

    @MainActor static func returnUpright(from host: UIViewController?) {
        if #available(iOS 16.0, *) {
            host?.setNeedsUpdateOfSupportedInterfaceOrientations()
            host?.view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait)) { error in
                tidyinDiagnostic("mediaViewer", "orientation", error)
            }
        }
    }
}

public class TidyinOrientationSubscriber: ExpoAppDelegateSubscriber {
    public func application(_ application: UIApplication,
                            supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        MainActor.assumeIsolated { ViewerOrientation.allowsRotation ? .allButUpsideDown : .portrait }
    }
}
