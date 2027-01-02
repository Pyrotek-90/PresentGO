import SwiftUI
import Supabase
import UserNotifications

// A set's message board (like src/components/sets/SetMessageBoard.jsx): everyone on the set (its
// leaders and those who accepted) reads and posts. Each new message goes to their bell and, in the
// app, arrives as a push notification that opens this board.

struct SetMessage: Codable, Identifiable, Hashable, Sendable {
    let id: Int
    let userId: UUID
    let authorName: String?
    let body: String
    let createdAt: String

    enum CodingKeys: String, CodingKey {
        case id, body
        case userId = "user_id"
        case authorName = "author_name"
        case createdAt = "created_at"
    }
    static let columns = "id, user_id, author_name, body, created_at"

    var date: Date {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: createdAt) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: createdAt) ?? Date()
    }

    /// "Today 3:05 PM", "Yesterday 9:10 AM", "Sat 7:45 PM", "Dec 28, 7:45 PM", "Dec 28, 2025".
    static func shortWhen(_ d: Date) -> String {
        let cal = Calendar.current
        let time = d.formatted(date: .omitted, time: .shortened)
        if cal.isDateInToday(d) { return "Today \(time)" }
        if cal.isDateInYesterday(d) { return "Yesterday \(time)" }
        let days = cal.dateComponents([.day], from: cal.startOfDay(for: d), to: cal.startOfDay(for: Date())).day ?? 99
        if days < 7 { return "\(d.formatted(.dateTime.weekday(.abbreviated))) \(time)" }
        if cal.component(.year, from: d) == cal.component(.year, from: Date()) {
            return "\(d.formatted(.dateTime.month(.abbreviated).day())), \(time)"
        }
        return d.formatted(.dateTime.month(.abbreviated).day().year())
    }
}

struct SetMessageBoardView: View {
    let setID: UUID
    var setName: String? = nil
    @Environment(SessionStore.self) private var session
    @State private var messages: [SetMessage]?
    @State private var name: String?
    @State private var text = ""
    @State private var sending = false
    @State private var error: String?
    @FocusState private var typing: Bool

    private struct NameRow: Decodable { let name: String }
    private struct NewMessage: Encodable { let set_id: String; let body: String }

    var body: some View {
        ScrollViewReader { proxy in
            List {
                if let messages {
                    if messages.isEmpty {
                        Text("No messages yet. Everyone on this set sees what you post here and gets a notification.")
                            .font(.footnote).foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .center).multilineTextAlignment(.center)
                            .listRowBackground(Color.clear)
                    }
                    ForEach(messages) { m in row(m).id(m.id) }
                } else {
                    HStack { Spacer(); ProgressView(); Spacer() }.listRowBackground(Color.clear)
                }
                if let error { Text(error).font(.footnote).foregroundStyle(.red) }
            }
            .listStyle(.plain)
            .onChange(of: messages?.last?.id) { _, id in
                if let id { withAnimation { proxy.scrollTo(id, anchor: .bottom) } }
            }
        }
        .safeAreaInset(edge: .bottom) { composer }
        .navigationTitle(name ?? setName ?? "Message Board")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load(); await loop() }
        .refreshable { await load() }
    }

    private func row(_ m: SetMessage) -> some View {
        let mine = m.userId == session.user?.id
        return HStack(alignment: .top, spacing: 10) {
            Text(Self.initials(m.authorName))
                .font(.caption.weight(.semibold))
                .frame(width: 32, height: 32)
                .background(mine ? Theme.accent.opacity(0.3) : Color.secondary.opacity(0.2), in: Circle())
            VStack(alignment: .leading, spacing: 3) {
                (Text(mine ? "You" : (m.authorName ?? "Someone")).font(.subheadline.weight(.semibold))
                 + Text("  ·  \(SetMessage.shortWhen(m.date))").font(.caption).foregroundColor(.secondary))
                Text(m.body).font(.subheadline).textSelection(.enabled)
            }
        }
        .padding(.vertical, 2)
        .swipeActions {
            if mine {
                Button(role: .destructive) { Task { await delete(m) } } label: { Label("Delete", systemImage: "trash") }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField("Message everyone on this set", text: $text, axis: .vertical)
                .lineLimit(1...5)
                .focused($typing)
                .padding(.horizontal, 12).padding(.vertical, 9)
                .background(Color.secondary.opacity(0.15), in: RoundedRectangle(cornerRadius: 18))
            Button { Task { await send() } } label: {
                if sending { ProgressView().frame(width: 36, height: 36) } else {
                    Image(systemName: "arrow.up.circle.fill").font(.system(size: 34)).foregroundStyle(Theme.accentLight)
                }
            }
            .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
            .accessibilityLabel("Send")
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(.bar)
    }

    static func initials(_ n: String?) -> String {
        let parts = (n ?? "?").split(separator: " ").prefix(2)
        return parts.compactMap { $0.first.map { String($0).uppercased() } }.joined()
    }

    private func load() async {
        do {
            let rows: [SetMessage] = try await supabase.from("set_messages").select(SetMessage.columns)
                .eq("set_id", value: setID).order("created_at").limit(500).execute().value
            messages = rows
            error = nil
            if name == nil, setName == nil,
               let r: NameRow = try? await supabase.from("sets").select("name").eq("id", value: setID).single().execute().value {
                name = r.name.isEmpty ? "Message Board" : r.name
            }
            await markRead()
        } catch {
            if messages == nil { messages = [] }
            self.error = "Couldn't load the messages. Pull to try again."
        }
    }

    /// Checks for new messages every few seconds while the board is open.
    private func loop() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(8))
            if Task.isCancelled { break }
            if let rows: [SetMessage] = try? await supabase.from("set_messages").select(SetMessage.columns)
                .eq("set_id", value: setID).order("created_at").limit(500).execute().value, rows != messages {
                messages = rows
                await markRead()
            }
        }
    }

    private func markRead() async {
        guard let uid = session.user?.id else { return }
        let patch: JSONObject = ["read_at": .string(ISO8601DateFormatter().string(from: Date()))]
        _ = try? await supabase.from("notifications").update(patch)
            .eq("user_id", value: uid).eq("kind", value: "set_message").eq("set_id", value: setID).execute()
    }

    private func send() async {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { return }
        sending = true
        defer { sending = false }
        do {
            let saved: SetMessage = try await supabase.from("set_messages")
                .insert(NewMessage(set_id: setID.uuidString.lowercased(), body: body))
                .select(SetMessage.columns).single().execute().value
            text = ""
            if !(messages ?? []).contains(saved) { messages = (messages ?? []) + [saved] }
            error = nil
        } catch {
            self.error = "Couldn't send. Try again."
        }
    }

    private func delete(_ m: SetMessage) async {
        do {
            try await supabase.from("set_messages").delete().eq("id", value: m.id).execute()
            messages?.removeAll { $0.id == m.id }
        } catch {
            self.error = "Couldn't delete it. Try again."
        }
    }
}

