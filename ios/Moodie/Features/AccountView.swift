import SwiftUI
import MoodieCore

struct AccountView: View {
    @Environment(AppState.self) private var state
    @State private var bio = ""
    @State private var busy = false
    @State private var saved = false
    @State private var error: String?
    @State private var signingOut = false
    @State private var loaded = false
    @State private var discardChanges = false
    @FocusState private var editingBio: Bool
    @AppStorage(Appearance.key) private var appearance = Appearance.dark.rawValue
    private var hasChanges: Bool { bio != (state.user?.bio ?? "") }
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 14) {
                        Avatar(name: state.user?.username ?? "", size: 50)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(state.user?.username ?? "").font(.text(.headline))
                            Text(state.user?.email ?? "").font(.text(.subheadline)).foregroundStyle(MoodieTheme.secondary).privacySensitive()
                        }
                    }.padding(.vertical, 8)
                    TextField("A little about you", text: $bio, axis: .vertical).lineLimit(3...5)
                        .focused($editingBio)
                        .accessibilityLabel("Bio").accessibilityIdentifier("account-bio").disabled(busy)
                    HStack {
                        if bio.count > 200 { Text("\(bio.count)/240").font(.text(.caption)).foregroundStyle(MoodieTheme.secondary) }
                        Spacer()
                        Button(saved ? "Saved" : "Save profile") { Task { await save() } }.disabled(busy || bio.count > 240 || bio == (state.user?.bio ?? ""))
                    }
                } header: { Text("Profile") }
                if let user = state.user {
                    Section {
                        NavigationLink(value: MemberRoute(username: user.username)) { Label("Your public profile", systemImage: "person.crop.rectangle") }
                    }
                }
                Section {
                    NavigationLink { AIModeSettingsView() } label: {
                        LabeledContent("AI", value: state.user?.aiMode == "on" ? "On" : "Off")
                    }.accessibilityIdentifier("account-ai")
                } footer: { Text("Moodie runs on people either way. This decides whether AI is part of your account.") }
                Section {
                    Picker("Appearance", selection: $appearance) {
                        ForEach(Appearance.allCases) { choice in Text(choice.title).tag(choice.rawValue) }
                    }.accessibilityIdentifier("account-appearance")
                } footer: { Text("Dark is how Moodie is meant to look: a room with the lights down.") }
                Section {
                    NavigationLink("Notifications") { NotificationSettingsView() }.accessibilityIdentifier("account-notifications")
                    NavigationLink("Your data") { PrivacyChoicesView() }.accessibilityIdentifier("account-data")
                    NavigationLink("Where you’re signed in") { SessionsView() }.accessibilityIdentifier("account-sessions")
                    NavigationLink("Send feedback") { FeedbackView() }.accessibilityIdentifier("account-feedback")
                }
                Section("Account") {
                    NavigationLink("Change password") { PasswordView() }
                    NavigationLink("Blocked people") { BlockedPeopleView() }
                    Button("Sign out") { signingOut = true }.disabled(busy)
                }
                Section("About") {
                    NavigationLink("Privacy") { PolicyView(kind: .privacy) }
                    NavigationLink("Terms") { PolicyView(kind: .terms) }
                    NavigationLink("Community guidelines") { PolicyView(kind: .community) }
                    if let support = AppConfiguration.link("MoodieSupportURL") { Link("Contact support", destination: support) }
                    NavigationLink("Credits") { CreditsView() }
                    LabeledContent("Version", value: "\(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0") (\(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"))")
                }
                Section {
                    NavigationLink { DeleteAccountView() } label: { Text("Delete account").foregroundStyle(.red) }
                }
                if let error { Section { InlineError(message: error) } }
            }.scrollContentBackground(.hidden).scrollDismissesKeyboard(.interactively).moodieScreen().navigationTitle("Account").navigationBarTitleDisplayMode(.inline).appDestinations()
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) { Button("Done") {
                        editingBio = false
                        if hasChanges { discardChanges = true } else { state.settingsPresented = false }
                    }.disabled(busy) }
                    if editingBio { ToolbarItemGroup(placement: .keyboard) {
                        Spacer(); Button("Done") { editingBio = false }
                    } }
                }
                .interactiveDismissDisabled(hasChanges || busy)
                .onAppear { if !loaded { bio = state.user?.bio ?? ""; loaded = true } }
                .onChange(of: bio) { _, _ in if hasChanges { saved = false } }
                .alert("Keep your profile changes?", isPresented: $discardChanges) {
                    Button("Keep editing", role: .cancel) { }
                    Button("Discard changes", role: .destructive) {
                        // A sheet can retain its state during a quick re-presentation.
                        bio = state.user?.bio ?? ""; loaded = false; state.settingsPresented = false
                    }
                    Button("Save changes") { Task { if await save() { state.settingsPresented = false } } }.disabled(bio.count > 240)
                }
                .confirmationDialog("Sign out of Moodie?", isPresented: $signingOut, titleVisibility: .visible) {
                    Button("Sign out") { Task { await signOut() } }
                } message: { Text("Your diary is saved to your account. Any draft on this device will be removed.") }
        }
    }
    @discardableResult private func save() async -> Bool {
        busy = true; error = nil; defer { busy = false }
        do { let result: AuthResult = try await state.api.send("auth/profile", method: "PATCH", body: ["bio": bio]); state.user = result.user; bio = result.user.bio ?? ""; saved = true; state.revision += 1; return true }
        catch { self.error = error.localizedDescription; return false }
    }
    private func signOut() async {
        busy = true; defer { busy = false }
        do { try await state.signOut() } catch { self.error = error.localizedDescription }
    }
}

