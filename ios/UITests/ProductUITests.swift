import XCTest

class ProductUITestCase: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func waitFor(_ identifier: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(element(identifier, in: app).waitForExistence(timeout: 20), identifier, file: file, line: line)
    }

    func tap(_ identifier: String, in app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let control = element(identifier, in: app)
        XCTAssertTrue(control.waitForExistence(timeout: 15), identifier, file: file, line: line)
        control.tap()
    }

    func element(_ identifier: String, in app: XCUIApplication) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }
}
