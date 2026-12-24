import XCTest

final class ProductArchiveUITests: ProductUITestCase {
    func testExtractsGeneratedZipAndRarIntoSeparateFolders() {
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.folder.tidyin-archives", in: app)
        for (filename, folder) in [
            ("tidyin-zip.zip", "tidyin-zip"), ("tidyin-rar.rar", "tidyin-rar"),
            ("tidyin-split.part2.rar", "tidyin-split"),
        ] {
            tapContextAction("extract", for: filename, in: app)
            tap("library.folder.\(folder)", in: app)
            if filename.hasSuffix(".zip") { waitFor("library.folder.empty", in: app) }
            tap("library.folder.nested", in: app)
            waitFor("library.item.fixture.txt", in: app)
            tap("library.back", in: app)
            waitFor("library.folder.nested", in: app)
            tap("library.back", in: app)
            waitFor("library.folder.\(folder)", in: app)
            // The extracted archive is moved to the trash.
            XCTAssertFalse(element("library.item.\(filename)", in: app).exists)
        }
        tapContextAction("extract", for: "tidyin-incomplete.part1.rar", in: app)
        waitFor("library.notice", in: app)
        element("library.notice", in: app).tap()
        let missing = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "tidyin-incomplete.part2.rar")).firstMatch
        XCTAssertTrue(missing.waitForExistence(timeout: 10))
        XCTAssertFalse(element("library.folder.tidyin-incomplete", in: app).exists)
    }

    func testCompressesGeneratedFolderAndRemovesTheSource() {
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tapContextAction("compress", for: "tidyin-archives", in: app)
        let dialog = app.alerts.firstMatch
        let input = dialog.textFields.firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 10))
        input.tap()
        input.typeText("roundtrip")
        dialog.buttons.element(boundBy: 1).tap()
        waitFor("library.item.roundtrip.zip", in: app)
        // What was compressed is removed once the ZIP is confirmed (F08).
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == false"), object: element("library.folder.tidyin-archives", in: app)
        )], timeout: 20), .completed)
    }

    func testInvalidArchiveShowsSpecificFailureAndKeepsSource() {
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.folder.tidyin-archives", in: app)
        tapContextAction("extract", for: "tidyin-invalid.zip", in: app)
        // The status card says only that it failed; opening it gives the reason.
        waitFor("library.notice", in: app)
        element("library.notice", in: app).tap()
        let notice = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@",
                                                          "The archive could not be read", "圧縮ファイルを読み取れません")).firstMatch
        XCTAssertTrue(notice.waitForExistence(timeout: 20))
        waitFor("library.item.tidyin-invalid.zip", in: app)
        XCTAssertFalse(element("library.folder.tidyin-invalid", in: app).exists)
    }
}
