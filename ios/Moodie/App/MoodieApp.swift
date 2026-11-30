import SwiftUI
import MoodieCore

@main
struct MoodieApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    private let state: AppState?
    private let configurationError: String?
    @AppStorage(Appearance.key) private var appearance = Appearance.dark.rawValue
    init() {
        Typeface.applyToBars()
        // Posters and stills are the same files every time: keep them, so a list that was seen once draws at once.
        URLCache.shared = URLCache(memoryCapacity: 48 * 1024 * 1024, diskCapacity: 320 * 1024 * 1024)
        do { state = AppState(api: try AppConfiguration.client()); configurationError = nil }
        catch { state = nil; configurationError = error.localizedDescription }
    }
    var body: some Scene {
        WindowGroup {
            if let state { RootView().environment(state).tint(MoodieTheme.accent).environment(\.font, Font.text(.body)).preferredColorScheme(Appearance.stored(appearance).scheme) }
            else { ContentUnavailableView("Unable to connect", systemImage: "network.slash",
                description: Text(configurationError ?? "Moodie’s service is unavailable.")).preferredColorScheme(.dark) }
        }
    }
}

struct RootView: View {
    @Environment(AppState.self) private var state
    @Environment(\.scenePhase) private var scenePhase
    var body: some View {
        @Bindable var state = state
        Group {
            switch state.session {
            case .loading: LaunchView()
            case .signedOut: AuthView()
            case .signedIn:
                // A new account makes one choice before anything else is shown. The
                // recovery-code sheet comes first so the two never compete.
                if state.user?.aiMode == nil && state.recoveryCode == nil { WelcomeChoiceView() } else { MainTabs() }
            case .unavailable:
                ContentUnavailableView {
                    Label("Couldn’t reconnect", systemImage: "wifi.exclamationmark")
                } description: { Text(state.startupError ?? "Check your connection and try again.") }
                actions: {
                    Button("Try again") { Task { await state.restore() } }.buttonStyle(.borderedProminent)
                    Button("Use another account") { Task { await state.forgetLocalSession() } }
                }
            }
        }
        .task {
            await state.restore()
            // Started by a tap on a notification: go there. Otherwise this was an ordinary opening.
            if state.session == .signedIn, !(await state.openTapped()) { state.log(.appOpened(.icon)) }
        }
        .alert("Couldn’t complete that", isPresented: Binding(get: { state.notice != nil }, set: { if !$0 { state.notice = nil } })) {
            Button("OK", role: .cancel) { state.notice = nil }
        } message: { Text(state.notice ?? "") }
        .sheet(item: $state.composer) { request in ComposerView(request: request).id(request.id) }
        .sheet(isPresented: $state.settingsPresented) { AccountView() }
        .sheet(isPresented: Binding(get: { state.recoveryCode != nil }, set: { if !$0 { state.recoveryCode = nil } })) {
            RecoveryCodeView(code: state.recoveryCode ?? "")
        }
        .onReceive(NotificationCenter.default.publisher(for: .moodieDeviceToken)) { note in
            if let token = note.object as? String { Task { await state.registerDevice(token) } }
        }
        .onReceive(NotificationCenter.default.publisher(for: .moodieNotificationTapped)) { _ in Task { await state.openTapped() } }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active && state.session == .signedIn { state.revision += 1; Task { await state.refreshUnread() } }
            // Leaving: send what was observed, if the person agreed to that. Nothing is kept on the phone.
            if phase == .background { Task { await state.usage.send() } }
        }
        .overlay { if let gate = state.gate { GateView(gate: gate) } }
        .overlay {
            if scenePhase != .active { MoodieTheme.canvas.ignoresSafeArea().overlay { BrandMark(size: 50) } }
        }
    }
}

private struct LaunchView: View {
    var body: some View {
        VStack(spacing: 24) { BrandMark(size: 56); Text("Moodie").font(.display(.largeTitle)); ProgressView() }
            .frame(maxWidth: .infinity, maxHeight: .infinity).background(MoodieTheme.canvas)
    }
}

struct MainTabs: View {
    @Environment(AppState.self) private var state
    var body: some View {
        @Bindable var state = state
        // The same destinations as the web: Home is what people are saying, Tonight is what to watch,
        // Diary is what you watched. Search is the phone's own fifth tab.
        TabView(selection: $state.selectedTab) {
            NavigationStack(path: $state.homePath) { HomeView().appDestinations() }.tabItem { Label("Home", systemImage: "house") }.tag(AppTab.home)
            NavigationStack { TonightView().appDestinations() }.tabItem { Label("Tonight", systemImage: "moon") }.tag(AppTab.tonight)
            NavigationStack { PeopleView().appDestinations() }.tabItem { Label("People", systemImage: "person.2") }.tag(AppTab.people)
            NavigationStack { DiaryView().appDestinations() }.tabItem { Label("Diary", systemImage: "book.closed") }.tag(AppTab.diary)
            NavigationStack { SearchView().appDestinations() }.tabItem { Label("Search", systemImage: "magnifyingglass") }.tag(AppTab.search)
        }
        .sensoryFeedback(.selection, trigger: state.selectedTab)
    }
}
struct MemberRoute: Hashable { let username: String }
struct ResponseRoute: Hashable { let response: FilmResponse }
struct ActivityRoute: Hashable {}
// NotificationsRoute is declared beside its screen.
struct ActivityResponseRoute: Hashable { let id: Int }
struct FilmHistoryRoute: Hashable { let film: Film }
struct SuggestionRoute: Hashable { let id: Int }
struct SuggestionsRoute: Hashable { var personId: Int?; var personName: String? }
// PathsRoute and DailyRoute are declared beside their screens.
extension View {
    func appDestinations() -> some View {
        self.navigationDestination(for: Film.self) { FilmDetailView(film: $0) }
            .navigationDestination(for: MemberRoute.self) { MemberView(username: $0.username) }
            .navigationDestination(for: ResponseRoute.self) { ResponseDetailView(response: $0.response) }
            .navigationDestination(for: ActivityResponseRoute.self) { ActivityResponseView(id: $0.id) }
            .navigationDestination(for: ActivityRoute.self) { _ in ActivityView() }
            .navigationDestination(for: FilmHistoryRoute.self) { FilmHistoryView(film: $0.film) }
            .navigationDestination(for: SuggestionRoute.self) { SuggestionDetailView(id: $0.id) }
            .navigationDestination(for: SuggestionsRoute.self) { SuggestionsView(personId: $0.personId, personName: $0.personName) }
            .navigationDestination(for: PathsRoute.self) { _ in PathsView() }
            .navigationDestination(for: LinksRoute.self) { _ in OwnLinksView() }
            .navigationDestination(for: DailyRoute.self) { DailyView(day: $0.day) }
            .navigationDestination(for: NotificationsRoute.self) { _ in NotificationsView() }
    }
}
