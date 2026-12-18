import XCTest

final class ProductNavigationUITests: ProductUITestCase {
    private func waitForHittable(_ identifier: String, in app: XCUIApplication) {
        let control = element(identifier, in: app)
        let ready = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in control.exists && control.isHittable }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 15), .completed, identifier)
    }

    func testSettingsDetailsAlwaysReturnToTheirParent() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launch()
        tap("tab.settings", in: app)
        for (row, back) in [
            ("settings.security", "security.back"), ("settings.playback", "playback.back"),
            ("settings.storage", "storage.back"), ("settings.trash", "trash.back")
        ] {
            tap(row, in: app)
            tap(back, in: app)
            waitForHittable("settings.security", in: app)
        }
        tap("settings.storage", in: app)
        tap("storage.large-files", in: app)
        tap("largeFiles.back", in: app)
        waitForHittable("storage.back", in: app)
        tap("storage.back", in: app)
        waitForHittable("settings.storage", in: app)
    }

    private func choose(_ row: String, index: Int, app: XCUIApplication) {
        tap(row, in: app)
        let option = app.sheets.buttons.element(boundBy: index)
        XCTAssertTrue(option.waitForExistence(timeout: 10))
        option.tap()
    }

    private func waitForValue(_ row: String, value: String, app: XCUIApplication) {
        let expectation = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "value == %@", value), object: element(row, in: app))
        XCTAssertEqual(XCTWaiter.wait(for: [expectation], timeout: 10), .completed)
    }

    func testLanguagePersistsAcrossLaunchAndCanBeRestored() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launch()
        tap("tab.settings", in: app)
        let row = element("settings.language", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        let original = row.value as? String ?? ""
        let originalIndex = original == "日本語" ? 0 : 1
        choose("settings.language", index: 1 - originalIndex, app: app)
        let alternate = originalIndex == 0 ? "English" : "日本語"
        waitForValue("settings.language", value: alternate, app: app)
        app.terminate()
        app.launch()
        tap("tab.settings", in: app)
        waitForValue("settings.language", value: alternate, app: app)
        choose("settings.language", index: originalIndex, app: app)
        waitForValue("settings.language", value: original, app: app)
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
        let row = element("settings.appearance", in: app)
        let before = row.value as? String ?? ""
        let originalIndex = ["システム設定に合わせる", "ホワイト", "ダーク"].firstIndex(of: before)
            ?? ["Follow System", "Light", "Dark"].firstIndex(of: before) ?? 0
        choose("settings.appearance", index: originalIndex == 2 ? 1 : 2, app: app)
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value != %@", before), object: row)
        XCTAssertEqual(XCTWaiter.wait(for: [changed], timeout: 10), .completed)
        let selected = row.value as? String ?? ""
        XCTAssertFalse(selected.isEmpty)
        app.terminate()
        app.launch()
        tap("tab.settings", in: app)
        waitForValue("settings.appearance", value: selected, app: app)
        choose("settings.appearance", index: originalIndex, app: app)
        waitForValue("settings.appearance", value: before, app: app)
    }
}
