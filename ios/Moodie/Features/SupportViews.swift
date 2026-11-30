import SwiftUI
import MoodieCore

/// Account, Send feedback: a few words to the people who make Moodie.
struct FeedbackView: View {
    @Environment(AppState.self) private var state
    @Environment(\.dismiss) private var dismiss
    @State private var kind = FeedbackInput.Kind.problem
    @State private var message = ""
    @State private var busy = false
    @State private var sent = false
    @State private var error: String?
    private var words: String { message.trimmingCharacters(in: .whitespacesAndNewlines) }
    var body: some View {
        Form {
            Section {
                Picker("What is it?", selection: $kind) {
                    ForEach(FeedbackInput.Kind.allCases) { Text($0.title).tag($0) }
                }.pickerStyle(.inline).labelsHidden()
            }
            Section {
                TextField("What would you like to say?", text: $message, axis: .vertical).lineLimit(5...12)
                    .accessibilityIdentifier("feedback-message")
            } footer: { Text("It goes to the people who make Moodie, with your username and which version of the app you sent it from.") }
            if let error { Section { InlineError(message: error) } }
            if sent { Section { Label("Thank you. It has been sent.", systemImage: "checkmark").foregroundStyle(MoodieTheme.secondary) } }
        }.scrollContentBackground(.hidden).moodieScreen().navigationTitle("Send feedback").navigationBarTitleDisplayMode(.inline)
            .disabled(busy)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") { Task { await send() } }.disabled(words.isEmpty || words.count > 4000 || busy).accessibilityIdentifier("feedback-send")
                }
            }
    }
    private func send() async {
        busy = true; error = nil; sent = false; defer { busy = false }
        do {
            try await state.api.mutate("feedback", body: FeedbackInput(kind: kind, message: words, screen: "account"))
            // The words are cleared only once they have gone.
            message = ""; sent = true
        } catch { self.error = error.localizedDescription }
    }
}

/// Account, Where you're signed in: each place, and a way to sign another one out.
struct SessionsView: View {
    @Environment(AppState.self) private var state
    @State private var sessions: [AccountSession] = []
    @State private var loaded = false
    @State private var busy = false
    @State private var error: String?
    private static let parser: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter(); formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]; return formatter
    }()
    var body: some View {
        List {
            Section {
                ForEach(sessions) { session in
                    HStack {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(session.current ? "\(session.name), this one" : session.name)
                            if let date = Self.parser.date(from: session.signedInAt) {
                                Text("Signed in \(date.formatted(date: .abbreviated, time: .omitted))").font(.caption).foregroundStyle(MoodieTheme.secondary)
                            }
                        }
                        Spacer()
                        if !session.current { Button("Sign out") { Task { await end(String(session.id)) } }.disabled(busy) }
                    }
                }
                if !loaded { ProgressView().frame(maxWidth: .infinity) }
            } footer: { Text("Signing out here ends that session at once. To sign out of this one, use Sign out in Account.") }
            if sessions.count > 1 {
                Section { Button("Sign out everywhere else", role: .destructive) { Task { await end("others") } }.disabled(busy) }
            }
            if let error { Section { InlineError(message: error) { Task { await load() } } } }
        }.scrollContentBackground(.hidden).moodieScreen().navigationTitle("Where you’re signed in").navigationBarTitleDisplayMode(.inline)
            .task { await load() }
    }
    private func load() async {
        do { let found: AccountSessions = try await state.api.get("auth/sessions"); sessions = found.sessions; error = nil }
        catch { self.error = error.localizedDescription }
        loaded = true
    }
    private func end(_ which: String) async {
        busy = true; defer { busy = false }
        do { let _: SessionsEnded = try await state.api.request("auth/sessions/\(which)", method: "DELETE"); await load() }
        catch { self.error = error.localizedDescription }
    }
}

/// Shown over everything when the server says this version must be updated, or that it is being worked on.
struct GateView: View {
    @Environment(AppState.self) private var state
    let gate: APIError
    private var mustUpdate: Bool { if case .updateRequired = gate { return true }; return false }
    var body: some View {
        VStack(spacing: 18) {
            BrandMark(size: 50)
            Text(mustUpdate ? "Time to update" : "Back soon").font(.system(.title, design: .serif))
            Text(gate.localizedDescription).font(.subheadline).foregroundStyle(MoodieTheme.secondary).multilineTextAlignment(.center)
            // Nothing can be done about an old version from inside it; maintenance can simply be tried again.
            if !mustUpdate { Button("Try again") { Task { await state.retryAfterGate() } }.buttonStyle(.bordered) }
        }.padding(32).frame(maxWidth: .infinity, maxHeight: .infinity).background(MoodieTheme.canvas)
            .accessibilityIdentifier(mustUpdate ? "gate-update" : "gate-maintenance")
    }
}
