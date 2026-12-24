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

    func tapContextAction(_ action: String, for item: String, in app: XCUIApplication,
                          file: StaticString = #filePath, line: UInt = #line) {
        // A grid card opens its menu by long press.
        // Waits for whichever of the three it is at once: just after a launch the list can take
        // longer to appear than a short wait for each in turn.
        let identifiers = ["library.item.", "library.folder.", "library.media."].map { $0 + item }
        let card = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier IN %@", identifiers)).firstMatch
        guard card.waitForExistence(timeout: 20) else {
            XCTFail("library card \(item)", file: file, line: line)
            return
        }
        card.press(forDuration: 1.0)
        tap("library.context.action.\(action)", in: app, file: file, line: line)
    }
}
