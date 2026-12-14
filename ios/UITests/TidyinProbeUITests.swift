import XCTest

final class TidyinProbeUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testLaunchShowsFolderSelectionAndVerification() {
        let app = XCUIApplication()
        app.launch()

        XCTAssertTrue(app.buttons["probe.select-folder"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["probe.verify-folder"].exists)
        XCTAssertTrue(app.buttons["probe.import-fixture"].exists)
    }
}
