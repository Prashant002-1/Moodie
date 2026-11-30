import SwiftUI
import UIKit
import UserNotifications
import MoodieCore

/// Notifications on this phone. Asked for where they make sense and never at launch.
///
/// What the server sends, and the rules it follows, are in docs/NOTIFICATIONS.md. The reminder for the
/// day's question is scheduled by the phone itself, at a time the person picks, and is off until they turn it on.
enum PhoneNotifications {
    static let questionIdentifier = "moodie.daily-question"

    /// Whether the system currently lets Moodie notify. Never asks.
    static func allowed() async -> Bool {
        let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        return status == .authorized || status == .provisional || status == .ephemeral
    }
    static func denied() async -> Bool {
        await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .denied
    }
    /// Ask once, if the person has not been asked. Returns whether notifications are allowed afterwards.
    static func ask() async -> Bool {
        if await allowed() { return true }
        if await denied() { return false }
        return (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
    }
    /// The number on the app's icon: unread notifications, and nothing else.
    static func setBadge(_ count: Int) {
        Task { try? await UNUserNotificationCenter.current().setBadgeCount(max(0, count)) }
    }
    /// A quiet daily reminder that there is a new question, at the person's chosen time.
    static func scheduleQuestion(hour: Int, minute: Int) async throws {
        let content = UNMutableNotificationContent()
        content.title = "Today’s question"
        content.body = "There is a new question. Answer it with a film."
        content.sound = .default
        var time = DateComponents(); time.hour = hour; time.minute = minute
        let trigger = UNCalendarNotificationTrigger(dateMatching: time, repeats: true)
        try await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: questionIdentifier, content: content, trigger: trigger))
    }
    static func cancelQuestion() {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [questionIdentifier])
    }
}

extension Notification.Name {
    /// Posted with the device token as a hex string once Apple hands one over.
    static let moodieDeviceToken = Notification.Name("moodie.device-token")
    /// Posted when the person taps a notification. What they tapped waits in `TappedNotification`.
    static let moodieNotificationTapped = Notification.Name("moodie.notification-tapped")
}

/// What the person tapped, kept until the app is signed in and ready to go there.
/// A tap can start the app, so it may arrive before there is anything to navigate.
@MainActor enum TappedNotification {
    case server(PushPayload), question
    private static var waiting: TappedNotification?
    static func receive(_ tapped: TappedNotification) {
        waiting = tapped
        NotificationCenter.default.post(name: .moodieNotificationTapped, object: nil)
    }
    static func take() -> TappedNotification? { defer { waiting = nil }; return waiting }
}

/// Receives the device token and taps on notifications from the system and passes them on. Nothing else lives here.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .moodieDeviceToken, object: DeviceInput.hex(deviceToken))
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // Without a token there are simply no notifications on this phone. The app works the same.
    }
    /// The person tapped a notification.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        let request = response.notification.request
        let payload = PushPayload(userInfo: request.content.userInfo)
        let isQuestion = request.identifier == PhoneNotifications.questionIdentifier
        Task { @MainActor in
            if let payload { TappedNotification.receive(.server(payload)) }
            else if isQuestion { TappedNotification.receive(.question) }
        }
        completionHandler()
    }
    /// One arrived while Moodie was open: show it, since the server only sends when it believes the person is elsewhere.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }
}

