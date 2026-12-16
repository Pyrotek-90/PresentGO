import SwiftUI
import Supabase

/// One request to serve that's been scheduled for an upcoming set (not sent yet, or waiting for an answer).
struct OpenRequest: Decodable, Identifiable, Hashable, Sendable {
    struct Named: Decodable, Hashable, Sendable { let name: String? }
    let id: UUID
    let status: String?
    let invitedAt: String?
    let setId: UUID
    let member: Named?
    let position: Named?

    enum CodingKeys: String, CodingKey {
        case id, status, member, position
        case invitedAt = "invited_at"
        case setId = "set_id"
    }
}

enum TeamRequests {
    /// Upcoming sets for the team and their requests that are not sent yet or not answered yet.
    static func loadOpen(teamId: UUID) async -> (sets: [ServiceSet], requests: [OpenRequest]) {
        let today = ServiceSet.dayFormatter.string(from: .now)
        guard let sets: [ServiceSet] = try? await supabase.from("sets").select(ServiceSet.columns)
            .eq("church_id", value: teamId).gte("service_date", value: today)
            .order("service_date").limit(60).execute().value, !sets.isEmpty
        else { return ([], []) }
        let rows: [OpenRequest] = (try? await supabase.from("set_assignments")
            .select("id,status,invited_at,set_id,member:team_members(name),position:positions(name)")
            .in("set_id", values: sets.map { $0.id.uuidString.lowercased() })
            .in("status", values: ["draft", "invited"])
            .execute().value) ?? []
        return (sets, rows)
    }

    static func dateText(_ set: ServiceSet?) -> String {
        guard let d = set?.date else { return "" }
        return d.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }

    /// "3 days ago" from a database timestamp.
    static func ago(_ iso: String?) -> String? {
        guard let iso else { return nil }
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
        guard let date else { return nil }
        return date.formatted(.relative(presentation: .named))
    }
}

/// "Requests" (Sets page): service requests still waiting for an answer.
/// "Messages" (Team page): the history of what the team's leaders sent (messages, requests and invitations).
struct TeamRequestsSection: View {
    enum Tab: String { case pending, history }
    @Environment(SessionStore.self) private var session
    var show: Tab
    var reloadToken: Int = 0
    var historyToken: Int = 0
    var onChanged: () -> Void = {}
    /// Team page: a Message button in the Messages header (sends a message to the team).
    var onMessage: (() -> Void)? = nil
    @Environment(\.horizontalSizeClass) private var sizeClass

    @AppStorage("teamRequestsCollapsed") private var requestsCollapsed = false
    @AppStorage("teamMessagesCollapsed") private var messagesCollapsed = false
    private var collapsed: Bool {
        get { show == .pending ? requestsCollapsed : messagesCollapsed }
    }
    private func toggleCollapsed() {
        if show == .pending { requestsCollapsed.toggle() } else { messagesCollapsed.toggle() }
    }
    private var tab: Tab { show }
    @State private var sets: [UUID: ServiceSet] = [:]
    @State private var pending: [OpenRequest] = []
    @State private var history: [OutboxItem] = []
    @State private var historyMissing = false
    @State private var opened: OutboxItem?
    @State private var note: String?

    private var waiting: [OpenRequest] { pending.filter { $0.status == "invited" } }
    private struct SetGroup: Identifiable { let id: UUID; let set: ServiceSet?; let rows: [OpenRequest] }
    private var grouped: [SetGroup] {
        let bySet = Dictionary(grouping: waiting, by: \.setId)
        return bySet.map { SetGroup(id: $0.key, set: sets[$0.key], rows: $0.value.sorted { ($0.member?.name ?? "") < ($1.member?.name ?? "") }) }
            .sorted { ($0.set?.serviceDate ?? "9999") < ($1.set?.serviceDate ?? "9999") }
    }