struct PasswordView: View {
    @Environment(AppState.self) private var state
    @State private var current = ""
    @State private var password = ""
    @State private var confirm = ""
    @State private var busy = false
    @State private var error: String?
    @State private var success = false
    var body: some View {
        Form {
            Section {
                SecureField("Current password", text: $current).textContentType(.password)
                SecureField("New password", text: $password).textContentType(.newPassword)
                SecureField("Repeat new password", text: $confirm).textContentType(.newPassword)
            } footer: { Text("Use at least 10 characters. Changing your password signs out your other sessions.") }
            Button("Change password") { Task { await change() } }.disabled(busy || current.isEmpty || password.count < 10 || password.count > 128 || password != confirm)
            if busy { ProgressView() }
            if let error { InlineError(message: error) }
            if success { Label("Password changed", systemImage: "checkmark.circle") }
        }.navigationTitle("Change password").navigationBarTitleDisplayMode(.inline)
    }
    private func change() async {
        busy = true; error = nil; success = false; defer { busy = false }
        do {
            try await state.api.mutate("auth/password", body: ["currentPassword": current, "password": password])
            current = ""; password = ""; confirm = ""; success = true
        } catch { self.error = error.localizedDescription }
    }
}

struct DeleteAccountView: View {
    @Environment(AppState.self) private var state
    @State private var password = ""
    @State private var confirm = false
    @State private var busy = false
    @State private var error: String?
    var body: some View {
        Form {
            Section {
                Text("Delete your account").font(.display(.title2))
                Text("This permanently removes your account, diary, photos, saved films, follows, likes, and comments. This cannot be undone.")
                SecureField("Confirm with your password", text: $password).textContentType(.password)
            }
            Button("Delete my account", role: .destructive) { confirm = true }.disabled(password.isEmpty || busy)
            if busy { ProgressView("Deleting account…") }
            if let error { InlineError(message: error) }
        }.navigationTitle("Delete account").navigationBarTitleDisplayMode(.inline)
            .alert("Permanently delete your account?", isPresented: $confirm) {
                Button("Keep account", role: .cancel) { }
                Button("Delete account", role: .destructive) { Task { await remove() } }
            } message: { Text("All your Moodie data will be removed.") }
    }
    private func remove() async {
        busy = true; error = nil; defer { busy = false }
        do {
            try await state.api.mutate("auth/account", method: "DELETE", body: ["password": password])
            if let id = state.user?.id { try? await state.drafts.remove(userID: id) }
            try await state.api.clearSession(); password = ""; state.clearLocalState()
        } catch { self.error = error.localizedDescription }
    }
}

