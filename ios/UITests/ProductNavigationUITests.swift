import XCTest

final class ProductNavigationUITests: ProductUITestCase {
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
}
