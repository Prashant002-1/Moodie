import SwiftUI
import UIKit
import UserNotifications
import MoodieCore

/// Notifications on this phone. Asked for where they make sense and never at launch.
///
/// From the server, only three things arrive: someone sent you a film, a reminder you set came due,
/// someone told you how your pick landed. The reminder for the day's question is scheduled by the
/// phone itself, at a time the person picks, and is off until they turn it on.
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
}

/// Receives the device token from the system and passes it on. Nothing else lives here.
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .moodieDeviceToken, object: DeviceInput.hex(deviceToken))
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // Without a token there are simply no notifications from people. The app works the same.
    }
}

/// Account, Notifications: what arrives on this phone, each switch saying exactly what it is.
struct NotificationSettingsView: View {
    @Environment(AppState.self) private var state
    @AppStorage("moodie.question.reminder") private var questionOn = false
    @AppStorage("moodie.question.hour") private var hour = 20
    @AppStorage("moodie.question.minute") private var minute = 0
    @State private var fromPeople = false
    @State private var blocked = false
    @State private var busy = false
    @State private var error: String?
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
                Toggle("From people", isOn: Binding(get: { fromPeople }, set: { value in Task { await setFromPeople(value) } })).disabled(busy)
            } footer: { Text("When someone sends you a film, when a reminder you set comes due, and when someone tells you how your pick landed. Nothing else.") }
            Section {
                Toggle("The day’s question", isOn: Binding(get: { questionOn }, set: { value in Task { await setQuestion(value) } })).disabled(busy)
                if questionOn { DatePicker("Time", selection: time, displayedComponents: .hourAndMinute) }
            } footer: { Text("One reminder a day, at the time you choose. Moodie does not count the days you answer.") }
            if blocked {
                Section {
                    Text("Notifications are turned off for Moodie in Settings.").font(.subheadline)
                    if let url = URL(string: UIApplication.openSettingsURLString) { Link("Open Settings", destination: url) }
                }
            }
            if let error { Section { InlineError(message: error) } }
        }.navigationTitle("Notifications").navigationBarTitleDisplayMode(.inline)
            .task {
                let allowed = await PhoneNotifications.allowed()
                blocked = await PhoneNotifications.denied()
                fromPeople = allowed && (state.user?.pushNotifications ?? true) && UserDefaults.standard.string(forKey: AppState.deviceTokenKey) != nil
                if !allowed { questionOn = false }
            }
    }
    private func setFromPeople(_ value: Bool) async {
        busy = true; error = nil; defer { busy = false }
        do {
            if value {
                guard await PhoneNotifications.ask() else { blocked = true; fromPeople = false; return }
                try await state.setPushNotifications(true)
                UIApplication.shared.registerForRemoteNotifications()
                fromPeople = true
            } else {
                try await state.setPushNotifications(false)
                await state.forgetDevice()
                fromPeople = false
            }
        } catch { self.error = error.localizedDescription }
    }
    private func setQuestion(_ value: Bool) async {
        busy = true; error = nil; defer { busy = false }
        if value {
            guard await PhoneNotifications.ask() else { blocked = true; questionOn = false; return }
            do { try await PhoneNotifications.scheduleQuestion(hour: hour, minute: minute); questionOn = true }
            catch { self.error = "The reminder couldn’t be set."; questionOn = false }
        } else { PhoneNotifications.cancelQuestion(); questionOn = false }
    }
}