/// Opens a set's board from a push notification or the bell.
struct BoardTarget: Identifiable, Hashable { let id: UUID }

// MARK: - Push notifications

/// Registers this device for push notifications, keeps its token in push_devices, and passes the
/// set from a tapped notification to RootView.
@MainActor @Observable
final class PushCenter {
    static let shared = PushCenter()
    var openBoard: BoardTarget?
    private var token: String?

    /// Asks once (the system remembers the answer), then registers with Apple.
    func start() async {
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        if settings.authorizationStatus == .notDetermined {
            _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
        }
        let now = await center.notificationSettings()
        if now.authorizationStatus == .authorized || now.authorizationStatus == .provisional {
            UIApplication.shared.registerForRemoteNotifications()
        }
    }

    func didRegister(_ data: Data) {
        token = data.map { String(format: "%02x", $0) }.joined()
        Task { await save() }
    }

    /// Saves the token for the signed-in person (also called after sign-in).
    func save() async {
        guard let token, let uid = try? await supabase.auth.session.user.id else { return }
        #if DEBUG
        let environment = "sandbox"
        #else
        let environment = "production"
        #endif
        #if targetEnvironment(macCatalyst)
        let platform = "mac"
        #else
        let platform = UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone"
        #endif
        let row: JSONObject = [
            "token": .string(token), "user_id": .string(uid.uuidString.lowercased()),
            "platform": .string(platform), "environment": .string(environment),
            "updated_at": .string(ISO8601DateFormatter().string(from: Date())),
        ]
        _ = try? await supabase.from("push_devices").upsert(row, onConflict: "token").execute()
    }

    func opened(_ userInfo: [AnyHashable: Any]) {
        if let s = userInfo["set_id"] as? String, let id = UUID(uuidString: s) { openBoard = BoardTarget(id: id) }
    }
}

extension AppDelegate: UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        MainActor.assumeIsolated { PushCenter.shared.didRegister(deviceToken) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {}

    /// While the app is open, still show the banner.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound, .list]
    }

    /// Tapping a set message opens its board.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let setID = info["set_id"] as? String
        await MainActor.run {
            if let setID, let id = UUID(uuidString: setID) { PushCenter.shared.openBoard = BoardTarget(id: id) }
        }
    }
}
