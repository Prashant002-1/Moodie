import SwiftUI
import Observation
import UIKit
import MoodieCore

@MainActor @Observable
final class AppState {
    enum Session { case loading, signedOut, signedIn, unavailable }
    let api: APIClient
    let drafts: DraftStore
    /// What the app observed, sent only for a person who agreed. See docs/ANALYTICS.md.
    let usage: UsageLog
    var session = Session.loading
    var user: Member?
    var startupError: String?
    var notice: String?
    var recoveryCode: String?
    // Small home/search preview. Complete saved history is loaded by its own screen.
    var saved: [SavedFilm] = []
    var savedStatus: [Int: Bool] = [:]
    var savedStatusErrors: [Int: String] = [:]
    var keptRecommendations: [Int: Int] = [:]
    var revision = 0
    var composer: ComposerRequest?
    var settingsPresented = false
    var selectedTab = AppTab.home
    var isMutating = Set<String>()
    /// Unread notifications: the mark on the bell and the number on the app's icon.
    var unread = 0
    /// Home's stack, held here so a tapped notification can go straight to what it is about.
    var homePath = NavigationPath()
    /// Set when the server says this version must update, or that it is being worked on. Shown over everything.
    var gate: APIError?

    init(api: APIClient) {
        self.api = api
        usage = UsageLog(api: api)
        let root = URL.applicationSupportDirectory.appendingPathComponent("Moodie", isDirectory: true)
        drafts = DraftStore(directory: root.appendingPathComponent("Drafts", isDirectory: true))
    }
    func restore() async {
        await api.observeExpiry { @MainActor [weak self] in self?.clearLocalState() }
        await api.observeGate { @MainActor [weak self] gate in self?.gate = gate }
        session = .loading
        do {
            guard try await api.hasCredential() else { session = .signedOut; return }
            let result: AuthResult = try await api.get("auth/me")
            user = result.user; session = .signedIn
            await usage.follow(UsageChoice(user?.usageAnalytics))
            await refreshSaved()
            await refreshUnread()
            // A phone that was already allowed asks Apple for its token again; this never shows a prompt.
            if await PhoneNotifications.allowed(), user?.pushNotifications != false { UIApplication.shared.registerForRemoteNotifications() }
        } catch APIError.signedOut { clearLocalState() }
        catch { startupError = error.localizedDescription; session = .unavailable }
    }
    func accept(_ result: AuthResult) async {
        user = result.user; recoveryCode = result.recoveryCode
        session = .signedIn; revision += 1
        await usage.follow(UsageChoice(user?.usageAnalytics))
        await refreshSaved()
    }
    /// The AI choice belongs to the account, so it is saved on the server, never only on this device.
    func setAIMode(_ mode: AIMode) async throws {
        let result: AuthResult = try await api.send("auth/preferences", method: "PATCH", body: ["aiMode": mode.rawValue])
        user = result.user
    }
    /// Whether Moodie may measure how this person uses it. Saved on the account; saying no deletes what was held.
    func setUsage(_ choice: UsageChoice) async throws {
        guard choice != .unset else { return }
        let result: AuthResult = try await api.send("auth/preferences", method: "PATCH", body: ["usageAnalytics": choice.rawValue])
        user = result.user
        await usage.follow(UsageChoice(user?.usageAnalytics))
    }
    /// Note something the app observed. Dropped at once unless the person agreed.
    func log(_ event: UsageEvent) { Task { await usage.record(event) } }

    func setUnread(_ count: Int) { unread = count; PhoneNotifications.setBadge(count) }
    func refreshUnread() async {
        guard session == .signedIn else { return }
        if let list: NotificationList = try? await api.get("notifications", query: ["limit": "1"]) { setUnread(list.unread) }
    }
    /// Go to what a notification is about, on Home's stack.
    func open(_ link: NotificationLink, film: Film? = nil) {
        composer = nil; settingsPresented = false; selectedTab = .home
        switch link {
        case .suggestion(let id): homePath.append(SuggestionRoute(id: id))
        case .response(let id): homePath.append(ActivityResponseRoute(id: id))
        case .film: if let film { homePath.append(film) } else { homePath.append(PathsRoute()) }
        case .member(let username): homePath.append(MemberRoute(username: username))
        case .daily(let day): homePath.append(DailyRoute(day: day))
        case .suggestions: homePath.append(SuggestionsRoute())
        case .starter, .home: homePath = NavigationPath()
        }
    }
    /// Act on a notification the person tapped, if one is waiting and the app is ready.
    @discardableResult func openTapped() async -> Bool {
        guard session == .signedIn, user?.aiMode != nil, let tapped = TappedNotification.take() else { return false }
        log(.appOpened(.notification))
        switch tapped {
        case .question:
            log(.dailyOpened(from: .reminder, answered: false))
            open(.daily(Day.local()))
        case .server(let payload):
            // Tell the server it was opened: that is what decides how often this kind is sent.
            if let left: Unread = try? await api.send("notifications/\(payload.id)/opened", body: EmptyBody()) { setUnread(left.unread) }
            open(payload.link, film: payload.film)
        }
        return true
    }

    /// The server was being worked on: ask again. If it answers, the screen underneath carries on.
    func retryAfterGate() async {
        gate = nil
        await restore()
    }

