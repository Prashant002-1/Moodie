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

@Suite struct TonightTests {
    @Test func theHandSaysWhoEachFilmCameThroughAndWhatIsWaiting() throws {
        let json = #"""
        {"day":"2026-11-30","pick":null,"last":null,"films":[
          {"film":{"id":10,"title":"Past Lives","release_date":"2023-06-02","poster_path":"/a.jpg","backdrop_path":"/b.jpg","runtime":106,"overview":"Two friends."},"source":"friend","person":{"id":2,"username":"hiro"},"words":"The last scene stayed with me.","why":"","suggestion_id":7,"due":true},
          {"film":{"id":11,"title":"Before Sunset","release_date":"2004-07-02","poster_path":null,"backdrop_path":null,"runtime":80,"overview":""},"source":"people","person":{"id":3,"username":"clara"},"words":"","why":"You loved Aftersun, which came from clara.","suggestion_id":null,"due":false},
          {"film":{"id":12,"title":"Perfect Days","release_date":null,"poster_path":null,"backdrop_path":null,"runtime":null,"overview":""},"source":"found","person":{"id":4,"username":"elena"},"words":"","why":"","suggestion_id":9,"due":false},
          {"film":{"id":13,"title":"Scream","release_date":null,"poster_path":null,"backdrop_path":null,"runtime":45,"overview":""},"source":"saved","person":null,"words":"","why":"","suggestion_id":null,"due":false},
          {"film":{"id":14,"title":"Later","release_date":null,"poster_path":null,"backdrop_path":null,"runtime":null,"overview":""},"source":"a_source_from_the_future","person":null,"words":"","why":"","suggestion_id":null,"due":false}]}
        """#
        let hand = try decode(Tonight.self, json)
        #expect(hand.films.map(\.through) == ["hiro thought of you", "Through clara", "Found through elena", "You saved this", "You saved this"])
        #expect(hand.films.map(\.source) == [.friend, .people, .found, .saved, .saved])
        #expect(hand.films[0].due && hand.films[0].suggestionId == 7)
        #expect(hand.films.map(\.film.length) == ["1h 46m", "1h 20m", nil, "45m", nil])
        #expect(hand.waitingLine == "5 films are waiting, through hiro, clara, 1 more and 2 you saved.")
        #expect(try decode(Tonight.self, #"{"day":"2026-11-30","pick":null,"last":null,"films":[]}"#).waitingLine == nil)
    }
    @Test func theChoiceSaysWhetherThereIsSomeoneToTellAndTheRequestSaysSoOnlyWhenAsked() throws {
        let json = #"""
        {"day":"2026-11-30","last":null,"films":[],"pick":{"day":"2026-11-30","film":{"id":10,"title":"Past Lives","release_date":"2023-06-02","poster_path":null,"backdrop_path":null,"runtime":106,"overview":""},
          "suggestion_id":7,"person":{"id":2,"username":"hiro"},"can_tell":true,"told":false,"words":"The last scene.","logged":false,"picked_at":"2026-11-30T19:00:00.000Z"}}
        """#
        let pick = try #require(try decode(Tonight.self, json).pick)
        #expect(pick.canTell && !pick.told && pick.through == "hiro thought of you")
        let quiet = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(TonightChoiceInput(day: "2026-11-30", movieId: 10, suggestionId: 7))) as? [String: Any])
        #expect(quiet["tell"] as? Bool == false && quiet["movieId"] as? Int == 10 && quiet["suggestionId"] as? Int == 7)
        // Today from a server that has no Tonight still decodes.
        let today = try decode(TonightChoices.self, #"{"pick":null,"last":null}"#)
        #expect(today.pick == nil && today.last == nil)
        #expect(UsageEvent.tonightActed(.chose, from: .friend, position: 90).properties["position"] == .number(50))
    }
}

@Suite(.enabled(if: ProcessInfo.processInfo.environment["MOODIE_PREVIEW_API"] != nil))
struct LiveTonightTests {
    @Test func theSampleAccountIsDealtAHandChoosesAFilmAndTakesItBack() async throws {
        let base = try #require(ProcessInfo.processInfo.environment["MOODIE_PREVIEW_API"])
        let api = try APIClient(baseURL: URL(string: base)!, credentials: TestVault(), allowLocalHTTP: true, client: "ios/0.0.0-test")
        let _: AuthResult = try await api.send("auth/login", body: SignInInput(identifier: "ios_viewer", password: "native-test-password"))
        let day = Day.local()
        let hand: Tonight = try await api.get("tonight", query: ["day": day])
        #expect(!hand.films.isEmpty && hand.films.count <= 5 && hand.waitingLine != nil)
        #expect(Set(hand.films.map(\.id)).count == hand.films.count)
        let first = try #require(hand.films.first)
        let chosen: Tonight = try await api.send("tonight/pick", method: "PUT", body: TonightChoiceInput(day: day, movieId: first.film.id, suggestionId: first.suggestionId))
        #expect(chosen.pick?.film.id == first.film.id && chosen.pick?.told == false)
        #expect(!chosen.films.contains { $0.id == first.id })
        let today: Today = try await api.get("today", query: ["day": day])
        #expect(today.tonight?.pick?.film.id == first.film.id)
        let cleared: Tonight = try await api.request("tonight/pick", method: "DELETE", query: ["day": day])
        #expect(cleared.pick == nil && cleared.films.contains { $0.id == first.id })
    }
}
