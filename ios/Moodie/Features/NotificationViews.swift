import SwiftUI
import MoodieCore

struct NotificationsRoute: Hashable {}

/// Everything Moodie has told you, newest first, whether or not it reached this phone.
/// The server writes the words; opening one says it was worth sending.
struct NotificationsView: View {
    @Environment(AppState.self) private var state
    @State private var items: [AppNotification] = []
    @State private var next: Int?
    @State private var loaded = false
    @State private var busy = false
    @State private var error: String?
    var body: some View {
        List {
            ForEach(items) { item in
                Button { Task { await open(item) } } label: { NotificationRow(item: item) }
                    .buttonStyle(.plain).listRowBackground(Color.clear)
                    .accessibilityIdentifier("notification-\(item.id)")
            }
            if let error { InlineError(message: error) { Task { await load() } }.listRowBackground(Color.clear) }
            if !loaded || busy { ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear) }
            if loaded && items.isEmpty && error == nil {
                ContentUnavailableView("Nothing yet", systemImage: "bell",
                    description: Text("When someone sends you a film, replies, follows you or likes what you wrote, it appears here."))
                    .listRowBackground(Color.clear)
            }
            if next != nil { Button("Earlier") { Task { await load(more: true) } }.disabled(busy).listRowBackground(Color.clear) }
            NavigationLink(value: ActivityRoute()) { Text("Everything from your circle").font(.text(.subheadline)) }
                .listRowBackground(Color.clear).accessibilityIdentifier("open-activity")
        }.listStyle(.plain).scrollContentBackground(.hidden).moodieScreen().navigationTitle("Notifications")
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if items.contains(where: { !$0.read }) { Button("Mark all read") { Task { await readAll() } }.disabled(busy) }
                    NavigationLink { NotificationSettingsView() } label: { Label("Notification settings", systemImage: "slider.horizontal.3").labelStyle(.iconOnly) }
                }
            }
            .task(id: state.revision) { await load() }.refreshable { await load() }
            .onAppear { state.log(.notificationListOpened(unread: state.unread)); state.log(.screenViewed(.notifications)) }
    }
    private func load(more: Bool = false) async {
        guard !busy else { return }; busy = true; defer { loaded = true; busy = false }
        do {
            var query = ["limit": "30"]
            if more, let next { query["before"] = String(next) }
            let page: NotificationList = try await state.api.get("notifications", query: query)
            if more { let ids = Set(items.map(\.id)); items += page.notifications.filter { !ids.contains($0.id) } } else { items = page.notifications }
            next = page.next; error = nil
            state.setUnread(page.unread)
        } catch { self.error = error.localizedDescription }
    }
    private func open(_ item: AppNotification) async {
        if let index = items.firstIndex(where: { $0.id == item.id }) { items[index].read = true }
        // Coming in through a notification is what tells Moodie it was worth sending. A failure costs only the mark.
        if let left: Unread = try? await state.api.send("notifications/\(item.id)/opened", body: EmptyBody()) { state.setUnread(left.unread) }
        state.open(item.link, film: item.film)
    }
    private func readAll() async {
        busy = true; defer { busy = false }
        do {
            let left: Unread = try await state.api.send("notifications/read", body: ReadInput())
            for index in items.indices { items[index].read = true }
            state.setUnread(left.unread)
        } catch { state.handle(error) }
    }
}

private struct NotificationRow: View {
    let item: AppNotification
    private static let parser: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter(); formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return formatter
    }()
    private var when: Date? { Self.parser.date(from: item.createdAt) }
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            // Unread is said with a mark and with weight, never with colour alone.
            Circle().fill(item.read ? Color.clear : MoodieTheme.accent).frame(width: 7, height: 7).padding(.top, 8).accessibilityHidden(true)
            if let actor = item.actor { Avatar(name: actor.username) }
            else if let film = item.film { Poster(path: film.posterPath, width: 34, title: film.title) }
            else { Image(systemName: "sparkle").frame(width: 34, height: 34).foregroundStyle(MoodieTheme.secondary).accessibilityHidden(true) }
            VStack(alignment: .leading, spacing: 4) {
                Text(item.title).font(item.read ? .text(.subheadline) : .text(.subheadline, weight: .semibold)).fixedSize(horizontal: false, vertical: true)
                if !item.body.isEmpty { Text(item.body).font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary).lineLimit(3) }
                if let when { Text(when, format: .relative(presentation: .named)).font(.text(.caption)).foregroundStyle(MoodieTheme.secondary) }
            }.frame(maxWidth: .infinity, alignment: .leading)
            if item.actor != nil, let film = item.film { Poster(path: film.posterPath, width: 30, title: film.title) }
        }.padding(.vertical, 6).contentShape(Rectangle())
            .accessibilityElement(children: .combine).accessibilityLabel("\(item.read ? "" : "Unread. ")\(item.title). \(item.body)")
    }
}
