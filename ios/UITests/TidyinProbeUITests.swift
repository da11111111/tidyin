import XCTest

final class TidyinProbeUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testLaunchShowsFolderSelectionAndVerification() {
        let app = XCUIApplication()
        app.launch()

        XCTAssertTrue(app.buttons["probe.select-folder"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["probe.verify-folder"].exists)
        XCTAssertTrue(app.buttons["probe.import-fixture"].exists)
    }

    func testFixtureCreationCollisionAndRecoveryAcrossLaunches() {
        let app = XCUIApplication()
        app.launchEnvironment["TIDYIN_TEST_FIXTURE_ID"] = UUID().uuidString
        app.launch()
        assertStatus(in: app, contains: "対象未確認")

        app.buttons["probe.create-fixture"].tap()
        app.buttons["tidyin-probe.png を新規作成"].tap()
        assertStatus(in: app, contains: "保存先の照合完了")

        app.buttons["probe.create-fixture"].tap()
        app.buttons["tidyin-probe.png を新規作成"].tap()
        assertStatus(in: app, contains: "書込なし")

        app.terminate()
        app.launch()
        assertStatus(in: app, contains: "生成画像と一致")

        for message in ["改名と照合が完了", "退避と照合が完了", "復元と照合が完了"] {
            app.buttons["probe.advance-fixture"].tap()
            app.buttons["1段階進める"].tap()
            assertStatus(in: app, contains: message)
            app.terminate()
            app.launch()
            assertStatus(in: app, contains: "生成画像と一致")
        }
    }

    private func assertStatus(in app: XCUIApplication, contains text: String) {
        let status = app.staticTexts["probe.status"]
        let matches = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == true AND label CONTAINS %@", text),
            object: status
        )
        XCTAssertEqual(XCTWaiter.wait(for: [matches], timeout: 15), .completed)
    }
}
