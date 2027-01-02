import SwiftUI
import Supabase

/// Notifications: requests to serve (Accept / Decline), answers, reminders and team messages,
/// plus invitations to join a team. Same data as the bell on the web.
struct InboxView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var items: [AppNotification] = []
    @State private var invites: [TeamInvite] = []
    @State private var loading = true
    @State private var error: String?
    @State private var openRequest: AppNotification?
    @State private var openMessage: AppNotification?
    @State private var openBoard: BoardTarget?

    var body: some View {
        NavigationStack {
            List {
                if !invites.isEmpty {
                    Section("Team Invitations") {
                        ForEach(invites, id: \.memberId) { invite in
                            VStack(alignment: .leading, spacing: 8) {
                                Text("Join \(invite.team)").font(.headline)
                                if let who = invite.inviter { Text("Invited by \(who)").font(.subheadline).foregroundStyle(.secondary) }
                                HStack {
                                    Button("Join") { Task { await respondTeam(invite, "accepted") } }.buttonStyle(.chipProminent)
                                    Button("No Thanks") { Task { await respondTeam(invite, "declined") } }.buttonStyle(.chip)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }
                Section {
                    ForEach(items) { n in
                        Button { open(n) } label: { row(n) }
                            .tint(.primary)
                    }
                }
            }
            .overlay {
                if loading && items.isEmpty { ProgressView() }
                else if !loading && items.isEmpty && invites.isEmpty {
                    ContentUnavailableView("You're all caught up", systemImage: "bell")
                }
            }
            .navigationTitle("Notifications")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { HeaderTextButton("Done") { dismiss() } }.headerIconItem() }
            .alert("Couldn't save your answer", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("OK") {}
            } message: { Text(error ?? "") }
            .sheet(item: $openRequest, onDismiss: { Task { await load() } }) { n in
                RequestDetailSheet(notification: n)
            }
            .sheet(item: $openMessage) { n in MessageDetailSheet(notification: n) }
            .sheet(item: $openBoard, onDismiss: { Task { await load() } }) { target in
                NavigationStack {
                    SetMessageBoardView(setID: target.id)
                        .toolbar { ToolbarItem(placement: .confirmationAction) { HeaderTextButton("Done") { openBoard = nil } }.headerIconItem() }
                }
            }
            .refreshable { await load() }
            .task { await load() }
        }
    }

    private func open(_ n: AppNotification) {
        if n.kind == "set_message", let id = n.setId { openBoard = BoardTarget(id: id) }
        else if n.kind == "serving_request", n.assignmentId != nil { openRequest = n } else { openMessage = n }
        if n.readAt == nil { Task { await markRead([n.id]) } }
    }

    private func icon(_ kind: String) -> (String, Color) {
        switch kind {
        case "serving_request": return ("calendar.badge.clock", .accentColor)
        case "request_answered": return ("checkmark.bubble", .green)
        case "pending_requests": return ("bell.badge", .orange)
        case "set_reminder": return ("alarm", .accentColor)
        case "set_message": return ("bubble.left.and.bubble.right", .cyan)
        case "team_invite": return ("person.badge.plus", .accentColor)
        default: return ("envelope", .accentColor)
        }
    }

    private func row(_ n: AppNotification) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: icon(n.kind).0).foregroundStyle(icon(n.kind).1).frame(width: 22).padding(.top, 2)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline) {
                    Text(n.title).font(.body.weight(n.readAt == nil ? .semibold : .regular)).lineLimit(2)
                    Spacer(minLength: 4)
                    if n.readAt == nil { Circle().fill(.tint).frame(width: 8, height: 8) }
                }
                if let body = n.body, !body.isEmpty {
                    Text(body).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                }
                HStack(spacing: 6) {
                    if n.kind == "serving_request" {
                        switch n.assignmentStatus {
                        case "accepted": Label("Accepted", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                        case "declined": Label("Declined", systemImage: "xmark.circle.fill").foregroundStyle(.red)
                        default: Label("Tap to answer", systemImage: "hand.tap").foregroundStyle(.orange)
                        }
                    }
                    if let ago = TeamRequests.ago(n.createdAt) { Text(ago).foregroundStyle(.tertiary) }
                }
                .font(.caption)
            }
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }

    private func markRead(_ ids: [UUID]) async {
        let patch: JSONObject = ["read_at": .string(ISO8601DateFormatter().string(from: .now))]
        _ = try? await supabase.from("notifications").update(patch).in("id", values: ids.map { $0.uuidString.lowercased() }).execute()
    }

    private func load() async {
        defer { loading = false }
        _ = try? await supabase.rpc("deliver_waiting_requests").execute()
        let today = AnyJSON.string(ServiceSet.dayFormatter.string(from: .now))
        _ = try? await supabase.rpc("generate_reminders", params: ["p_today": today]).execute()
        _ = try? await supabase.rpc("generate_pending_reminders", params: ["p_today": today]).execute()
        if let list: [AppNotification] = try? await supabase.rpc("my_notifications", params: ["p_limit": AnyJSON.integer(40)]).execute().value {
            items = list
            let unread = list.filter { $0.readAt == nil && !["serving_request", "team_message", "set_message"].contains($0.kind) }.map { $0.id.uuidString.lowercased() }
            if !unread.isEmpty {
                let patch: JSONObject = ["read_at": .string(ISO8601DateFormatter().string(from: .now))]
                _ = try? await supabase.from("notifications").update(patch).in("id", values: unread).execute()
            }
        }
        invites = (try? await supabase.rpc("my_team_invites").execute().value) ?? []
    }

    private func respondTeam(_ invite: TeamInvite, _ answer: String) async {
        do {
            let params: JSONObject = ["p_member": .string(invite.memberId.uuidString.lowercased()), "p_response": .string(answer)]
            try await supabase.rpc("respond_team_member", params: params).execute()
            await session.loadTeams()
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// A service request opened from Notifications: the details, then Accept or Decline.
struct RequestDetailSheet: View {
    @Environment(\.dismiss) private var dismiss
    let notification: AppNotification
    @State private var details: RequestDetails?
    @State private var status: String?
    @State private var loading = true
    @State private var saving = false
    @State private var error: String?

    private var answered: Bool { ["accepted", "declined"].contains(status ?? "") }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(notification.title).font(.headline)
                        if let body = notification.body, !body.isEmpty { Text(body).font(.subheadline).foregroundStyle(.secondary) }
                    }
                    .padding(.vertical, 2)
                }
                if let d = details {
                    Section("Details") {
                        info("Set", d.setName, "music.note.list")
                        info("Date", dateText(d.serviceDate), "calendar")
                        info("Time", timeText(d.serviceTime), "clock")
                        info("Position", d.positionName, "person.crop.circle")
                        info("Venue", d.venue, "mappin.and.ellipse")
                        info("Team", d.teamName, "person.3")
                        info("Asked by", d.leader, "person.wave.2")
                    }
                } else if loading {
                    Section { ProgressView().frame(maxWidth: .infinity) }
                }
                Section {
                    switch status {
                    case "accepted": Label("You accepted this request", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                    case "declined": Label("You declined this request", systemImage: "xmark.circle.fill").foregroundStyle(.red)
                    default: EmptyView()
                    }
                    HStack(spacing: 10) {
                        Button { Task { await respond("accepted") } } label: {
                            Label(status == "accepted" ? "Accepted" : "Accept", systemImage: "checkmark").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.chipProminent)
                        .disabled(saving || status == "accepted")
                        Button { Task { await respond("declined") } } label: {
                            Label(status == "declined" ? "Declined" : "Decline", systemImage: "xmark").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.chip)
                        .disabled(saving || status == "declined")
                    }
                    .listRowBackground(Color.clear)
                } header: {
                    Text(answered ? "Change your answer" : "Can you serve?")
                }
                if let error { Section { Text(error).font(.footnote).foregroundStyle(.red) } }
            }
            .navigationTitle("Service Request")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { HeaderTextButton("Done") { dismiss() } }.headerIconItem() }
            .task { await load() }
        }
        .presentationDetents([.medium, .large])
    }

    @ViewBuilder
    private func info(_ label: String, _ value: String?, _ icon: String) -> some View {
        if let value, !value.isEmpty {
            LabeledContent {
                Text(value).multilineTextAlignment(.trailing)
            } label: {
                Label(label, systemImage: icon)
            }
        }
    }

    private func dateText(_ s: String?) -> String? {
        guard let s, let d = ServiceSet.dayFormatter.date(from: s) else { return nil }
        return d.formatted(.dateTime.weekday(.wide).month(.wide).day().year())
    }

    private func timeText(_ s: String?) -> String? {
        guard let s else { return nil }
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "HH:mm:ss"
        guard let d = f.date(from: s) ?? { f.dateFormat = "HH:mm"; return f.date(from: s) }() else { return s }
        return d.formatted(date: .omitted, time: .shortened)
    }

    private func load() async {
        status = notification.assignmentStatus
        defer { loading = false }
        guard let a = notification.assignmentId else { return }
        let params: JSONObject = ["p_assignment": .string(a.uuidString.lowercased())]
        if let rows: [RequestDetails] = try? await supabase.rpc("my_request_details", params: params).execute().value,
           let d = rows.first {
            details = d
            status = d.status
        }
    }

    private func respond(_ answer: String) async {
        guard let a = notification.assignmentId else { return }
        saving = true
        defer { saving = false }
        do {
            let params: JSONObject = ["p_assignment": .string(a.uuidString.lowercased()), "p_response": .string(answer)]
            try await supabase.rpc("respond_assignment", params: params).execute()
            status = answer
            error = nil
        } catch {
            self.error = "Couldn't save your answer. \(error.localizedDescription)"
        }
    }
}

/// A message (or reminder) opened from Notifications.
struct MessageDetailSheet: View {
    @Environment(\.dismiss) private var dismiss
    let notification: AppNotification

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text(notification.title).font(.title3.weight(.semibold))
                    if let ago = TeamRequests.ago(notification.createdAt) {
                        Text(ago).font(.caption).foregroundStyle(.secondary)
                    }
                    Divider()
                    Text(notification.body ?? "").font(.body).textSelection(.enabled)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
            }
            .navigationTitle(notification.kind == "team_message" ? "Message" : "Notification")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { HeaderTextButton("Done") { dismiss() } }.headerIconItem() }
        }
        .presentationDetents([.medium, .large])
    }
}
