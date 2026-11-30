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
private func encoded<T: Encodable>(_ value: T) throws -> [String: Any] {
    try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(value)) as? [String: Any])
}

@Suite struct NotificationListTests {
    @Test func theListDecodesWithWhereEachNotificationLeads() throws {
        let json = #"""
        {"notifications":[
          {"id":9,"kind":"recommendation","category":"direct","title":"ananya thought of you","body":"Past Lives. The quiet ending.","link":{"kind":"suggestion","id":4},"count":1,"read":false,"created_at":"2026-11-29T10:00:00.000Z","actor":{"id":2,"username":"ananya"},"film":{"id":10,"title":"Past Lives","poster_path":"/p.jpg"}},
          {"id":8,"kind":"like","category":"reactions","title":"hiro and 2 others liked your response","body":"Aftersun","link":{"kind":"response","id":31},"count":3,"read":true,"created_at":"2026-11-28T10:00:00.000Z","actor":{"id":3,"username":"hiro"},"film":{"id":11,"title":"Aftersun","poster_path":null}},
          {"id":7,"kind":"follow","category":"reactions","title":"clara follows you","body":"You both wrote about Past Lives.","link":{"kind":"member","username":"clara"},"count":1,"read":true,"created_at":"2026-11-27T10:00:00.000Z","actor":{"id":4,"username":"clara"},"film":null},
          {"id":6,"kind":"question_answers","category":"circle","title":"Today’s question","body":"ananya has answered. An ending you still think about","link":{"kind":"daily","day":"2026-11-27"},"count":1,"read":true,"created_at":"2026-11-27T09:00:00.000Z","actor":null,"film":null},
          {"id":5,"kind":"path","category":"for_you","title":"clara loved Before Sunset","body":"You both felt melancholy after Past Lives.","link":{"kind":"film","id":20},"count":1,"read":true,"created_at":"2026-11-26T09:00:00.000Z","actor":{"id":4,"username":"clara"},"film":{"id":20,"title":"Before Sunset","poster_path":null}},
          {"id":4,"kind":"waiting","category":"return","title":"2 films are waiting for you","body":"From hiro and ananya.","link":{"kind":"suggestions"},"count":2,"read":true,"created_at":"2026-11-25T09:00:00.000Z","actor":null,"film":null},
          {"id":3,"kind":"start","category":"return","title":"Seen any of these?","body":"","link":{"kind":"starter"},"count":1,"read":true,"created_at":"2026-11-24T09:00:00.000Z","actor":null,"film":null},
          {"id":2,"kind":"something_new","category":"later","title":"A thing from the future","body":"","link":{"kind":"a_screen_this_app_lacks","id":1},"count":1,"read":true,"created_at":"2026-11-23T09:00:00.000Z","actor":null,"film":null}],
         "next":2,"unread":1}
        """#
        let list = try decode(NotificationList.self, json)
        #expect(list.unread == 1 && list.next == 2 && list.notifications.count == 8)
        #expect(list.notifications.map(\.link) == [.suggestion(4), .response(31), .member("clara"), .daily("2026-11-27"), .film(20), .suggestions, .starter, .home])
        #expect(list.notifications[0].actor?.username == "ananya" && list.notifications[0].film?.title == "Past Lives" && !list.notifications[0].read)
        #expect(list.notifications[1].count == 3)
    }
    @Test func aTappedNotificationSaysWhichOneAndWhereItLeads() throws {
        let userInfo: [AnyHashable: Any] = ["aps": ["alert": ["title": "x"], "badge": 2],
            "moodie": ["id": 9, "kind": "path", "link": ["kind": "film", "id": 20], "film": ["id": 20, "title": "Before Sunset", "poster_path": "/b.jpg"]] as [String: Any]]
        let payload = try #require(PushPayload(userInfo: userInfo))
        #expect(payload.id == 9 && payload.kind == "path" && payload.link == .film(20))
        #expect(payload.film?.title == "Before Sunset" && payload.film?.posterPath == "/b.jpg")
        let bare = try #require(PushPayload(userInfo: ["moodie": ["id": NSNumber(value: 4), "kind": "follow", "link": ["kind": "member", "username": "clara"]] as [String: Any]]))
        #expect(bare.link == .member("clara") && bare.film == nil)
        // A notification Moodie's server did not send, or a broken one, is not acted on.
        #expect(PushPayload(userInfo: ["aps": ["alert": "hello"]]) == nil)
        #expect(PushPayload(userInfo: ["moodie": ["kind": "path"] as [String: Any]]) == nil)
        #expect(PushPayload(userInfo: ["moodie": ["id": 3] as [String: Any]])?.link == .home)
    }
    @Test func preferencesSayWhatEachSwitchCoversAndSendOnlyWhatChanged() throws {
        let prefs = try decode(NotificationPreferences.self, #"{"push":true,"timezone":"Europe/London","quiet":{"start":22,"end":8},"categories":[{"key":"direct","push":true},{"key":"reactions","push":false},{"key":"return","push":false}]}"#)
        #expect(prefs.allows(.direct) && !prefs.allows(.reactions) && !prefs.allows(.comeBack))
        // A category the server did not mention is on, not off.
        #expect(prefs.allows(.forYou) && prefs.allows(.circle))
        #expect(NotificationCategory.allCases.map(\.rawValue) == ["direct", "reactions", "circle", "for_you", "return"])
        #expect(NotificationCategory.allCases.allSatisfy { !$0.title.isEmpty && $0.explanation.hasSuffix(".") })
        #expect(prefs.quiet.label == "22:00 to 08:00" && prefs.quiet.contains(hour: 23) && prefs.quiet.contains(hour: 3) && !prefs.quiet.contains(hour: 8) && !prefs.quiet.contains(hour: 12))
        #expect(QuietHours(start: 9, end: 9).isOff && QuietHours(start: 9, end: 9).label == "Off" && !QuietHours(start: 9, end: 9).contains(hour: 9))
        #expect(QuietHours(start: 13, end: 15).contains(hour: 14) && !QuietHours(start: 13, end: 15).contains(hour: 15))

        let one = try encoded(NotificationPreferencesChange(category: .comeBack, on: false))
        #expect(one.keys.sorted() == ["categories"] && (one["categories"] as? [String: Bool]) == ["return": false])
        let quiet = try encoded(NotificationPreferencesChange(quiet: QuietHours(start: 23, end: 7)))
        #expect(quiet.keys.sorted() == ["quiet"])
        #expect(try encoded(NotificationPreferencesChange(timezone: "Asia/Kolkata")).keys.sorted() == ["timezone"])
        #expect(try encoded(ReadInput()).isEmpty)
        #expect((try encoded(ReadInput(ids: [3, 4]))["ids"] as? [Int]) == [3, 4])
        let device = try encoded(DeviceInput(token: "ab", environment: "sandbox", timezone: "Europe/London"))
        #expect(device["timezone"] as? String == "Europe/London")
        #expect(try encoded(DeviceInput(token: "ab", environment: "sandbox")).keys.sorted() == ["environment", "token"])
        let today = try decode(Unread.self, #"{"unread":3}"#)
        #expect(today.unread == 3)
    }
}

/// The app's list of events is held against the published contract, which the server's own tests hold against the server.
@Suite struct UsageEventTests {
    private func published() throws -> [String: [String: Any]] {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { root.deleteLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("docs/api/account.openapi.json"))
        let contract = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let schemas = try #require((contract["components"] as? [String: Any])?["schemas"] as? [String: Any])
        let variants = try #require((schemas["UsageEvent"] as? [String: Any])?["oneOf"] as? [[String: Any]])
        var out: [String: [String: Any]] = [:]
        for variant in variants {
            let properties = try #require(variant["properties"] as? [String: Any])
            let name = try #require(((properties["name"] as? [String: Any])?["enum"] as? [String])?.first)
            out[name] = try #require(properties["properties"] as? [String: Any])
        }
        return out
    }
    private let everyEvent: [UsageEvent] = [
        .appOpened(.notification), .screenViewed(.home), .pathShown(on: .home, reason: .shared, position: 0),
        .pathActed(.setAside, on: .list, reason: .landed, position: 3), .pathActed(.saved, on: .afterResponse, reason: .none),
        .introductionActed(.followed, reason: .followsYou), .recipientChosen(suggested: true, position: 1), .recipientChosen(suggested: false),
        .dailyOpened(from: .notification, answered: false), .notificationPermissionAnswered(after: .recommendation, result: .provisional),
        .notificationListOpened(unread: 4), .composerLeft(.recommendation, at: .reason), .searchDone(.people, found: false),
        .tonightActed(.chose, from: .friend, position: 0), .tonightActed(.cleared, from: .none),
    ]
    @Test func everyEventTheAppCanSendIsOnThePublishedListWithAllowedValues() throws {
        let list = try published()
        #expect(Set(everyEvent.map(\.name)) == Set(list.keys))
        for event in everyEvent {
            let shape = try #require(list[event.name])
            let allowed = try #require(shape["properties"] as? [String: [String: Any]])
            let required = Set(shape["required"] as? [String] ?? [])
            #expect(Set(event.properties.keys).isSubset(of: Set(allowed.keys)), "\(event.name)")
            #expect(required.isSubset(of: Set(event.properties.keys)), "\(event.name)")
            for (key, value) in event.properties {
                if case .text(let text) = value { #expect((allowed[key]?["enum"] as? [String])?.contains(text) == true, "\(event.name).\(key)=\(text)") }
                if case .flag = value { #expect(allowed[key]?["type"] as? String == "boolean") }
                if case .number(let number) = value { #expect(allowed[key]?["type"] as? String == "integer" && number >= 0) }
            }
            #expect(UUID(uuidString: event.id) != nil && event.id == event.id.lowercased())
            #expect(ISO8601DateFormatter().date(from: event.at) != nil)
        }
    }
    @Test func theAppsNamesForScreensSurfacesAndReasonsAreTheServers() throws {
        let list = try published()
        func values(_ event: String, _ key: String) -> [String] { ((list[event]?["properties"] as? [String: [String: Any]])?[key]?["enum"] as? [String]) ?? [] }
        #expect(UsageEvent.Screen.allCases.map(\.rawValue) == values("screen_viewed", "screen"))
        #expect(UsageEvent.Surface.allCases.map(\.rawValue) == values("path_shown", "surface"))
        #expect(UsageEvent.Reason.allCases.map(\.rawValue) == values("path_shown", "reason"))
        #expect(UsageEvent.PathAction.allCases.map(\.rawValue) == values("path_acted", "action"))
        // Out-of-range numbers are brought inside what the server accepts instead of being dropped.
        #expect(UsageEvent.pathShown(on: .home, reason: .friend, position: 400).properties["position"] == .number(50))
        #expect(UsageEvent.notificationListOpened(unread: -2).properties["unread"] == .number(0))
        #expect(PathReason.following.usage == .following && PathReason.other.usage == UsageEvent.Reason.none)
        #expect(UsageChoice(nil) == .unset && UsageChoice("on") == .on && UsageChoice("later") == .unset)
    }
}

extension TransportTests {
    private func usageClient() throws -> APIClient {
        let config = URLSessionConfiguration.ephemeral; config.protocolClasses = [StubProtocol.self]
        let vault = TestVault(); try vault.write(.init(token: String(repeating: "c", count: 64), expiresAt: Date().addingTimeInterval(100)))
        return try APIClient(baseURL: URL(string: "https://moodie.example/api")!, credentials: vault, session: URLSession(configuration: config), client: "ios/1.2.0")
    }
    @Test func nothingIsSentUntilThePersonAgreesAndEverythingStopsWhenTheServerSaysNo() async throws {
        let api = try usageClient(), log = UsageLog(api: api)
        let calls = Counter()
        StubProtocol.handler = { request in
            calls.add()
            #expect(request.url?.path == "/api/events" && request.httpMethod == "POST")
            #expect(request.value(forHTTPHeaderField: "X-Moodie-Client") == "ios/1.2.0")
            return (200, [:], Data(#"{"recording":true,"accepted":20}"#.utf8))
        }
        // Not agreed: nothing is held and nothing is sent.
        await log.record(.screenViewed(.home)); await log.send()
        #expect(await log.count == 0 && calls.value == 0)
        // Agreed: events wait until there are twenty, then go together.
        await log.follow(.on)
        for _ in 0..<19 { await log.record(.screenViewed(.home)) }
        #expect(await log.count == 19 && calls.value == 0)
        await log.record(.appOpened(.icon))
        #expect(await log.count == 0 && calls.value == 1)
        // A failure keeps them for the next try.
        StubProtocol.handler = { _ in calls.add(); return (503, [:], Data(#"{"error":"down"}"#.utf8)) }
        await log.record(.screenViewed(.diary)); await log.send()
        #expect(await log.count == 1 && calls.value == 2)
        // The server says this person has not agreed: stop, and drop what was waiting.
        StubProtocol.handler = { _ in calls.add(); return (200, [:], Data(#"{"recording":false,"accepted":0}"#.utf8)) }
        await log.send()
        #expect(await log.count == 0 && calls.value == 3)
        await log.record(.screenViewed(.home)); await log.send()
        #expect(await log.count == 0 && calls.value == 3)
        // Saying no drops anything waiting at once.
        await log.follow(.on); await log.record(.screenViewed(.home)); await log.follow(.off)
        #expect(await log.count == 0)
    }
}
extension TransportTests {
    @Test func theServerCanTellAnOldAppToUpdateAndSayItIsBeingWorkedOn() async throws {
        let api = try usageClient(), seen = Counter()
        await api.observeGate { _ in seen.add() }
        StubProtocol.handler = { _ in (426, [:], Data(#"{"error":"This version of Moodie is no longer supported. Update it to keep going.","code":"update_required","minimum":"1.3.0"}"#.utf8)) }
        await #expect(throws: APIError.updateRequired("This version of Moodie is no longer supported. Update it to keep going.")) { let _: AuthResult = try await api.get("auth/me") }
        StubProtocol.handler = { _ in (503, ["Retry-After": "300"], Data(#"{"error":"Moodie is being moved. Back within the hour.","code":"maintenance"}"#.utf8)) }
        await #expect(throws: APIError.maintenance("Moodie is being moved. Back within the hour.")) { let _: AuthResult = try await api.get("auth/me") }
        #expect(seen.value == 2)
        #expect(APIError.maintenance("Back soon.").errorDescription == "Back soon.")
        // An ordinary failure is not a gate, and neither is a 503 that is not maintenance.
        StubProtocol.handler = { _ in (503, [:], Data(#"{"status":"unavailable","error":"Database is unavailable"}"#.utf8)) }
        await #expect(throws: APIError.server(503, "Database is unavailable")) { let _: AuthResult = try await api.get("auth/me") }
        #expect(seen.value == 2)
    }
    @Test func aServerFailureCarriesItsReferenceAndAMistakeDoesNot() async throws {
        let api = try usageClient()
        StubProtocol.handler = { _ in (500, ["X-Request-Id": "3fa9c2d41b77"], Data(#"{"error":"The request could not be completed. Try again.","reference":"3fa9c2d41b77"}"#.utf8)) }
        await #expect(throws: APIError.server(500, "The request could not be completed. Try again. (Reference 3fa9c2d41b77)")) { try await api.mutate("diary", body: EmptyBody()) }
        StubProtocol.handler = { _ in (400, ["X-Request-Id": "3fa9c2d41b77"], Data(#"{"error":"Choose at least one feeling."}"#.utf8)) }
        await #expect(throws: APIError.server(400, "Choose at least one feeling.")) { try await api.mutate("diary", body: EmptyBody()) }
        StubProtocol.handler = { _ in (500, ["X-Request-Id": "not a reference <b>"], Data(#"{"error":"Failed."}"#.utf8)) }
        await #expect(throws: APIError.server(500, "Failed.")) { try await api.mutate("diary", body: EmptyBody()) }
    }
    @Test func joiningSaysBothThingsAndSessionsAndFeedbackReadAsTheServerWritesThem() throws {
        let joined = try encoded(RegisterInput(email: "a@example.test", username: "a", password: "long-password", acceptTerms: true, confirmAge: true))
        #expect(joined["acceptTerms"] as? Bool == true && joined["confirmAge"] as? Bool == true)
        let needs = try decode(JoinRequirements.self, #"{"minimum_age":16,"terms_version":"2026-11-30"}"#)
        #expect(needs.minimumAge == 16 && needs.termsVersion == "2026-11-30")
        let list = try decode(AccountSessions.self, #"{"sessions":[{"id":4,"app":"ios/1.2.0","signed_in_at":"2026-11-30T10:00:00.000Z","last_seen_at":null,"expires_at":"2026-12-30T10:00:00.000Z","current":true},{"id":2,"app":"web","signed_in_at":"2026-11-20T10:00:00.000Z","last_seen_at":"2026-11-29T10:00:00.000Z","current":false},{"id":1,"app":null,"signed_in_at":"2026-11-01T10:00:00.000Z","last_seen_at":null,"current":false}]}"#)
        #expect(list.sessions.map(\.name) == ["iPhone app 1.2.0", "A web browser", "An app"])
        #expect(list.sessions[0].current && !list.sessions[1].current)
        let feedback = try encoded(FeedbackInput(kind: .idea, message: "Television, please.", screen: "account"))
        #expect(feedback["kind"] as? String == "idea" && feedback["screen"] as? String == "account")
        #expect(try encoded(FeedbackInput(kind: .problem, message: "x")).keys.sorted() == ["kind", "message"])
        #expect(FeedbackInput.Kind.allCases.map(\.title) == ["Something is wrong", "An idea", "Something else"])
    }
}
final class Counter: @unchecked Sendable {
    private let lock = NSLock(); private var n = 0
    func add() { lock.withLock { n += 1 } }
    var value: Int { lock.withLock { n } }
}
