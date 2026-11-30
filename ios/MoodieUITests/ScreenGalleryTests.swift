import XCTest

/// Not a test of behaviour: a walk through the app that takes a picture of each screen, so the screens can be
/// looked at without a Mac. CI exports the pictures as an artifact. Nothing here fails the run for a missing
/// element; a screen that could not be reached is simply absent from the pictures.
final class ScreenGalleryTests: XCTestCase {
    override func setUp() { continueAfterFailure = true }
    private var count = 0

    @MainActor private func snap(_ app: XCUIApplication, _ name: String) {
        count += 1
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = String(format: "gallery-%02d-%@", count, name); image.lifetime = .keepAlways; add(image)
    }
    @MainActor private func tap(_ element: XCUIElement, wait: TimeInterval = 6) -> Bool {
        guard element.waitForExistence(timeout: wait), element.isHittable else { return false }
        element.tap(); return true
    }
    @MainActor private func back(_ app: XCUIApplication) {
        let button = app.navigationBars.buttons.element(boundBy: 0)
        if button.waitForExistence(timeout: 3), button.isHittable { button.tap() }
        sleep(1)
    }
    @MainActor private func any(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }
    @MainActor private func walk(_ app: XCUIApplication, _ scheme: String) {
        let home = app.tabBars.buttons["Home"]
        guard home.waitForExistence(timeout: 20) else { snap(app, "\(scheme)-no-home"); return }
        home.tap(); sleep(3)
        snap(app, "\(scheme)-home")
        app.swipeUp(); sleep(1); snap(app, "\(scheme)-home-2")
        app.swipeUp(); sleep(1); snap(app, "\(scheme)-home-3")
        app.swipeDown(); app.swipeDown(); app.swipeDown(); sleep(1)

        if tap(app.buttons["open-notifications"]) {
            sleep(2); snap(app, "\(scheme)-notifications")
            if tap(app.buttons["Notification settings"]) { sleep(2); snap(app, "\(scheme)-notification-settings"); back(app) }
            back(app)
        }
        if tap(app.buttons["answer-question"]) {
            sleep(2); snap(app, "\(scheme)-daily-answer")
            let cancel = app.buttons["Cancel"]; if cancel.exists { cancel.tap() } else { app.swipeDown(velocity: .fast) }
            sleep(1)
        }
        app.tabBars.buttons["Tonight"].tap(); sleep(4); snap(app, "\(scheme)-tonight")
        if tap(app.buttons["tonight-pass"], wait: 3) { sleep(2); snap(app, "\(scheme)-tonight-second") }
        if tap(app.buttons["tonight-pass"], wait: 3) { sleep(2); snap(app, "\(scheme)-tonight-third") }
        if tap(app.buttons["tonight-choose"], wait: 3) {
            sleep(3); snap(app, "\(scheme)-tonight-chosen")
            app.swipeUp(); sleep(1); snap(app, "\(scheme)-tonight-chosen-2"); app.swipeDown(); sleep(1)
            app.tabBars.buttons["Home"].tap(); sleep(3); snap(app, "\(scheme)-home-with-tonight")
            app.tabBars.buttons["Tonight"].tap(); sleep(2)
            if tap(app.buttons["tonight-clear"], wait: 3) { sleep(2) }
        }
        // What was recommended, and the films through people, are reached from the foot of Tonight.
        let everything = app.buttons["tonight-recommendations"]
        for _ in 0..<6 where !(everything.exists && everything.isHittable) { app.swipeUp() }
        if tap(everything, wait: 3) {
            sleep(2); snap(app, "\(scheme)-recommendations")
            let first = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "suggestion-")).firstMatch
            if tap(first, wait: 3) { sleep(2); snap(app, "\(scheme)-recommendation"); app.swipeUp(); sleep(1); snap(app, "\(scheme)-recommendation-2"); back(app) }
            if tap(app.buttons["recommendations-show"], wait: 3) { sleep(1); snap(app, "\(scheme)-recommendations-filter"); app.buttons["For you"].firstMatch.tap(); sleep(1) }
            back(app)
        }
        let paths = app.buttons["tonight-paths"]
        for _ in 0..<4 where !(paths.exists && paths.isHittable) { app.swipeUp() }
        if tap(paths, wait: 3) { sleep(2); snap(app, "\(scheme)-paths"); back(app) }

        app.tabBars.buttons["Search"].tap(); sleep(2); snap(app, "\(scheme)-search")
        let field = app.searchFields.firstMatch
        if tap(field, wait: 4) {
            field.typeText("Past Lives"); sleep(3); snap(app, "\(scheme)-search-results")
            let film = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Past Lives")).firstMatch
            if tap(film, wait: 6) {
                sleep(3); snap(app, "\(scheme)-film")
                // A recommendation as a link, for someone who is not on Moodie yet.
                if tap(app.buttons["Recommend a film"], wait: 3) {
                    sleep(2); snap(app, "\(scheme)-recommend")
                    let why = any(app, "suggestion-reason")
                    if tap(why, wait: 3) {
                        why.typeText("For that conversation we had. Watch it on a quiet night.")
                        if tap(app.buttons["suggestion-link"], wait: 3) { sleep(3); snap(app, "\(scheme)-link-made") }
                    }
                    let done = app.buttons["Done"]; if done.exists && done.isHittable { done.tap() } else {
                        let cancel = app.buttons["Cancel"]; if cancel.exists { cancel.tap() }
                        let discard = app.buttons["Discard"]; if discard.waitForExistence(timeout: 2) { discard.tap() }
                    }
                    sleep(1)
                }
                app.swipeUp(); sleep(1); snap(app, "\(scheme)-film-2")
                app.swipeUp(); sleep(1); snap(app, "\(scheme)-film-3")
                back(app)
            }
        }
        app.tabBars.buttons["People"].tap(); sleep(3); snap(app, "\(scheme)-people")
        let person = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "ananya")).firstMatch
        if tap(person, wait: 4) { sleep(3); snap(app, "\(scheme)-member"); app.swipeUp(); sleep(1); snap(app, "\(scheme)-member-2"); back(app) }

        app.tabBars.buttons["Diary"].tap(); sleep(3); snap(app, "\(scheme)-diary")
        if tap(app.buttons["Account"]) {
            sleep(2); snap(app, "\(scheme)-account")
            app.swipeUp(); sleep(1); snap(app, "\(scheme)-account-2")
            if tap(any(app, "account-data"), wait: 3) { sleep(2); snap(app, "\(scheme)-your-data"); back(app) }
            if tap(any(app, "account-sessions"), wait: 3) { sleep(2); snap(app, "\(scheme)-sessions"); back(app) }
            if tap(any(app, "account-feedback"), wait: 3) { sleep(2); snap(app, "\(scheme)-feedback"); back(app) }
            let done = app.buttons["Done"]; if done.exists && done.isHittable { done.tap() }
            sleep(1)
        }
        app.tabBars.buttons["Home"].tap(); sleep(1)
        let add = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Add a response")).firstMatch
        if tap(add, wait: 3) {
            sleep(2); snap(app, "\(scheme)-composer")
            let cancel = app.buttons["Cancel"]; if cancel.exists { cancel.tap() }
            let discard = app.buttons["Discard changes"]; if discard.waitForExistence(timeout: 2) { discard.tap() }
        }
    }

    @MainActor func testPictureOfEveryScreen() {
        // The app owns how it looks: dark unless the person chose otherwise. The choice is read from its settings.
        let app = XCUIApplication(); app.launchArguments += ["-appearance", "dark"]; app.launch()
        let identifier = app.textFields["auth-identifier"]
        if identifier.waitForExistence(timeout: 8) {
            snap(app, "dark-sign-in")
            if tap(app.buttons["Sign up"], wait: 2) { sleep(1); snap(app, "dark-sign-up"); app.swipeUp(); sleep(1); snap(app, "dark-sign-up-2"); app.swipeDown(); app.swipeDown(); _ = tap(app.buttons["Sign in"], wait: 2) }
            identifier.tap(); identifier.typeText("ios_viewer")
            let password = app.secureTextFields["auth-password"]; password.tap(); password.typeText("native-test-password")
            app.buttons["auth-submit"].tap()
        }
        walk(app, "dark")
        // The same first screens in light, to see that both hold up.
        app.terminate()
        let light = XCUIApplication(); light.launchArguments += ["-appearance", "light"]; light.launch()
        guard light.tabBars.buttons["Home"].waitForExistence(timeout: 20) else { snap(light, "light-no-home"); return }
        sleep(3); snap(light, "light-home")
        light.tabBars.buttons["Tonight"].tap(); sleep(3); snap(light, "light-tonight")
        light.tabBars.buttons["People"].tap(); sleep(2); snap(light, "light-people")
        light.tabBars.buttons["Diary"].tap(); sleep(2); snap(light, "light-diary")
    }
}
