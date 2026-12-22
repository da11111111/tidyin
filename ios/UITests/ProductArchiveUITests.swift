import XCTest

final class ProductArchiveUITests: ProductUITestCase {
    func testExtractsGeneratedZipAndRarIntoSeparateFolders() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.folder.tidyin-archives", in: app)
        for (filename, folder) in [
            ("tidyin-zip.zip", "tidyin-zip"), ("tidyin-rar.rar", "tidyin-rar"),
            ("tidyin-split.part2.rar", "tidyin-split"),
        ] {
            tapContextAction("extract", for: filename, in: app)
            tap("library.folder.\(folder)", in: app)
            waitFor("library.item.\(filename)", in: app)
            if filename.hasSuffix(".zip") { waitFor("library.folder.empty", in: app) }
            if filename.contains(".part2.") { waitFor("library.item.tidyin-split.part1.rar", in: app) }
            tap("library.folder.nested", in: app)
            waitFor("library.item.fixture.txt", in: app)
            let parent = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Parent folder", "親フォルダへ")).firstMatch
            XCTAssertTrue(parent.waitForExistence(timeout: 10))
            parent.tap()
            XCTAssertTrue(parent.waitForExistence(timeout: 10))
            parent.tap()
            waitFor("library.actions.\(filename)", in: app)
        }
        tapContextAction("extract", for: "tidyin-incomplete.part1.rar", in: app)
        waitFor("library.notice", in: app)
        element("library.notice", in: app).tap()
        let missing = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "tidyin-incomplete.part2.rar")).firstMatch
        XCTAssertTrue(missing.waitForExistence(timeout: 10))
        XCTAssertFalse(element("library.folder.tidyin-incomplete", in: app).exists)
    }

    func testCompressesGeneratedFolderAndKeepsIt() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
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
        waitFor("library.folder.tidyin-archives", in: app)
    }

    func testInvalidArchiveShowsSpecificFailureAndKeepsSource() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.folder.tidyin-archives", in: app)
        tapContextAction("extract", for: "tidyin-invalid.zip", in: app)
        let notice = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@",
                                                          "The archive could not be read", "圧縮ファイルを読み取れません")).firstMatch
        XCTAssertTrue(notice.waitForExistence(timeout: 20))
        waitFor("library.item.tidyin-invalid.zip", in: app)
        XCTAssertFalse(element("library.folder.tidyin-invalid", in: app).exists)
    }
}
