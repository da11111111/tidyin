import XCTest

final class ProductUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testLanguagePersistsAcrossLaunchAndCanBeRestored() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launch()
        tap("tab.settings", in: app)
        let original = element("language.option.ja.selected", in: app).exists ? "ja" : "en"
        let alternate = original == "ja" ? "en" : "ja"
        tap("language.option.\(alternate)", in: app)
        waitFor("language.option.\(alternate).selected", in: app)
        app.terminate()
        app.launch()
        tap("tab.settings", in: app)
        waitFor("language.option.\(alternate).selected", in: app)
        tap("language.option.\(original)", in: app)
        waitFor("language.option.\(original).selected", in: app)
    }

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
        let back = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Settings", "設定")).firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 15))
        back.tap()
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
        let confirm = app.alerts.firstMatch.buttons.matching(
            NSPredicate(format: "label == %@ OR label == %@", "Move to Trash", "ごみ箱に移動")
        ).firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        confirm.tap()
    }

    func testTrashAndRestoreGeneratedFile() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.actions.tidyin-fixture.txt", in: app)
        let move = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Move to Trash", "ごみ箱に移動"))
        XCTAssertTrue(move.firstMatch.waitForExistence(timeout: 10))
        move.firstMatch.tap()
        let confirm = app.alerts.firstMatch.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Move to Trash", "ごみ箱に移動")).firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 10))
        confirm.tap()
        let gone = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == false"),
            object: element("library.item.tidyin-fixture.txt", in: app)
        )
        XCTAssertEqual(XCTWaiter.wait(for: [gone], timeout: 20), .completed)
        waitFor("library.refresh", in: app)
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
        tap("tab.library", in: app)
        let refresh = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Refresh", "更新")).firstMatch
        XCTAssertTrue(refresh.waitForExistence(timeout: 10))
        refresh.tap()
        waitFor("library.item.tidyin-fixture.txt", in: app)
    }

    func testExtractsGeneratedZipAndRarIntoSeparateFolders() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.folder.tidyin-archives", in: app)
        for (filename, folder) in [
            ("tidyin-zip.zip", "tidyin-zip"), ("tidyin-rar.rar", "tidyin-rar"),
            ("tidyin-split.part2.rar", "tidyin-split"),
        ] {
            tap("library.actions.\(filename)", in: app)
            let extract = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Extract", "解凍")).firstMatch
            XCTAssertTrue(extract.waitForExistence(timeout: 10))
            extract.tap()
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
        tap("library.actions.tidyin-incomplete.part1.rar", in: app)
        let extract = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Extract", "解凍")).firstMatch
        XCTAssertTrue(extract.waitForExistence(timeout: 10))
        extract.tap()
        waitFor("library.notice", in: app)
        let missing = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "tidyin-incomplete.part2.rar")).firstMatch
        XCTAssertTrue(missing.waitForExistence(timeout: 10))
        XCTAssertFalse(element("library.folder.tidyin-incomplete", in: app).exists)
    }

    func testCompressesGeneratedFolderAndKeepsIt() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.actions.tidyin-archives", in: app)
        let action = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Compress", "圧縮")).firstMatch
        XCTAssertTrue(action.waitForExistence(timeout: 10))
        action.tap()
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
        tap("library.actions.tidyin-invalid.zip", in: app)
        let extract = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Extract", "解凍")).firstMatch
        XCTAssertTrue(extract.waitForExistence(timeout: 10))
        extract.tap()
        let notice = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@",
                                                          "The archive could not be read", "圧縮ファイルを読み取れません")).firstMatch
        XCTAssertTrue(notice.waitForExistence(timeout: 20))
        waitFor("library.item.tidyin-invalid.zip", in: app)
        XCTAssertFalse(element("library.folder.tidyin-invalid", in: app).exists)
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
        tap("library.layout", in: app)
        let list = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "List", "リスト")).firstMatch
        XCTAssertTrue(list.waitForExistence(timeout: 10))
        list.tap()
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

    func testDescendantToggleKeepsSameNamedPhotosDistinct() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        waitFor("library.folder.tidyin-gallery", in: app)
        XCTAssertFalse(element("library.descendants-toggle", in: app).exists)
        tap("library.folder.tidyin-gallery", in: app)
        waitFor("library.folder.tidyin-subfolder", in: app)
        let photos = app.buttons.matching(identifier: "library.media.tidyin-photo.png")
        XCTAssertTrue(photos.firstMatch.waitForExistence(timeout: 10))
        XCTAssertEqual(photos.count, 1)
        tap("library.descendants-toggle", in: app)
        let bothPhotos = XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in photos.count == 2 }, object: nil
        )
        XCTAssertEqual(XCTWaiter.wait(for: [bothPhotos], timeout: 20), .completed)
        XCTAssertFalse(element("library.folder.tidyin-subfolder", in: app).exists)
        tap("library.descendants-toggle", in: app)
        waitFor("library.folder.tidyin-subfolder", in: app)
        XCTAssertEqual(photos.count, 1)
    }

    func testLibraryLayoutsAndMediaPresentation() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.folder.tidyin-gallery", in: app)
        for columns in [2, 4, 3] {
            tap("library.layout", in: app)
            let choice = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@",
                                                          "\(columns) columns", "\(columns)列")).firstMatch
            XCTAssertTrue(choice.waitForExistence(timeout: 10))
            choice.tap()
            waitFor("library.layout.\(columns)", in: app)
        }
        tap("library.media.tidyin-photo.png", in: app)
        waitFor("viewer.close", in: app)
        tap("viewer.close", in: app)
        tap("library.media.unsupported.mp4", in: app)
        waitFor("library.notice", in: app)
        XCTAssertFalse(element("viewer.close", in: app).exists)
        tap("library.descendants-toggle", in: app)
        let photos = app.buttons.matching(identifier: "library.media.tidyin-photo.png")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(
            predicate: NSPredicate { _, _ in photos.count == 2 }, object: nil
        )], timeout: 20), .completed)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "Phase 4 — same-named photos and relative folders"
        evidence.lifetime = .keepAlways
        add(evidence)
    }

    func testVideoRecordsPlaybackPosition() {
        let app = XCUIApplication(bundleIdentifier: "local.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.folder.tidyin-gallery", in: app)
        tap("library.media.tidyin-video.mp4", in: app)
        waitFor("viewer.close", in: app)
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 3))
        tap("viewer.close", in: app)
        tap("tab.history", in: app)
        waitFor("history.position.tidyin-video.mp4", in: app)
        XCTAssertNotEqual(element("history.position.tidyin-video.mp4", in: app).label, "0:00")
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
