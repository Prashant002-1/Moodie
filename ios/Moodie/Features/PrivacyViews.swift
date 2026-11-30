import SwiftUI
import MoodieCore

/// One plain question, asked once on Home after a few films, with two answers of equal weight.
/// Nothing depends on the answer, and it can be changed in Account.
struct UsageAskCard: View {
    @Environment(AppState.self) private var state
    @State private var busy = false
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("May Moodie measure how you use it?").font(.text(.headline))
            Text("Which screens are opened and what gets used, so we can see what works. Never your words, the films you choose, or anyone you know. Not used for advertising, and not shared with anyone.")
                .font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 12) {
                Button("Yes") { Task { await answer(.on) } }.buttonStyle(.bordered).accessibilityIdentifier("usage-yes")
                Button("No") { Task { await answer(.off) } }.buttonStyle(.bordered).accessibilityIdentifier("usage-no")
            }.disabled(busy)
            Text("You can change this in Account, Your data.").font(.text(.caption)).foregroundStyle(MoodieTheme.secondary)
        }.accessibilityElement(children: .contain).accessibilityIdentifier("usage-ask")
    }
    private func answer(_ choice: UsageChoice) async {
        busy = true; defer { busy = false }
        do { try await state.setUsage(choice) } catch { state.handle(error) }
    }
}

/// Account, Your data: what is measured, and a copy of everything held.
struct PrivacyChoicesView: View {
    @Environment(AppState.self) private var state
    @State private var busy = false
    @State private var file: URL?
    @State private var error: String?
    private var choice: UsageChoice { UsageChoice(state.user?.usageAnalytics) }
    var body: some View {
        Form {
            Section {
                Picker("Measuring", selection: Binding(get: { choice }, set: { value in Task { await set(value) } })) {
                    if choice == .unset { Text("Not answered").tag(UsageChoice.unset) }
                    Text("Yes").tag(UsageChoice.on)
                    Text("No").tag(UsageChoice.off)
                }.pickerStyle(.inline).labelsHidden().disabled(busy)
            } header: { Text("May Moodie measure how you use it?") }
            footer: {
                Text(choice == .off
                    ? "Nothing is counted for your account. What was held has been deleted."
                    : "With Yes, Moodie records which screens are opened and what gets used. Never your words, the films you choose, or anyone you know. Until you say No, it counts the days you use it. None of it is used for advertising or shared with anyone, and it is deleted after 13 months.")
            }
            Section {
                if let file { ShareLink("Save or share the file", item: file).accessibilityIdentifier("share-export") }
                else { Button(busy ? "Preparing…" : "Download my data") { Task { await export() } }.disabled(busy).accessibilityIdentifier("download-data") }
            } header: { Text("Your data") }
            footer: { Text("A file with everything Moodie holds about your account.") }
            if let error { Section { InlineError(message: error) } }
        }.scrollContentBackground(.hidden).moodieScreen().navigationTitle("Your data").navigationBarTitleDisplayMode(.inline)
    }
    private func set(_ value: UsageChoice) async {
        guard value != .unset, value != choice else { return }
        busy = true; error = nil; defer { busy = false }
        do { try await state.setUsage(value) } catch { self.error = error.localizedDescription }
    }
    private func export() async {
        busy = true; error = nil; defer { busy = false }
        do {
            let data = try await state.api.raw("auth/export")
            // Written where the system clears it, and only so the share sheet has a file to hand over.
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("moodie-\(state.user?.username ?? "account").json")
            try data.write(to: url, options: [.atomic, .completeFileProtection])
            file = url
        } catch { self.error = error.localizedDescription }
    }
}