/// Account, Notifications: what arrives on this phone, each switch saying exactly what it covers.
struct NotificationSettingsView: View {
    @Environment(AppState.self) private var state
    @AppStorage("moodie.question.reminder") private var questionOn = false
    @AppStorage("moodie.question.hour") private var hour = 20
    @AppStorage("moodie.question.minute") private var minute = 0
    @State private var onThisPhone = false
    @State private var blocked = false
    @State private var busy = false
    @State private var error: String?
    @State private var preferences: NotificationPreferences?
    private var time: Binding<Date> {
        Binding(get: { Calendar.current.date(bySettingHour: hour, minute: minute, second: 0, of: Date()) ?? Date() },
                set: { value in
                    let parts = Calendar.current.dateComponents([.hour, .minute], from: value)
                    hour = parts.hour ?? 20; minute = parts.minute ?? 0
                    if questionOn { Task { try? await PhoneNotifications.scheduleQuestion(hour: hour, minute: minute) } }
                })
    }
    var body: some View {
        Form {
            Section {
                Toggle("Notifications on this phone", isOn: Binding(get: { onThisPhone }, set: { value in Task { await setOnThisPhone(value) } })).disabled(busy)
                    .accessibilityIdentifier("notifications-phone")
            } footer: { Text("Everything below also appears in the list behind the bell, whether or not it is sent to this phone.") }
            if let preferences {
                ForEach(NotificationCategory.allCases) { category in
                    Section {
                        Toggle(category.title, isOn: Binding(get: { preferences.allows(category) }, set: { value in Task { await change(.init(category: category, on: value)) } }))
                            .disabled(busy || !onThisPhone).accessibilityIdentifier("notifications-\(category.rawValue)")
                    } footer: { Text(category.explanation) }
                }
                Section {
                    Toggle("Quiet hours", isOn: Binding(get: { !preferences.quiet.isOff },
                        set: { value in Task { await change(.init(quiet: value ? QuietHours(start: 22, end: 8) : QuietHours(start: 0, end: 0))) } })).disabled(busy)
                    if !preferences.quiet.isOff {
                        hourPicker("From", preferences.quiet.start) { value in QuietHours(start: value, end: preferences.quiet.end) }
                        hourPicker("Until", preferences.quiet.end) { value in QuietHours(start: preferences.quiet.start, end: value) }
                    }
                } footer: { Text("Nothing is sent to this phone during these hours; it arrives when they end. A reminder you set yourself still comes at the time you chose.") }
            }
            Section {
                Toggle("The day’s question", isOn: Binding(get: { questionOn }, set: { value in Task { await setQuestion(value) } })).disabled(busy)
                if questionOn { DatePicker("Time", selection: time, displayedComponents: .hourAndMinute) }
            } footer: { Text("One reminder a day, at the time you choose. Moodie does not count the days you answer.") }
            if blocked {
                Section {
                    Text("Notifications are turned off for Moodie in Settings.").font(.text(.subheadline))
                    if let url = URL(string: UIApplication.openSettingsURLString) { Link("Open Settings", destination: url) }
                }
            }
            if let error { Section { InlineError(message: error) } }
        }.navigationTitle("Notifications").navigationBarTitleDisplayMode(.inline)
            .task {
                let allowed = await PhoneNotifications.allowed()
                blocked = await PhoneNotifications.denied()
                onThisPhone = allowed && (state.user?.pushNotifications ?? true) && UserDefaults.standard.string(forKey: AppState.deviceTokenKey) != nil
                if !allowed { questionOn = false }
                do { preferences = try await state.api.get("notifications/preferences") } catch { self.error = error.localizedDescription }
            }
    }
    private func hourPicker(_ label: String, _ value: Int, _ make: @escaping (Int) -> QuietHours) -> some View {
        Picker(label, selection: Binding(get: { value }, set: { hour in
            let quiet = make(hour)
            // The same hour twice would mean "off", which is what the switch above is for.
            guard !quiet.isOff else { return }
            Task { await change(.init(quiet: quiet)) }
        })) { ForEach(0..<24, id: \.self) { Text(String(format: "%02d:00", $0)).tag($0) } }.disabled(busy)
    }
    private func change(_ change: NotificationPreferencesChange) async {
        busy = true; error = nil; defer { busy = false }
        do { preferences = try await state.api.send("notifications/preferences", method: "PATCH", body: change) }
        catch { self.error = error.localizedDescription }
    }
    private func setOnThisPhone(_ value: Bool) async {
        busy = true; error = nil; defer { busy = false }
        do {
            if value {
                let wasAllowed = await PhoneNotifications.allowed()
                let allowed = await PhoneNotifications.ask()
                if !wasAllowed { state.log(.notificationPermissionAnswered(after: .settings, result: allowed ? .granted : .denied)) }
                guard allowed else { blocked = true; onThisPhone = false; return }
                try await state.setPushNotifications(true)
                UIApplication.shared.registerForRemoteNotifications()
                onThisPhone = true
            } else {
                try await state.setPushNotifications(false)
                await state.forgetDevice()
                onThisPhone = false
            }
        } catch { self.error = error.localizedDescription }
    }
    private func setQuestion(_ value: Bool) async {
        busy = true; error = nil; defer { busy = false }
        if value {
            let wasAllowed = await PhoneNotifications.allowed()
            let allowed = await PhoneNotifications.ask()
            if !wasAllowed { state.log(.notificationPermissionAnswered(after: .daily, result: allowed ? .granted : .denied)) }
            guard allowed else { blocked = true; questionOn = false; return }
            do { try await PhoneNotifications.scheduleQuestion(hour: hour, minute: minute); questionOn = true }
            catch { self.error = "The reminder couldn’t be set."; questionOn = false }
        } else { PhoneNotifications.cancelQuestion(); questionOn = false }
    }
}
