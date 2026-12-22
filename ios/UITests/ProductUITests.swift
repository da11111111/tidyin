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
        // A list row has a menu button. A grid card opens the same menu by long press.
        let button = element("library.actions.\(item)", in: app)
        if button.waitForExistence(timeout: 2) {
            button.tap()
        } else {
            let cards = ["library.item.", "library.folder.", "library.media."].map { element($0 + item, in: app) }
            guard let card = cards.first(where: { $0.exists }) else {
                XCTFail("library card \(item)", file: file, line: line)
                return
            }
            card.press(forDuration: 1.0)
        }
        tap("library.context.action.\(action)", in: app, file: file, line: line)
    }
}
