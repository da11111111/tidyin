import XCTest

/// Pictures of the main screens, to judge the layout on a device we do not have. Run only when asked for.
final class ProductScreenshotUITests: ProductUITestCase {
    private func capture(_ name: String, in app: XCUIApplication) {
        // Thumbnails and transitions finish after the screen's identifier has appeared.
        Thread.sleep(forTimeInterval: 2)
        let picture = XCTAttachment(screenshot: app.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }

    private func launch() -> XCUIApplication {
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launchEnvironment["TIDYIN_SIMULATOR_SAMPLE_PHOTOS"] = "1"
        app.launch()
        waitFor("library.folder.tidyin-gallery", in: app)
        return app
    }

    func testCapturesTheLibraryAndItsPanels() {
        let app = launch()
        capture("01-library", in: app)
        XCUIDevice.shared.orientation = .landscapeLeft
        capture("02-library-landscape", in: app)
        XCUIDevice.shared.orientation = .portrait
        tap("library.layout", in: app)
        capture("03-layout-menu", in: app)
        tap("library.grid.3", in: app)
        capture("04-library-grid", in: app)
        tapContextAction("move", for: "tidyin-existing.txt", in: app)
        waitFor("library.move-here", in: app)
        capture("05-move", in: app)
    }

    func testCapturesTheLongPressMenu() {
        let app = launch()
        element("library.folder.tidyin-gallery", in: app).press(forDuration: 1.0)
        waitFor("library.context.action.rename", in: app)
        capture("06-long-press", in: app)
    }

    func testCapturesAFolderAndTheOtherTabs() {
        let app = launch()
        tap("library.folder.tidyin-gallery", in: app)
        waitFor("library.folder.tidyin-subfolder", in: app)
        capture("07-folder", in: app)
        for (tab, screen) in [("tab.favorites", "screen.favorites"), ("tab.history", "screen.history"),
                              ("tab.settings", "screen.settings")] {
            tap(tab, in: app)
            waitFor(screen, in: app)
            capture("08-\(screen)", in: app)
        }
    }
}
