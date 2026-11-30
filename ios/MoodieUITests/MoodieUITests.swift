import XCTest

final class MoodieUITests: XCTestCase {
    override func setUp() { continueAfterFailure = false }
    @MainActor func testNativeAccountResponseAndPersistenceJourney() throws {
        let app = XCUIApplication()
        let noteText = "Native viewing \(Int(Date().timeIntervalSince1970))."
        app.launch()
        print(app.debugDescription)
        if app.textFields["auth-identifier"].waitForExistence(timeout: 12) {
            app.textFields["auth-identifier"].tap(); app.textFields["auth-identifier"].typeText("ios_viewer")
            app.secureTextFields["auth-password"].tap(); app.secureTextFields["auth-password"].typeText("native-test-password")
            app.buttons["auth-submit"].tap()
        }
        XCTAssertTrue(app.tabBars.buttons["Home"].waitForExistence(timeout: 40))
        // Home opens on today: the day's question, then what people are saying. No tabs, no tray, no counts.
        XCTAssertTrue(app.buttons["answer-question"].waitForExistence(timeout: 30))
        XCTAssertFalse(app.buttons["open-recommendations"].exists)
        let home = XCTAttachment(screenshot: app.screenshot()); home.name = "Home"; home.lifetime = .keepAlways; add(home)
        // Whose words are shown is a filter beside the heading, for someone who wants one.
        let whose = app.buttons["home-whose"]
        for _ in 0..<8 { if whose.exists && whose.isHittable { break }; app.swipeUp() }
        XCTAssertTrue(whose.isHittable, app.debugDescription)
        // The filter says what it is set to. A tap on a menu that is still opening can be lost on a slow simulator,
        // so the choice is made until the filter says it took.
        for _ in 0..<3 where !whose.label.contains("People you follow") {
            whose.tap()
            let followed = app.buttons["People you follow"].firstMatch
            if followed.waitForExistence(timeout: 10) { followed.tap() }
            sleep(2)
        }
        XCTAssertTrue(whose.label.contains("People you follow"), app.debugDescription)
        let publicNote = "I walked home without headphones after this. For once, the ordinary things felt like enough."
        let written = app.buttons[publicNote]
        if !written.waitForExistence(timeout: 15) { for _ in 0..<6 where !written.exists { app.swipeUp() } }
        XCTAssertTrue(written.waitForExistence(timeout: 30), app.debugDescription)
        for _ in 0..<4 where !written.isHittable { app.swipeUp() }
        let feed = XCTAttachment(screenshot: app.screenshot()); feed.name = "Following responses"; feed.lifetime = .keepAlways; add(feed)
        app.buttons[publicNote].tap()
        XCTAssertTrue(app.textFields["comment-body"].waitForExistence(timeout: 30))
        XCTAssertFalse(app.tabBars.buttons["Home"].isHittable)
        let reading = XCTAttachment(screenshot: app.screenshot()); reading.name = "Reading a response"; reading.lifetime = .keepAlways; add(reading)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.tabBars.buttons["Search"].waitForExistence(timeout: 30))
        app.tabBars.buttons["Search"].tap()
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 30)); search.tap(); search.typeText("Past Lives")
        let film = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Past Lives")).firstMatch
        XCTAssertTrue(film.waitForExistence(timeout: 30)); film.tap()
        let about = app.buttons["More about this film"]
        for _ in 0..<6 { if about.exists && about.isHittable { break }; app.swipeUp() }
        XCTAssertTrue(about.waitForExistence(timeout: 30)); about.tap()
        let less = app.buttons["Show less"]
        for _ in 0..<6 { if less.exists && less.isHittable { break }; app.swipeUp() }
        let expanded = XCTAttachment(screenshot: app.screenshot()); expanded.name = "Optional film details"; expanded.lifetime = .keepAlways; add(expanded)
        less.tap()
        let addResponse = app.buttons["Add response"]
        for _ in 0..<6 { if addResponse.exists && addResponse.isHittable { break }; app.swipeDown() }
        XCTAssertTrue(addResponse.waitForExistence(timeout: 30)); addResponse.tap()
        if app.alerts.buttons["Discard draft and start new"].waitForExistence(timeout: 2) {
            app.alerts.buttons["Discard draft and start new"].tap()
        }
        let note = app.textViews["response-note"].exists ? app.textViews["response-note"] : app.textFields["response-note"]
        XCTAssertTrue(note.waitForExistence(timeout: 30)); note.tap(); note.typeText(noteText)
        if app.toolbars.buttons["Done"].exists { app.toolbars.buttons["Done"].tap() }
        let feeling = app.buttons["feeling-sad"]
        for _ in 0..<8 { if feeling.exists && feeling.isHittable { break }; app.swipeUp() }
        XCTAssertTrue(feeling.waitForExistence(timeout: 30))
        feeling.tap()
        let composer = XCTAttachment(screenshot: app.screenshot()); composer.name = "Composer"; composer.lifetime = .keepAlways; add(composer)
        let save = app.buttons["save-response"]
        XCTAssertTrue(save.waitForExistence(timeout: 30))
        let enabled = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: save)
        XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: 5), .completed, app.debugDescription)
        app.navigationBars.buttons["Cancel"].tap()
        XCTAssertTrue(app.buttons["Keep draft"].waitForExistence(timeout: 30)); app.buttons["Keep draft"].tap()
        XCTAssertTrue(addResponse.waitForExistence(timeout: 30)); addResponse.tap()
        XCTAssertTrue(app.alerts.buttons["Continue draft"].waitForExistence(timeout: 30))
        app.alerts.buttons["Continue draft"].tap()
        let restoredNote = app.textFields["response-note"]
        XCTAssertTrue(restoredNote.waitForExistence(timeout: 30)); XCTAssertEqual(restoredNote.value as? String, noteText)
        XCTAssertTrue(save.isEnabled)
        save.tap()
        XCTAssertTrue(app.buttons["read-saved-response"].waitForExistence(timeout: 30))
        let receipt = XCTAttachment(screenshot: app.screenshot()); receipt.name = "Saved response"; receipt.lifetime = .keepAlways; add(receipt)
        app.buttons["read-saved-response"].tap()
        XCTAssertTrue(app.staticTexts[noteText].waitForExistence(timeout: 30))
        XCTAssertFalse(app.textFields["response-note"].exists)
        XCTAssertTrue(app.buttons["viewing-history"].waitForExistence(timeout: 30)); app.buttons["viewing-history"].tap()
        XCTAssertTrue(app.buttons["Add another viewing"].waitForExistence(timeout: 30))
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons["open-diary-after-save"].waitForExistence(timeout: 30)); app.buttons["open-diary-after-save"].tap()
        XCTAssertTrue(app.staticTexts[noteText].waitForExistence(timeout: 30))
        let diary = XCTAttachment(screenshot: app.screenshot()); diary.name = "Diary"; diary.lifetime = .keepAlways; add(diary)
        app.terminate(); app.launch()
        XCTAssertTrue(app.tabBars.buttons["Diary"].waitForExistence(timeout: 30)); app.tabBars.buttons["Diary"].tap()
        XCTAssertTrue(app.staticTexts[noteText].waitForExistence(timeout: 30))
    }
}