enum PolicyKind { case privacy, community, terms }
struct PolicyView: View {
    let kind: PolicyKind
    private var title: String { kind == .privacy ? "Privacy" : kind == .terms ? "Terms of use" : "Community guidelines" }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                switch kind {
                case .privacy: privacy
                case .community: community
                case .terms: terms
                }
            }.padding(24).frame(maxWidth: 620).frame(maxWidth: .infinity).textSelection(.enabled)
        }.moodieScreen().navigationTitle(title).navigationBarTitleDisplayMode(.inline)
    }
    @ViewBuilder private var privacy: some View {
        Text("Your diary belongs to you.").font(.display(.title))
        Text("Moodie stores your account email, username, profile, film responses, selected feelings, saved films, and social activity to provide the service.")
        Text("New responses default to private. Private notes and photos are not shown to other people. Your selected feelings can help find connections with public responses to films you’ve both seen.")
        Text("If you make a link to a film for someone who is not on Moodie, whoever is given that link can read your username, the film and what you wrote for them, without an account. Nothing else of yours is shown, the link stops working after 60 days, and you can take it back sooner in Recommendations.")
        Text("Photos are optional. Moodie does not analyze faces, infer emotions from photos, or use photos for recommendations. The photo picker shares only the image you select.")
        Text("Your session is kept in this device’s Keychain. Unsaved drafts stay on this device and are excluded from backup. Signing out removes local drafts. Moodie does not include advertising or tracking SDKs.")
        Text("Moodie counts the days you use it, to know how many people do. If you agree in Account, Your data, it also records which screens are opened and what gets used, never your words, films or the people you know. Say no there and nothing is counted, and what was held is deleted. Counted days and usage records are deleted after 13 months.")
        Text("You can edit or delete a response in Diary. You can download everything Moodie holds about you in Account, Your data. Delete your account in Account to remove your account and associated content.")
        if let url = AppConfiguration.link("MoodiePrivacyURL") { Link("Read the full privacy policy", destination: url) }
    }
    @ViewBuilder private var community: some View {
        Text("Make room for a different response.").font(.display(.title))
        Text("Speak from your own experience. A film can mean something different to someone else.")
        Text("Harassment, threats, hate speech, sexual exploitation, graphic violence, spam, and sharing someone’s private information are not allowed. Only upload images you have the right to share.")
        Text("Report a response, comment, or person from their options menu. Reports are sent for review. Blocking a person removes their content from your experience and prevents direct interaction.")
        Text("Content that breaks these guidelines may be removed. Accounts that repeatedly violate them may be restricted.")
        if let url = AppConfiguration.link("MoodieSupportURL") { Link("Contact support", destination: url) }
    }
    // The same words as the web's terms page. A draft until the owner has reviewed them.
    @ViewBuilder private var terms: some View {
        Text("In effect from 30 November 2026.").font(.text(.caption)).foregroundStyle(MoodieTheme.secondary)
        Text("Moodie is a place to keep what films made you feel, and to pass films between people. By creating an account you agree to these terms.")
        clause("Who can use Moodie", "You must be old enough to join, as stated when you sign up, and you must give a real email address that is yours. One person, one account. Keep your password and your recovery code to yourself.")
        clause("What you post", "What you write and upload stays yours. You give Moodie permission to store it and to show it to the people you chose: only you for a private response, anyone on Moodie for a public one, and the person you sent it to for a recommendation or a reply. That permission ends when you delete the thing or your account. Only post what you have the right to share. Do not upload photos of other people without their agreement.")
        clause("How to behave", "Follow the community guidelines. There is no tolerance for harassment, threats, hate, sexual content involving minors, or content that is illegal. You can report anything you see and block anyone. Reports are reviewed, and content that breaks the guidelines is removed. An account that breaks them may be restricted or closed.")
        clause("What Moodie may do", "Moodie may remove content, restrict or close accounts that break these terms, and change or stop parts of the service. Where it is practical you will be told beforehand.")
        clause("Leaving", "You can delete your account at any time in Account. Your diary, photos, recommendations and everything else tied to it are deleted with it. You can download a copy first in Account, Your data.")
        clause("No promises", "Moodie is offered as it is. It may be unavailable at times, and what people write on it is theirs, not Moodie’s. Film information comes from TMDB and may be wrong or incomplete.")
        clause("Changes to these terms", "If these terms change in a way that matters, you will be told in the app before the change takes effect.")
    }
    private func clause(_ heading: String, _ words: String) -> some View {
        VStack(alignment: .leading, spacing: 6) { Text(heading).font(.text(.headline)); Text(words) }
    }
}
struct CreditsView: View {
    var body: some View {
        List {
            Section("Film information") {
                Image("TMDB").resizable().scaledToFit().frame(width: 88, height: 62).accessibilityLabel("TMDB")
                Text("This product uses the TMDB API but is not endorsed or certified by TMDB.")
                Link("The Movie Database", destination: URL(string: "https://www.themoviedb.org")!)
            }
            Section("Typefaces") {
                Text("Fraunces, by Undercase Type and the Fraunces project authors, and Geist, by Vercel and the Geist project authors. Both are used under the SIL Open Font License 1.1.")
                Link("SIL Open Font License", destination: URL(string: "https://openfontlicense.org")!)
            }
            Section("Made for how films feel") { Text("Moodie connects films through people’s first-person responses and the feelings they choose to share.") }
        }.navigationTitle("Credits")
    }
}
