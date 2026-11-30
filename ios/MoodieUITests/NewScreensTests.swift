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
        XCTAssertTrue(app.tabBars.buttons["Home"].waitForExistence(timeout: 15))
    }
    @MainActor private func any(_ app: XCUIApplication, _ identifier: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    @MainActor func testTheBellOpensWhatMoodieHasToldYouAndWhereItLeads() throws {
        let app = XCUIApplication(); app.launch(); signIn(app)
        app.tabBars.buttons["Home"].tap()
        XCTAssertTrue(app.buttons["answer-question"].waitForExistence(timeout: 15), app.debugDescription)
        let bell = app.buttons["open-notifications"]
        XCTAssertTrue(bell.waitForExistence(timeout: 8), app.debugDescription); bell.tap()
        XCTAssertTrue(app.navigationBars["Notifications"].waitForExistence(timeout: 8), app.debugDescription)
        // The fixture has two films sent to this person, so the list has them, each saying who sent it.
        let first = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "notification-")).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 12), app.debugDescription)
        XCTAssertTrue(first.label.contains("thought of you"), first.label)
        capture(app, "Notifications")
        // Settings are one tap from the list: this phone, then each kind with what it covers.
        app.buttons["Notification settings"].tap()
        XCTAssertTrue(any(app, "notifications-phone").waitForExistence(timeout: 8), app.debugDescription)
        XCTAssertTrue(any(app, "notifications-direct").waitForExistence(timeout: 8), app.debugDescription)
        capture(app, "Notification settings")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        // Opening one goes to what it is about: the conversation about that film.
        XCTAssertTrue(first.waitForExistence(timeout: 8)); first.tap()
        // The film's conversation shows the reason it was sent, which the list does not.
        let reason = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "laugh through together", "lives we might have lived")).firstMatch
        XCTAssertTrue(reason.waitForExistence(timeout: 10), app.debugDescription)
        capture(app, "Opened from a notification")
    }

    @MainActor func testYourDataFeedbackAndWhereYouAreSignedIn() throws {
        let app = XCUIApplication(); app.launch(); signIn(app)
        app.tabBars.buttons["Diary"].tap(); app.buttons["Account"].tap()
        XCTAssertTrue(app.textFields["account-bio"].waitForExistence(timeout: 8), app.debugDescription)

        let data = any(app, "account-data"); show(data, in: app); data.tap()
        XCTAssertTrue(app.buttons["download-data"].waitForExistence(timeout: 8), app.debugDescription)
        XCTAssertTrue(app.staticTexts["May Moodie measure how you use it?"].exists || app.staticTexts["MAY MOODIE MEASURE HOW YOU USE IT?"].exists, app.debugDescription)
        capture(app, "Your data")
        app.navigationBars.buttons.element(boundBy: 0).tap()

        let feedback = any(app, "account-feedback"); show(feedback, in: app); feedback.tap()
        let message = any(app, "feedback-message")
        XCTAssertTrue(message.waitForExistence(timeout: 8), app.debugDescription)
        XCTAssertFalse(app.buttons["feedback-send"].isEnabled)
        message.tap(); message.typeText("Sent by the simulator test.")
        app.buttons["feedback-send"].tap()
        XCTAssertTrue(app.staticTexts["Thank you. It has been sent."].waitForExistence(timeout: 10), app.debugDescription)
        capture(app, "Feedback sent")
        app.navigationBars.buttons.element(boundBy: 0).tap()

        let sessions = any(app, "account-sessions"); show(sessions, in: app); sessions.tap()
        let here = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "this one")).firstMatch
        XCTAssertTrue(here.waitForExistence(timeout: 10), app.debugDescription)
        capture(app, "Where you are signed in")
    }
}
