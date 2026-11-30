import XCTest

/// The screens written after 2026-11-29 without a Mac: the notification list and its settings, Your data,
/// feedback and sessions. Run on a simulator in CI against the disposable API.
final class NewScreensTests: XCTestCase {
    override func setUp() { continueAfterFailure = false }

    @MainActor private func show(_ element: XCUIElement, in app: XCUIApplication) {
        for _ in 0..<12 { if element.exists && element.isHittable { return }; app.swipeUp() }
        XCTAssertTrue(element.isHittable, app.debugDescription)
    }
    @MainActor private func capture(_ app: XCUIApplication, _ name: String) {
        let image = XCTAttachment(screenshot: app.screenshot()); image.name = name; image.lifetime = .keepAlways; add(image)
    }
    @MainActor private func signIn(_ app: XCUIApplication) {
        let identifier = app.textFields["auth-identifier"]
        if identifier.waitForExistence(timeout: 8) {
            show(identifier, in: app); identifier.tap(); identifier.typeText("ios_viewer")
            let password = app.secureTextFields["auth-password"]; show(password, in: app)
            password.tap(); password.typeText("native-test-password")
            let submit = app.buttons["auth-submit"]; show(submit, in: app); submit.tap()
        }
        XCTAssertTrue(app.tabBars.buttons["Home"].waitForExistence(timeout: 40))
    }
    @MainActor private func any(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    @MainActor func testTheBellOpensWhatMoodieHasToldYouAndWhereItLeads() throws {
        let app = XCUIApplication(); app.launch(); signIn(app)
        app.tabBars.buttons["Home"].tap()
        XCTAssertTrue(app.buttons["answer-question"].waitForExistence(timeout: 30), app.debugDescription)
        let bell = app.buttons["open-notifications"]
        XCTAssertTrue(bell.waitForExistence(timeout: 30), app.debugDescription); bell.tap()
        XCTAssertTrue(app.navigationBars["Notifications"].waitForExistence(timeout: 30), app.debugDescription)
        // The fixture has two films sent to this person, so the list has them, each saying who sent it.
        let first = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "notification-")).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 30), app.debugDescription)
        XCTAssertTrue(first.label.contains("thought of you"), first.label)
        capture(app, "Notifications")
        // Settings are one tap from the list: this phone, then each kind with what it covers.
        app.buttons["Notification settings"].tap()
        XCTAssertTrue(any(app, "notifications-phone").waitForExistence(timeout: 30), app.debugDescription)
        XCTAssertTrue(any(app, "notifications-direct").waitForExistence(timeout: 30), app.debugDescription)
        capture(app, "Notification settings")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        // Opening one goes to what it is about: the conversation about that film.
        XCTAssertTrue(first.waitForExistence(timeout: 30)); first.tap()
        // The film's conversation shows the reason it was sent, which the list does not.
        let reason = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "laugh through together", "lives we might have lived")).firstMatch
        XCTAssertTrue(reason.waitForExistence(timeout: 30), app.debugDescription)
        capture(app, "Opened from a notification")
    }

    @MainActor func testYourDataFeedbackAndWhereYouAreSignedIn() throws {
        let app = XCUIApplication(); app.launch(); signIn(app)
        app.tabBars.buttons["Diary"].tap(); app.buttons["Account"].tap()
        XCTAssertTrue(app.textFields["account-bio"].waitForExistence(timeout: 30), app.debugDescription)

        let data = any(app, "account-data"); show(data, in: app); data.tap()
        XCTAssertTrue(app.buttons["download-data"].waitForExistence(timeout: 30), app.debugDescription)
        XCTAssertTrue(app.staticTexts["May Moodie measure how you use it?"].exists || app.staticTexts["MAY MOODIE MEASURE HOW YOU USE IT?"].exists, app.debugDescription)
        capture(app, "Your data")
        app.navigationBars.buttons.element(boundBy: 0).tap()

        let feedback = any(app, "account-feedback"); show(feedback, in: app); feedback.tap()
        let message = any(app, "feedback-message")
        XCTAssertTrue(message.waitForExistence(timeout: 30), app.debugDescription)
        XCTAssertFalse(app.buttons["feedback-send"].isEnabled)
        message.tap(); message.typeText("Sent by the simulator test.")
        app.buttons["feedback-send"].tap()
        XCTAssertTrue(app.staticTexts["Thank you. It has been sent."].waitForExistence(timeout: 30), app.debugDescription)
        capture(app, "Feedback sent")
        app.navigationBars.buttons.element(boundBy: 0).tap()

        let sessions = any(app, "account-sessions"); show(sessions, in: app); sessions.tap()
        let here = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "this one")).firstMatch
        XCTAssertTrue(here.waitForExistence(timeout: 30), app.debugDescription)
        capture(app, "Where you are signed in")
    }

    @MainActor func testJoiningSaysWhatItMeans() throws {
        let app = XCUIApplication(); app.launch()
        if app.tabBars.buttons["Home"].waitForExistence(timeout: 5) {
            app.tabBars.buttons["Diary"].tap(); app.buttons["Account"].tap()
            let signOut = app.buttons["Sign out"]; show(signOut, in: app); signOut.tap()
            let confirm = app.sheets.buttons["Sign out"]; XCTAssertTrue(confirm.waitForExistence(timeout: 30)); confirm.tap()
        }
        let identifier = app.textFields["auth-identifier"]
        XCTAssertTrue(identifier.waitForExistence(timeout: 30), app.debugDescription)
        app.buttons["Sign up"].tap()
        // Nothing is typed here: this is about what joining says, and a form left empty needs no clearing afterwards.
        let submit = app.buttons["auth-submit"]; show(submit, in: app)
        XCTAssertFalse(submit.isEnabled, app.debugDescription)
        // One sentence, no switches: the age, the terms and the data are said once, under the button.
        let joining = app.staticTexts["auth-joining"]; show(joining, in: app)
        XCTAssertTrue(joining.label.contains("or older"), joining.label)
        XCTAssertEqual(app.switches.count, 0, app.debugDescription)
        capture(app, "Joining")
        // The terms are one tap away from here.
        let termsLink = app.buttons["Terms"]; show(termsLink, in: app); termsLink.tap()
        XCTAssertTrue(app.navigationBars["Terms of use"].waitForExistence(timeout: 30), app.debugDescription)
        XCTAssertTrue(app.staticTexts["Who can use Moodie"].waitForExistence(timeout: 30), app.debugDescription)
        // Wait for the page to finish arriving before going back; a tap during the slide is lost.
        let back = app.navigationBars.buttons.element(boundBy: 0)
        XCTAssertTrue(back.waitForExistence(timeout: 30)); back.tap()
        if !submit.waitForExistence(timeout: 5) { back.tap() }
        XCTAssertTrue(submit.waitForExistence(timeout: 30), app.debugDescription)
        // No account is made here. Go back to the one the other journeys use.
        for _ in 0..<12 { if app.buttons["Sign in"].isHittable { break }; app.swipeDown() }
        app.buttons["Sign in"].tap()
        show(identifier, in: app); identifier.tap(); identifier.typeText("ios_viewer")
        let password = app.secureTextFields["auth-password"]
        show(password, in: app); password.tap(); password.typeText("native-test-password")
        show(submit, in: app); submit.tap()
        XCTAssertTrue(app.tabBars.buttons["Home"].waitForExistence(timeout: 40), app.debugDescription)
    }
}
