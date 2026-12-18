import XCTest

final class ProductTrashUITests: ProductUITestCase {
    func testTrashRestoresAndPermanentlyDeletesGeneratedFile() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        waitFor("library.item.tidyin-fixture.txt", in: app)
        moveFixtureToTrash(in: app)
        tap("tab.settings", in: app)
        tap("settings.trash", in: app)
        waitFor("trash.item.tidyin-fixture.txt", in: app)
        tap("trash.restore.tidyin-fixture.txt", in: app)
        returnToSettings(in: app)
        tap("tab.library", in: app)
        waitFor("library.item.tidyin-fixture.txt", in: app)
        moveFixtureToTrash(in: app)
        tap("tab.settings", in: app)
        tap("settings.trash", in: app)
        tap("trash.purge.tidyin-fixture.txt", in: app)
        let confirm = app.alerts.firstMatch.buttons.matching(
            NSPredicate(format: "label == %@ OR label == %@", "Delete permanently", "完全に削除")
        ).firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        confirm.tap()
        let removed = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in !self.element("trash.item.tidyin-fixture.txt", in: app).exists }, object: nil
        )
        XCTAssertEqual(XCTWaiter.wait(for: [removed], timeout: 20), .completed)
    }

    private func moveFixtureToTrash(in app: XCUIApplication) {
        tap("library.actions.tidyin-fixture.txt", in: app)
        let action = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@",
                                                       "Move to Trash", "ごみ箱に移動")).firstMatch
        XCTAssertTrue(action.waitForExistence(timeout: 10))
        action.tap()
        tap("delete.confirm", in: app)
    }

    private func returnToSettings(in app: XCUIApplication) {
        tap("trash.back", in: app)
    }

    func testTrashAndRestoreGeneratedFile() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.actions.tidyin-fixture.txt", in: app)
        let move = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Move to Trash", "ごみ箱に移動"))
        XCTAssertTrue(move.firstMatch.waitForExistence(timeout: 10))
        move.firstMatch.tap()
        tap("delete.confirm", in: app)
        let gone = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == false"),
            object: element("library.item.tidyin-fixture.txt", in: app)
        )
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 20), .completed)
        waitFor("screen.library", in: app)
        tap("tab.settings", in: app)
        tap("settings.trash", in: app)
        waitFor("screen.trash", in: app)
        waitFor("trash.item.tidyin-fixture.txt", in: app)
        tap("trash.restore.tidyin-fixture.txt", in: app)
        let noLongerHeld = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == false"),
            object: element("trash.item.tidyin-fixture.txt", in: app)
        )
        XCTAssertEqual(XCTWaiter.wait(for: [noLongerHeld], timeout: 20), .completed)
        returnToSettings(in: app)
        tap("tab.library", in: app)
        waitFor("library.item.tidyin-fixture.txt", in: app)
    }

    func testPermanentDeleteSwitchDefaultsOffAndPersists() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        let fixture = UUID().uuidString
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = fixture
        app.launch()
        waitFor("library.item.tidyin-fixture.txt", in: app)
        openDeleteConfirmation(in: app)
        let toggle = element("delete.permanent-toggle", in: app)
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        if toggle.value as? String != "0" { toggle.tap() }
        XCTAssertEqual(toggle.value as? String, "0")
        toggle.tap()
        tap("delete.cancel", in: app)

        app.terminate()
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = fixture
        app.launch()
        openDeleteConfirmation(in: app)
        XCTAssertEqual(element("delete.permanent-toggle", in: app).value as? String, "1")
        tap("delete.confirm", in: app)
        let removed = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == false"), object: element("library.item.tidyin-fixture.txt", in: app))
        XCTAssertEqual(XCTWaiter.wait(for: [removed], timeout: 20), .completed)
        tap("library.actions.tidyin-existing.txt", in: app)
        let action = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Move to Trash", "ごみ箱に移動")).firstMatch
        XCTAssertTrue(action.waitForExistence(timeout: 10))
        action.tap()
        waitFor("delete.confirm", in: app)
        tap("delete.permanent-toggle", in: app)
        tap("delete.cancel", in: app)
    }

    private func openDeleteConfirmation(in app: XCUIApplication) {
        tap("library.actions.tidyin-fixture.txt", in: app)
        let action = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Move to Trash", "ごみ箱に移動")).firstMatch
        XCTAssertTrue(action.waitForExistence(timeout: 10))
        action.tap()
        waitFor("delete.confirm", in: app)
    }
}
