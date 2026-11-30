import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import Testing
@testable import MoodieCore

private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
    let decoder = JSONDecoder(); decoder.keyDecodingStrategy = .convertFromSnakeCase
    return try decoder.decode(type, from: Data(json.utf8))
}
private let film = #"{"id":10,"title":"Past Lives","release_date":"2023-06-02","poster_path":"/p.jpg"}"#

@Suite struct DiscoverySentenceTests {
    @Test func aFilmThroughPeopleReadsAsSentencesAndNeverAsAScore() throws {
        let json = #"""
        {"films":[{"film":{"id":20,"title":"Before Sunset","release_date":"2004-06-16","poster_path":"/b.jpg","overview":""},
          "paths":[
            {"person":{"id":2,"username":"clara"},"response":{"id":31,"note":"I stayed for the credits.","enjoyment":"loved","feelings":["sad","surprised"]},
             "reason":{"kind":"landed","film":{"id":30,"title":"Aftersun","release_date":null,"poster_path":null},"enjoyment":"loved"}},
            {"person":{"id":3,"username":"mina"},"response":{"id":32,"note":"","enjoyment":"liked","feelings":[]},
             "reason":{"kind":"shared","film":\#(film),"feelings":["sad","happy"],"own_response_id":1,"their_response_id":2,"own_enjoyment":"loved","their_enjoyment":"liked"}},
            {"person":{"id":4,"username":"elena"},"response":{"id":33,"note":"","enjoyment":null,"feelings":[]},"reason":{"kind":"following"}}],
          "more":2,"against":[{"id":9,"username":"tariq"}]}],
         "nextOffset":12,"total":40,"connected":true,"diary":9}
        """#
        let page = try decode(FilmsForYou.self, json)
        let item = try #require(page.films.first)
        #expect(page.nextOffset == 12 && page.connected && page.diary == 9)
        #expect(item.paths[0].lead == "clara loved it")
        #expect(item.paths[0].reason.sentence(person: "clara") == "You loved Aftersun, which came from clara.")
        #expect(item.paths[1].reason.sentence(person: "mina") == "You both felt melancholy and joy after Past Lives.")
        #expect(item.paths[2].lead == "elena wrote about it")
        #expect(item.paths[2].reason.sentence(person: "elena") == nil)
        #expect(item.also == "Also mina, elena and 2 more.")
        #expect(item.notFor == "Not for tariq.")
        #expect(item.paths[0].response.feelings == [.sad, .surprised])
        #expect(item.paths[0].reason.film?.title == "Aftersun")
    }
    @Test func sharedFilmsFallBackFromFeelingsToVerdictsToTheBareFact() throws {
        let both = { (own: String, theirs: String, feelings: String) in
            try decode(SharedFilm.self, #"{"film":\#(film),"feelings":\#(feelings),"own_response_id":1,"their_response_id":2,"own_enjoyment":\#(own),"their_enjoyment":\#(theirs)}"#).sentence
        }
        #expect(try both(#""loved""#, #""loved""#, "[]") == "You both loved Past Lives.")
        #expect(try both(#""not_for_me""#, #""not_for_me""#, "[]") == "Neither of you took to Past Lives.")
        #expect(try both(#""mixed""#, #""mixed""#, "[]") == "You both wrote about Past Lives.")
        #expect(try both(#""loved""#, "null", "[]") == "You both wrote about Past Lives.")
        #expect(try both(#""loved""#, #""liked""#, #"["fearful"]"#) == "You both felt tension after Past Lives.")
    }
    @Test func aFriendOfAFriendIsNamedThroughTheFriendAndAnUnknownReasonSaysNothing() throws {
        let friend = try decode(PathReason.self, #"{"kind":"friend","through":[{"id":2,"username":"clara"},{"id":3,"username":"hiro"},{"id":4,"username":"jo"}]}"#)
        #expect(friend.sentence(person: "rachel") == "clara, hiro and 1 more follow rachel.")
        #expect(try decode(PathReason.self, #"{"kind":"friend","through":[{"id":2,"username":"clara"}]}"#).sentence(person: "rachel") == "clara follows rachel.")
        let future = try decode(PathReason.self, #"{"kind":"something_new","detail":7}"#)
        #expect(future == .other && future.sentence(person: "x") == nil)
    }
    @Test func peopleToMeetRecipientsVoicesAndTiesSayWhy() throws {
        let people = try decode(Introductions.self, #"{"people":[{"id":5,"username":"rachel","bio":"","following":false,"follows_you":true,"shared":{"film":\#(film),"feelings":["sad"],"own_response_id":1,"their_response_id":2,"own_enjoyment":null,"their_enjoyment":null,"count":3},"mutuals":[{"id":2,"username":"clara"}],"latest":{"response_id":9,"film":\#(film),"enjoyment":"loved"}}]}"#)
        #expect(people.people[0].reasons == ["You both felt melancholy after Past Lives.", "clara follows them.", "Follows you."])
        let recipients = try decode(Recipients.self, #"{"people":[{"id":3,"username":"chloe","bio":"","reason":{"kind":"returned","film":\#(film),"enjoyment":"liked"}},{"id":4,"username":"jo","bio":"New here.","reason":null}],"wrote":[{"id":2,"username":"ananya"}]}"#)
        #expect(recipients.people[0].why == "Liked Past Lives when you sent it.")
        #expect(recipients.people[1].why == nil && recipients.wrote.first?.username == "ananya")
        let voice = { (id: Int, name: String, verdict: String) in #"{"person":{"id":\#(id),"username":"\#(name)"},"response":{"id":\#(id),"note":"","enjoyment":\#(verdict),"feelings":[]},"reason":{"kind":"following"}}"# }
        let voices = try decode(FilmVoices.self, #"{"voices":[\#(voice(1, "hiro", #""loved""#)),\#(voice(2, "ananya", #""liked""#)),\#(voice(3, "chloe", #""liked""#)),\#(voice(4, "tariq", #""mixed""#)),\#(voice(5, "jo", "null"))]}"#)
        #expect(voices.sentence == "hiro loved it. ananya and chloe liked it. tariq had mixed feelings. jo wrote about it.")
        let tie = try decode(Tie.self, #"{"shared":null,"mutuals":[],"landed":{"film":\#(film),"enjoyment":"loved"},"returned":{"film":\#(film),"enjoyment":"liked"}}"#)
        #expect(tie.sentences(person: "clara") == ["You loved Past Lives, which came from clara.", "clara liked Past Lives when you sent it."])
    }
}

@Suite struct TodayTests {
    @Test func todayDecodesAndSaysWhatIsWaitingInWords() throws {
        let json = #"""
        {"day":"2026-11-29","question":{"id":"ending-stays","prompt":"An ending you still think about","answered":false,"mine":null,"friends":[{"id":2,"username":"ananya"}],"total":3},
         "waiting":{"to_watch":2,"reminders_due":1,"to_reply":0},"activity":{"unseen":4,"new_responses":7,"seen_at":null},
         "memory":{"years":1,"months":0,"entry":{"id":5,"movie_id":10,"title":"Past Lives","poster_path":null,"release_date":"2023-06-02","watched_on":"2025-11-29","enjoyment":"loved","note":""}},
         "film":null,"diary":9,"connected":true}
        """#
        let today = try decode(Today.self, json)
        #expect(today.question.prompt == "An ending you still think about" && !today.question.answered)
        #expect(today.waiting.lines == ["1 reminder is due", "2 films recommended to you"])
        #expect(today.activity.unseen == 4 && today.activity.newResponses == 7)
        #expect(today.memory?.title == "A year ago today" && today.memory?.entry.film.id == 10)
        #expect(try decode(Memory.self, #"{"years":0,"months":6,"entry":{"id":5,"movie_id":10,"title":"T","poster_path":null,"release_date":null,"watched_on":"2026-05-29","enjoyment":null,"note":""}}"#).title == "Six months ago today")
    }
    @Test func theQuestionNamesWhoAnsweredBeforeYouDoAndGroupsPeopleAfter() throws {
        let hidden = try decode(Daily.self, #"{"day":"2026-11-29","question":{"id":"q","prompt":"A film for a rainy Sunday","lean":"loved"},"open":true,"revealed":false,"mine":null,"answered":{"total":4,"following":[{"id":2,"username":"ananya"},{"id":3,"username":"hiro"}]},"answers":[],"previous":{"day":"2026-11-28","question":{"id":"p","prompt":"A film you saw too young","lean":null},"open":true,"revealed":false,"mine":null,"answered":{"total":0,"following":[]},"answers":[]}}"#)
        #expect(hidden.waitingLine == "ananya, hiro and 2 more have answered.")
        #expect(hidden.question.lean == .loved && hidden.previous?.question.lean == nil)
        let shown = try decode(Daily.self, #"{"day":"2026-11-29","question":{"id":"q","prompt":"P","lean":null},"open":true,"revealed":true,"mine":{"film":\#(film),"created_at":"2026-11-29T10:00:00Z"},"answered":{"total":1,"following":[{"id":2,"username":"ananya"}]},"answers":[{"film":\#(film),"people":[{"id":2,"username":"ananya","following":true}],"you":true,"more":0}]}"#)
        #expect(shown.answers[0].who == "You and ananya" && shown.waitingLine == "ananya has answered.")
        let input = try JSONSerialization.jsonObject(with: JSONEncoder().encode(DailyAnswerInput(day: "2026-11-29", movieId: 10, enjoyment: .loved))) as? [String: Any]
        #expect(input?["movieId"] as? Int == 10 && input?["enjoyment"] as? String == "loved" && input?["day"] as? String == "2026-11-29")
    }
    @Test func feelingsAreWordsInAnOrderAndAFourthIsNotAdded() {
        var feelings = Feelings(ordered: [.fearful, .surprised])
        #expect(feelings.ordered == [.fearful, .surprised] && feelings.fearful == 1 && feelings.surprised == 0.6)
        feelings = feelings.toggling(.happy)
        #expect(feelings.ordered == [.fearful, .surprised, .happy] && feelings.happy == 0.3)
        #expect(feelings.toggling(.sad).ordered == [.fearful, .surprised, .happy])
        // Taking the first word out moves the others up.
        feelings = feelings.toggling(.fearful)
        #expect(feelings.ordered == [.surprised, .happy] && feelings.surprised == 1 && feelings.fearful == 0)
        #expect(Feelings(ordered: [.sad, .sad]).ordered == [.sad])
    }
    @Test func aVerdictAloneIsACompleteShortAnswerAndTheDayIsThePersonsOwn() throws {
        var draft = ResponseDraft(film: Film(id: 1, title: "A film"))
        #expect(draft.validationMessage == "Choose at least one feeling.")
        draft.enjoyment = .loved
        #expect(draft.validationMessage == nil)
        let late = try #require(Day.timestamp(from: "2026-11-30T03:30:00Z"))
        #expect(Day.local(late, in: try #require(TimeZone(identifier: "America/Los_Angeles"))) == "2026-11-29")
        #expect(Day.local(late, in: try #require(TimeZone(identifier: "Asia/Kolkata"))) == "2026-11-30")
        #expect(DeviceInput.hex(Data([0x00, 0xab, 0x10])) == "00ab10")
    }
}

/// Against the disposable preview API with its sample community: `npm run test:native`.
/// The real transport and the real server, so a field the server renames fails here and not on a phone.
@Suite(.enabled(if: ProcessInfo.processInfo.environment["MOODIE_PREVIEW_API"] != nil))
struct LiveDiscoveryTests {
    @Test func theSampleAccountReadsDiscoveryAndTodayThroughTheRealServer() async throws {
        let base = try #require(ProcessInfo.processInfo.environment["MOODIE_PREVIEW_API"])
        let api = try APIClient(baseURL: URL(string: base)!, credentials: TestVault(), allowLocalHTTP: true)
        let auth: AuthResult = try await api.send("auth/login", body: SignInInput(identifier: "ios_viewer", password: "native-test-password"))
        #expect(auth.user.pushNotifications == true)

        let paths: FilmsForYou = try await api.get("discovery/for-you", query: ["limit": "5"])
        #expect(paths.connected && paths.films.count == 5 && paths.nextOffset == 5)
        for item in paths.films {
            #expect(!item.paths.isEmpty && !item.film.title.isEmpty)
            #expect(item.paths.allSatisfy { $0.reason != .other })
        }
        #expect(paths.films.flatMap(\.paths).contains { $0.reason.sentence(person: $0.person.username) != nil })

        let people: Introductions = try await api.get("discovery/introductions", query: ["limit": "6"])
        #expect(!people.people.isEmpty && people.people.allSatisfy { !$0.reasons.isEmpty })
        let recipients: Recipients = try await api.get("discovery/recipients", query: ["movieId": "244786"])
        #expect(recipients.people.contains { $0.why != nil } && recipients.wrote.contains { $0.username == "ananya" })
        let starter: StarterFilms = try await api.get("discovery/starter", query: ["limit": "6"])
        #expect(starter.films.count == 6)
        let voices: FilmVoices = try await api.get("discovery/films/313369/voices")
        #expect(!voices.voices.isEmpty && voices.sentence.hasSuffix("."))
        let tie: Tie = try await api.get("discovery/people/clara/tie")
        #expect(tie.landed?.film.title == "Aftersun" && tie.sentences(person: "clara").first == "You loved Aftersun, which came from clara.")

        let first = try #require(paths.films.first)
        try await api.mutate("discovery/for-you/\(first.film.id)/hidden", method: "PUT", body: EmptyBody())
        let fewer: FilmsForYou = try await api.get("discovery/for-you", query: ["limit": "5"])
        #expect(!fewer.films.contains { $0.film.id == first.film.id })
        let hidden: StarterFilms = try await api.get("discovery/for-you/hidden")
        #expect(hidden.films.map(\.id) == [first.film.id])
        try await api.mutate("discovery/for-you/\(first.film.id)/hidden", method: "DELETE", body: EmptyBody())

        let day = Day.local()
        let today: Today = try await api.get("today", query: ["day": day])
        #expect(today.day == day && !today.question.prompt.isEmpty && today.connected && today.film != nil)
        #expect(today.waiting.toWatch >= 1)
        let daily: Daily = try await api.get("daily", query: ["day": day])
        #expect(daily.open && daily.previous != nil)
        let answered: Daily = try await api.send("daily/answer", method: "PUT", body: DailyAnswerInput(day: day, movieId: 244786))
        #expect(answered.revealed && answered.mine?.film.title == "Whiplash" && answered.answers.first?.you == true)
        let again: Today = try await api.get("today", query: ["day": day])
        #expect(again.question.answered && again.question.mine?.film.id == 244786)
        let cleared: Daily = try await api.request("daily/answer", method: "DELETE", query: ["day": day])
        #expect(cleared.mine == nil && !cleared.revealed)

        let seen: ActivitySeen = try await api.send("discovery/activity/seen", body: EmptyBody())
        #expect(seen.unseen == 0 && seen.seenAt != nil)
        let token = String(repeating: "ab", count: 32)
        try await api.mutate("devices", method: "PUT", body: DeviceInput(token: token, environment: "sandbox"))
        try await api.mutate("devices/\(token)", method: "DELETE", body: EmptyBody())
    }

    @Test func theSampleAccountReadsItsNotificationsSetsWhatArrivesAndChoosesWhatIsMeasured() async throws {
        let base = try #require(ProcessInfo.processInfo.environment["MOODIE_PREVIEW_API"])
        let api = try APIClient(baseURL: URL(string: base)!, credentials: TestVault(), allowLocalHTTP: true, client: "ios/0.0.0-test")
        let _: AuthResult = try await api.send("auth/login", body: SignInInput(identifier: "ios_viewer", password: "native-test-password"))

        let list: NotificationList = try await api.get("notifications", query: ["limit": "50"])
        #expect(!list.notifications.isEmpty && list.notifications.allSatisfy { !$0.title.isEmpty })
        let sent = try #require(list.notifications.first { $0.kind == "recommendation" })
        if case .suggestion = sent.link {} else { Issue.record("A recommendation should lead to its conversation.") }
        #expect(sent.actor != nil && sent.film != nil && sent.category == "direct")
        #expect(list.notifications.contains { $0.kind == "follow" })
        let opened: Unread = try await api.send("notifications/\(sent.id)/opened", body: EmptyBody())
        #expect(opened.unread == list.unread - (sent.read ? 0 : 1))
        let none: Unread = try await api.send("notifications/read", body: ReadInput())
        #expect(none.unread == 0)
        let today: Today = try await api.get("today", query: ["day": Day.local()])
        #expect(today.notifications?.unread == 0)

        let before: NotificationPreferences = try await api.get("notifications/preferences")
        #expect(before.push && NotificationCategory.allCases.allSatisfy { before.allows($0) })
        let off: NotificationPreferences = try await api.send("notifications/preferences", method: "PATCH", body: NotificationPreferencesChange(category: .comeBack, on: false))
        #expect(!off.allows(.comeBack) && off.allows(.direct))
        let quiet: NotificationPreferences = try await api.send("notifications/preferences", method: "PATCH", body: NotificationPreferencesChange(quiet: QuietHours(start: 23, end: 7)))
        #expect(quiet.quiet == QuietHours(start: 23, end: 7))
        try await api.mutate("devices", method: "PUT", body: DeviceInput(token: String(repeating: "ab", count: 32), environment: "sandbox", timezone: "Europe/London"))
        let placed: NotificationPreferences = try await api.get("notifications/preferences")
        #expect(placed.timezone == "Europe/London")
        let _: NotificationPreferences = try await api.send("notifications/preferences", method: "PATCH", body: NotificationPreferencesChange(category: .comeBack, on: true))
        let _: NotificationPreferences = try await api.send("notifications/preferences", method: "PATCH", body: NotificationPreferencesChange(quiet: before.quiet))
        try await api.mutate("devices/\(String(repeating: "ab", count: 32))", method: "DELETE", body: EmptyBody())

        // Joining, sessions and feedback, as the server really answers.
        let needs: JoinRequirements = try await api.get("auth/requirements")
        #expect(needs.minimumAge >= 13 && !needs.termsVersion.isEmpty)
        let places: AccountSessions = try await api.get("auth/sessions")
        #expect(places.sessions.first?.current == true && places.sessions.first?.app == "ios/0.0.0-test")
        try await api.mutate("feedback", body: FeedbackInput(kind: .idea, message: "Sent by the native live test.", screen: "account"))
        // Ending "the others" is not tried here: the other live test is signed in to this same account at the same moment.
        await #expect(throws: APIError.server(404, "That session is not signed in, or it is this one.")) {
            let _: SessionsEnded = try await api.request("auth/sessions/\(places.sessions[0].id)", method: "DELETE")
        }

        // Measuring: refused until the person agrees, kept once they do, and stopped when they say no.
        let log = UsageLog(api: api)
        await log.follow(.on); await log.record(.screenViewed(.notifications)); await log.send()
        #expect(await log.count == 0)
        await log.record(.screenViewed(.home))
        #expect(await log.count == 0, "The server said this account has not agreed, so the app stops holding events.")
        let yes: AuthResult = try await api.send("auth/preferences", method: "PATCH", body: ["usageAnalytics": "on"])
        #expect(UsageChoice(yes.user.usageAnalytics) == .on)
        await log.follow(.on)
        for event in [UsageEvent.appOpened(.icon), .notificationListOpened(unread: 2), .pathActed(.saved, on: .home, reason: .shared, position: 0)] { await log.record(event) }
        await log.send()
        #expect(await log.count == 0)
        let no: AuthResult = try await api.send("auth/preferences", method: "PATCH", body: ["usageAnalytics": "off"])
        #expect(UsageChoice(no.user.usageAnalytics) == .off)
    }
}