    var body: some View {
        Section {
            if !collapsed {
                if let note { Text(note).font(.footnote).foregroundStyle(.secondary) }
                if tab == .pending { pendingRows } else { historyRows }
            }
        } header: {
            Button {
                withAnimation(.snappy) { toggleCollapsed() }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.down").rotationEffect(.degrees(collapsed ? -90 : 0))
                    Text(show == .pending ? "Requests" : "Messages")
                    if show == .pending {
                        Text("\(waiting.count)").foregroundStyle(waiting.isEmpty ? AnyShapeStyle(.secondary) : AnyShapeStyle(.orange))
                    } else {
                        Text("\(history.count)").foregroundStyle(.secondary)
                    }
                    Spacer()
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .overlay(alignment: .trailing) {
                if let onMessage {
                    Button(action: onMessage) { Label("Message", systemImage: "envelope") }
                        .buttonStyle(.chipSmall)
                        .environment(\.chipIconOnly, sizeClass != .regular)
                }
            }
        }
        .sheet(item: $opened) { OutboxDetailSheet(item: $0) }
        .task(id: "\(reloadToken)-\(historyToken)-\(session.currentTeam?.id.uuidString ?? "")") { await load() }
    }

    @ViewBuilder
    private var pendingRows: some View {
        if waiting.isEmpty {
            Text("No service requests are waiting for an answer.")
                .font(.subheadline).foregroundStyle(.secondary)
        }
        ForEach(grouped) { group in
            VStack(alignment: .leading, spacing: 2) {
                Text(group.set?.name ?? "Set").font(.subheadline.weight(.semibold))
                Text(TeamRequests.dateText(group.set)).font(.caption).foregroundStyle(.secondary)
            }
            .listRowSeparator(.hidden, edges: .bottom)
            ForEach(group.rows) { r in
                HStack(spacing: 10) {
                    Image(systemName: "clock").foregroundStyle(.orange).font(.caption)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(r.member?.name ?? "Someone").font(.subheadline)
                        Text(r.position?.name ?? "Team member").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    if let ago = TeamRequests.ago(r.invitedAt) {
                        Text("Asked \(ago)").font(.caption2).foregroundStyle(.tertiary)
                    }
                }
                .padding(.leading, 8)
                .swipeActions {
                    Button("Resend") { Task { await resend([r.id]) } }.tint(.accentColor)
                }
            }
        }
        if !waiting.isEmpty {
            Button {
                Task { await resend(waiting.map(\.id)) }
            } label: {
                Label("Remind everyone who hasn't answered", systemImage: "bell.badge")
            }
            .buttonStyle(.chipSmall)
            .listRowSeparator(.hidden)
        }
    }

    @ViewBuilder
    private var historyRows: some View {
        if historyMissing {
            Text("Message history needs the latest database update.").font(.subheadline).foregroundStyle(.secondary)
        } else if history.isEmpty {
            Text("Messages, service requests and invitations you send will be listed here.")
                .font(.subheadline).foregroundStyle(.secondary)
        }
        ForEach(history) { item in
            Button { opened = item } label: {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: item.icon).foregroundStyle(.tint).frame(width: 20)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.title).font(.subheadline.weight(.medium)).lineLimit(1)
                        if let body = item.body, !body.isEmpty {
                            Text(body).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        }
                        HStack(spacing: 4) {
                            if !item.recipientText.isEmpty { Text("To \(item.recipientText)") }
                            if let ago = TeamRequests.ago(item.createdAt) { Text("· \(ago)") }
                        }
                        .font(.caption2).foregroundStyle(.tertiary).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary)
                }
                .contentShape(Rectangle())
            }
            .tint(.primary)
        }
    }

    private func load() async {
        guard let team = session.currentTeam else { return }
        let open = await TeamRequests.loadOpen(teamId: team.id)
        sets = Dictionary(uniqueKeysWithValues: open.sets.map { ($0.id, $0) })
        pending = open.requests
        do {
            history = try await supabase.from("team_outbox")
                .select("id,kind,title,body,sender_name,recipients,set_id,created_at")
                .eq("church_id", value: team.id)
                .order("created_at", ascending: false).limit(50)
                .execute().value
            historyMissing = false
        } catch {
            historyMissing = true
        }
    }

    private func resend(_ ids: [UUID]) async {
        note = await Invites.send(assignments: ids)
        onChanged()
        await load()
    }
}

/// One sent message, request or invitation from the team's history.
struct OutboxDetailSheet: View {
    @Environment(\.dismiss) private var dismiss
    let item: OutboxItem

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text(item.title).font(.headline)
                    if let body = item.body, !body.isEmpty {
                        Text(body).font(.body).textSelection(.enabled)
                    }
                } footer: {
                    HStack(spacing: 4) {
                        if let who = item.senderName { Text("Sent by \(who)") }
                        if let ago = TeamRequests.ago(item.createdAt) { Text("· \(ago)") }
                    }
                }
                if let list = item.recipients, !list.isEmpty {
                    Section("To (\(list.count))") {
                        ForEach(Array(list.enumerated()), id: \.offset) { _, r in Text(r.name ?? "Team member") }
                    }
                }
            }
            .navigationTitle(item.kind == "request" ? "Service Request" : item.kind == "invite" ? "Invitation" : "Message")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { HeaderTextButton("Done") { dismiss() } }.headerIconItem() }
        }
        .presentationDetents([.medium, .large])
    }
}
