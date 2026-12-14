import XCTest

final class ProductUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testFourTabsAndThemePersistsAcrossLaunches() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launch()
        waitFor("screen.library", in: app)

        tap("tab.favorites", in: app)
        waitFor("screen.favorites", in: app)
        tap("tab.history", in: app)
        waitFor("screen.history", in: app)
        tap("tab.settings", in: app)
        waitFor("screen.settings", in: app)
        waitFor("theme.option.system.selected", in: app)

        tap("theme.option.dark", in: app)
        waitFor("theme.option.dark.selected", in: app)
        app.terminate()
        app.launch()
        waitFor("screen.library", in: app)
        tap("tab.settings", in: app)
        waitFor("theme.option.dark.selected", in: app)

        tap("theme.option.light", in: app)
        waitFor("theme.option.light.selected", in: app)
        tap("theme.option.system", in: app)
        waitFor("theme.option.system.selected", in: app)
    }

    private func waitFor(_ identifier: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element(identifier, in: app).waitForExistence(timeout: 20), identifier, file: file, line: line)
    }

    private func tap(_ identifier: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let control = element(identifier, in: app)
        XCTAssertTrue(control.waitForExistence(timeout: 15), identifier, file: file, line: line)
        control.tap()
    }

    private func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }
}