    static let deviceTokenKey = "moodie.device-token"
    /// Whether this account wants notifications from people on its phones. Saved on the server.
    func setPushNotifications(_ on: Bool) async throws {
        let result: AuthResult = try await api.send("auth/preferences", method: "PATCH", body: ["pushNotifications": on])
        user = result.user
    }
    /// Tell the server which phone to notify. Called whenever Apple hands over a token.
    func registerDevice(_ token: String) async {
        guard session == .signedIn else { return }
        #if DEBUG
        let environment = "sandbox"
        #else
        let environment = "production"
        #endif
        do {
            try await api.mutate("devices", method: "PUT", body: DeviceInput(token: token, environment: environment, timezone: TimeZone.current.identifier))
            UserDefaults.standard.set(token, forKey: AppState.deviceTokenKey)
        } catch { /* The next launch registers again. */ }
    }
    /// Stop notifying this phone for this account. Best effort: signing out must never fail because of it.
    func forgetDevice() async {
        guard let token = UserDefaults.standard.string(forKey: AppState.deviceTokenKey) else { return }
        try? await api.mutate("devices/\(token)", method: "DELETE", body: EmptyBody())
        UserDefaults.standard.removeObject(forKey: AppState.deviceTokenKey)
    }
    func handle(_ error: Error) {
        if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
        if error as? APIError == .signedOut { clearLocalState() }
        notice = error.localizedDescription
    }
    func clearLocalState() {
        user = nil; saved = []; savedStatus = [:]; savedStatusErrors = [:]; keptRecommendations = [:]; recoveryCode = nil; composer = nil
        settingsPresented = false; selectedTab = .home; session = .signedOut; revision += 1
        homePath = NavigationPath(); setUnread(0)
        Task { await usage.follow(.unset) }
    }
    func signOut() async throws {
        await forgetDevice()
        try await api.mutate("auth/logout", body: EmptyBody())
        if let user { try await drafts.remove(userID: user.id) }
        try await api.clearSession(); clearLocalState()
    }
    func forgetLocalSession() async {
        do {
            if let user { try await drafts.remove(userID: user.id) }
            try await api.clearSession(); clearLocalState()
        } catch { handle(error) }
    }
    func refreshSaved() async {
        let owner = user?.id
        do {
            let result: SavedResult = try await api.get("library/saved", query: ["limit": "12"])
            try Task.checkCancellation(); guard owner == user?.id else { return }
            saved = result.films
        } catch { if owner == user?.id { handle(error) } }
    }
    func isSaved(_ id: Int) -> Bool { savedStatus[id] == true }
    func loadSavedStatus(_ ids: [Int]) async {
        let owner = user?.id, version = revision
        let unique = Array(Set(ids))
        guard !unique.isEmpty, owner != nil else { return }
        for id in unique { savedStatusErrors[id] = nil }
        do {
            for start in stride(from: 0, to: unique.count, by: 100) {
                let batch = Array(unique[start..<min(start + 100, unique.count)])
                let result: LibraryStatusResult = try await api.get("library/status", query: ["movieIds": batch.map(String.init).joined(separator: ",")])
                try Task.checkCancellation(); guard owner == user?.id, version == revision else { return }
                for film in result.films { savedStatus[film.id] = film.saved }
            }
        } catch { if owner == user?.id && !Task.isCancelled { for id in unique { savedStatusErrors[id] = error.localizedDescription } } }
    }
    func toggleSaved(_ film: Film) async {
        let key = "save-\(film.id)", owner = user?.id
        guard isMutating.insert(key).inserted else { return }
        defer { isMutating.remove(key) }
        do {
            // Read current membership before a toggle, never infer it from the preview.
            let status: LibraryStatusResult = try await api.get("library/status", query: ["movieIds": String(film.id)])
            guard owner == user?.id, let current = status.films.first else { return }
            if current.saved { try await api.mutate("library/saved/\(film.id)", method: "DELETE", body: EmptyBody()) }
            else { try await api.mutate("library/saved", body: ["movieId": film.id]) }
            guard owner == user?.id else { return }
            savedStatus[film.id] = !current.saved; revision += 1
            await refreshSaved()
        } catch { if owner == user?.id { handle(error) } }
    }

}

enum AppTab: Hashable { case home, tonight, people, diary, search }

struct ComposerRequest: Identifiable {
    let id = UUID()
    var film: Film?
    var response: FilmResponse?
    var suggestion: FilmSuggestion?
}

struct SuggestionComposerRequest: Identifiable {
    let id = UUID()
    var film: Film?
    var recipient: Member?
    var sourceEntryId: Int?
}

enum AppConfiguration {
    static func client() throws -> APIClient {
        guard let raw = Bundle.main.object(forInfoDictionaryKey: "MoodieAPIURL") as? String,
              let url = URL(string: raw), !raw.contains("$(") else { throw APIError.invalidConfiguration }
        #if DEBUG
        let allowLocalHTTP = true
        #else
        let allowLocalHTTP = false
        #endif
        return try APIClient(baseURL: url,
            credentials: KeychainStore(service: "\(Bundle.main.bundleIdentifier ?? "Moodie").\(url.host ?? "service").\(url.port ?? 443)"),
            allowLocalHTTP: allowLocalHTTP,
            client: "ios/\(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0")")
    }
    static func link(_ key: String) -> URL? {
        guard let raw = Bundle.main.object(forInfoDictionaryKey: key) as? String,
              let url = URL(string: raw), url.scheme == "https", url.host != nil, !raw.contains("$(") else { return nil }
        return url
    }
}
