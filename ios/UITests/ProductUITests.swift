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

    func testRenamesAndMovesAGeneratedFileInTheSimulator() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        waitFor("library.item.tidyin-fixture.txt", in: app)
        waitFor("library.item.tidyin-existing.txt", in: app)
        renameFixture(in: app, to: "tidyin-existing.txt")
        waitFor("library.notice", in: app)
        waitFor("library.item.tidyin-fixture.txt", in: app)
        waitFor("library.item.tidyin-existing.txt", in: app)
        renameFixture(in: app, to: "renamed.txt")
        waitFor("library.item.renamed.txt", in: app)
        XCTAssertFalse(element("library.item.tidyin-fixture.txt", in: app).exists)

        tap("library.move.renamed.txt", in: app)
        tap("library.folder.tidyin-target", in: app)
        tap("library.move-here", in: app)
        waitFor("library.item.renamed.txt", in: app)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "Phase 3 — generated file after rename and move"
        evidence.lifetime = .keepAlways
        add(evidence)
    }

    private func renameFixture(in app: XCUIApplication, to newName: String) {
        tap("library.rename.tidyin-fixture.txt", in: app)
        let prompt = app.alerts.firstMatch
        let input = prompt.textFields.firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 10))
        input.tap()
        let original = input.value as? String ?? ""
        input.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: original.count) + newName)
        prompt.buttons.element(boundBy: 1).tap()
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
