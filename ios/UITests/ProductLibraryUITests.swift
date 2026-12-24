import XCTest

final class ProductLibraryUITests: ProductUITestCase {
    func testFolderBackAppearsOnlyBelowRootAndReturnsToRoot() {
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        waitFor("library.folder.tidyin-gallery", in: app)
        XCTAssertFalse(element("library.back", in: app).exists)
        tap("library.folder.tidyin-gallery", in: app)
        waitFor("library.back", in: app)
        tap("library.back", in: app)
        waitFor("library.folder.tidyin-gallery", in: app)
        XCTAssertFalse(element("library.back", in: app).exists)
    }

    func testPhotoUsesNativeQuickLookAndReturnsToLibrary() {
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.folder.tidyin-gallery", in: app)
        tap("library.media.tidyin-photo.png", in: app)
        waitFor("viewer.close", in: app)
        tap("viewer.close", in: app)
        waitFor("library.media.tidyin-photo.png", in: app)
    }

    func testHorizontalSwipeNavigatesDirectoryAndReturnsForward() {
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.folder.tidyin-gallery", in: app)
        waitFor("library.folder.tidyin-subfolder", in: app)
        tap("library.folder.tidyin-subfolder", in: app)
        waitFor("library.media.tidyin-photo.png", in: app)
        let left = app.coordinate(withNormalizedOffset: CGVector(dx: 0.12, dy: 0.46))
        let right = app.coordinate(withNormalizedOffset: CGVector(dx: 0.88, dy: 0.46))
        left.press(forDuration: 0.05, thenDragTo: right)
        waitFor("library.folder.tidyin-subfolder", in: app)
        right.press(forDuration: 0.05, thenDragTo: left)
        waitFor("library.media.tidyin-photo.png", in: app)
    }

    private func setLayout(_ columns: Int, in app: XCUIApplication) {
        tap("library.layout", in: app)
        tap("library.grid.\(columns)", in: app)
        waitFor("library.layout.\(columns)", in: app)
    }

    func testRenamesAndMovesAGeneratedFileInTheSimulator() {
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        waitFor("library.item.tidyin-fixture.txt", in: app)
        setLayout(3, in: app)
        waitFor("library.item.tidyin-existing.txt", in: app)
        renameFixture(in: app, to: "tidyin-existing.txt")
        waitFor("library.notice", in: app)
        waitFor("library.item.tidyin-fixture.txt", in: app)
        waitFor("library.item.tidyin-existing.txt", in: app)
        renameFixture(in: app, to: "renamed.txt")
        waitFor("library.item.renamed.txt", in: app)
        XCTAssertFalse(element("library.item.tidyin-fixture.txt", in: app).exists)

        tapContextAction("move", for: "renamed.txt", in: app)
        tap("move.folder.tidyin-target", in: app)
        tap("library.move-here", in: app)
        // The sheet leaves the library where it was, so the moved file is looked for in its new folder.
        XCTAssertTrue(element("library.item.renamed.txt", in: app).waitForNonExistence(timeout: 20))
        tap("library.folder.tidyin-target", in: app)
        waitFor("library.item.renamed.txt", in: app)
        let evidence = XCTAttachment(screenshot: app.screenshot())
        evidence.name = "Phase 3 — generated file after rename and move"
        evidence.lifetime = .keepAlways
        add(evidence)
    }

    func testDescendantToggleKeepsSameNamedPhotosDistinct() {
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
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
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.folder.tidyin-gallery", in: app)
        for columns in [2, 4, 3] {
            setLayout(columns, in: app)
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

    func testSortPopoverSelectsFieldAndDirection() {
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        waitFor("library.folder.tidyin-gallery", in: app)
        let sort = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Sort", "並び替え")).firstMatch
        XCTAssertTrue(sort.waitForExistence(timeout: 20))
        sort.tap()
        tap("library.sort.option.name", in: app)
        // Pressing the selected field again reverses the direction.
        tap("library.sort.option.name", in: app)
        XCTAssertTrue(element("library.sort.option.name", in: app).isSelected)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)).tap()
        XCTAssertFalse(element("library.sort.option.name", in: app).exists)
    }

    func testVideoRecordsPlaybackPosition() {
        let app = XCUIApplication(bundleIdentifier: "com.tidyin.app")
        app.launchEnvironment["TIDYIN_SIMULATOR_FIXTURE"] = UUID().uuidString
        app.launch()
        tap("library.folder.tidyin-gallery", in: app)
        tap("library.media.tidyin-video.mp4", in: app)
        waitFor("viewer.close", in: app)
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 3))
        tap("viewer.close", in: app)
        tap("tab.history", in: app)
        waitFor("screen.history", in: app)
        // A card is one control to XCUITest: what is drawn on it is read from the card itself.
        let card = app.buttons.matching(NSPredicate(format: "label == %@", "tidyin-video.mp4")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 20), app.debugDescription)
        let position = card.value as? String ?? ""
        XCTAssertFalse(position.isEmpty, app.debugDescription)
        XCTAssertNotEqual(position, "0:00")
    }

    private func renameFixture(in app: XCUIApplication, to newName: String) {
        tapContextAction("rename", for: "tidyin-fixture.txt", in: app)
        let prompt = app.alerts.firstMatch
        let input = prompt.textFields.firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 10))
        input.tap()
        let original = input.value as? String ?? ""
        input.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: original.count) + newName)
        prompt.buttons.element(boundBy: 1).tap()
    }
}
