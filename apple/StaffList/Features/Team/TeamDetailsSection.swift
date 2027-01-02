import SwiftUI
import Supabase

/// Team Details at the top of the Team page, like the web (src/components/team/TeamDetails.jsx):
/// the organization, contact and welcome note every invitation email carries.
/// Collapsible; a team with no details yet opens it so they get filled in. Admins also rename
/// the team here.
struct TeamDetailsSection: View {
    @Environment(SessionStore.self) private var session
    @AppStorage("teamDetailsOpen") private var open = false
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// In the Team Details sheet: always open, no collapsible header.
    var alwaysOpen = false
    /// The team to edit; the team being shown when nil.
    var team: Team? = nil
    /// A plain header (the team's name) when always open.
    var heading: String? = nil
    /// Rows shown after the details in the same section (My Team: color and notes).
    var extra: AnyView? = nil
    /// Always open: saved details are shown read-only until Edit.
    @State private var editing = false
    private var target: Team? { team ?? session.currentTeam }

    @State private var name = ""
    @State private var details: [String: String] = [:]
    @State private var saved: (name: String, details: [String: String])?
    @State private var state: SaveState = .idle
    @State private var loadedFor: UUID?
    @State private var loadFailed = false

    private enum SaveState { case idle, saving, saved, failed }
    private static let fields = ["church_name", "contact_name", "contact_email", "contact_phone", "welcome"]

    private var isAdmin: Bool { target?.role == "admin" }
    private var dirty: Bool {
        guard let saved else { return false }
        return name != saved.name || Self.fields.contains { (details[$0] ?? "") != (saved.details[$0] ?? "") }
    }
    /// Example text only guides the first entry.
    private var hasSaved: Bool { Self.fields.contains { !(saved?.details[$0] ?? "").isEmpty } }
    private var summary: String {
        let s = [details["church_name"], details["contact_name"]].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        return s.isEmpty ? "Add your organization and contact for invitation emails" : s
    }

    var body: some View {
        Section {
            if alwaysOpen, saved != nil, hasSaved, !editing {
                // Once the details are filled in: show them, with Edit.
                readRow("Organization", details["church_name"])
                readRow("Team name", name)
                readRow("Contact", [details["contact_name"], details["contact_phone"], details["contact_email"]]
                    .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                readRow("Welcome message", details["welcome"])
                HStack(spacing: 12) {
                    Button { editing = true; state = .idle } label: { Label("Edit Details", systemImage: "pencil") }
                        .buttonStyle(.chipSmall)
                    if state == .saved { Text("Saved").font(.caption).foregroundStyle(.green) }
                }
                Text("These details go in every invitation email: the invitation to join the team, and each set request.")
                    .font(.caption).foregroundStyle(.secondary)
            } else if open || alwaysOpen, saved != nil {
                Label("These details go in every invitation email: the invitation to join the team, and each set request.",
                      systemImage: "info.circle")
                    .font(.caption).foregroundStyle(.secondary)
                // Organization · Team name, then the contact on one line, then the welcome note.
                rows {
                    box("Organization", text: binding("church_name"), hint: "Grace Community Church")
                    box("Team name", text: Binding(get: { name }, set: { name = $0; state = .idle }), hint: "Grace Worship Team", enabled: isAdmin)
                }
                rows {
                    box("Contact name", text: binding("contact_name"),
                        hint: session.user?.email?.split(separator: "@").first.map(String.init) ?? "")
                    box("Contact phone", text: Binding(get: { details["contact_phone"] ?? "" },
                                                       set: { details["contact_phone"] = MemberEditor.formatPhone($0); state = .idle }),
                        hint: "555.555.5555", keyboard: .phonePad)
                    box("Contact email", text: binding("contact_email"), hint: session.user?.email ?? "", keyboard: .emailAddress)
                }
                box("Welcome message", text: binding("welcome"),
                    hint: "Glad you're joining us! We prepare with StaffList: your sets, charts and lyrics will be waiting for you.",
                    multiline: true)
                HStack(spacing: 12) {
                    Button(state == .saving ? "Saving…" : "Save Details") { Task { await save() } }
                        .buttonStyle(.chipProminent)
                        .disabled(!dirty || state == .saving)
                    if alwaysOpen && hasSaved {
                        Button("Cancel") {
                            if let saved { name = saved.name; details = saved.details }
                            editing = false; state = .idle
                        }
                        .buttonStyle(.chipSmall)
                    }
                    if state == .saved && !dirty { Text("Saved").font(.caption).foregroundStyle(.green) }
                    if state == .failed { Text("Couldn't save. Please try again.").font(.caption).foregroundStyle(.red) }
                }
            } else if alwaysOpen {
                // In the sheet there's no header, so an empty section would never appear (and never
                // load). Show a row while the details load.
                if loadFailed {
                    Text("Couldn't load the team details. Check your connection and try again.")
                        .font(.footnote).foregroundStyle(.secondary)
                } else {
                    HStack { Spacer(); ProgressView(); Spacer() }
                }
            }
            if let extra { extra }
        } header: {
            if let heading { Text(heading) } else if !alwaysOpen { header }
        }
        .task(id: target?.id) { await load() }
    }

    private var header: some View {
            Button {
                withAnimation(.snappy) { open.toggle() }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.down").rotationEffect(.degrees(open ? 0 : -90))
                    Text("Team Details")
                    Text(summary).textCase(nil).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    Spacer()
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(open ? "Hides the team details" : "Shows the team details")
    }

    private func readRow(_ label: String, _ value: String?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text((value ?? "").isEmpty ? "—" : value!).font(.subheadline)
                .foregroundStyle((value ?? "").isEmpty ? .secondary : .primary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func binding(_ key: String) -> Binding<String> {
        Binding(get: { details[key] ?? "" }, set: { details[key] = $0; state = .idle })
    }

    /// Side by side on the iPad, stacked on the iPhone.
    @ViewBuilder
    private func rows<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        if sizeClass == .regular {
            HStack(alignment: .top, spacing: 10) { content() }
        } else {
            VStack(spacing: 10) { content() }
        }
    }

    /// A small labeled text box, like the web form's inputs.
    private func box(_ label: String, text: Binding<String>, hint: String,
                     keyboard: UIKeyboardType = .default, enabled: Bool = true, multiline: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Group {
                if multiline {
                    TextField(label, text: text, prompt: hasSaved ? nil : Text(hint), axis: .vertical).lineLimit(2...6)
                } else {
                    TextField(label, text: text, prompt: hasSaved || hint.isEmpty ? nil : Text(hint))
                }
            }
            .font(.subheadline)
            .keyboardType(keyboard)
            .textInputAutocapitalization(keyboard == .emailAddress ? .never : .sentences)
            .autocorrectionDisabled(keyboard != .default)
            .disabled(!enabled)
            .foregroundStyle(enabled ? .primary : .secondary)
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    /// details also holds non-text settings (hide_leader_notes), so read it loosely.
    private struct Row: Decodable { let name: String; let details: [String: AnyJSON]? }

    private func load() async {
        guard let team = target, loadedFor != team.id else { return }
        loadFailed = false
        guard let row: Row = try? await supabase.from("churches").select("name, details").eq("id", value: team.id).single().execute().value else {
            loadFailed = true
            return
        }
        var d: [String: String] = [:]
        for k in Self.fields {
            if case let .string(v)? = row.details?[k] { d[k] = v } else { d[k] = "" }
        }
        name = row.name
        details = d
        saved = (row.name, d)
        loadedFor = team.id
        state = .idle
        // A brand-new team opens its details so they get filled in.
        if !alwaysOpen, !Self.fields.contains(where: { !(d[$0] ?? "").isEmpty }) { open = true }
    }

    private func save() async {
        guard let team = target, let current = saved else { return }
        state = .saving
        var d: JSONObject = [:]
        for k in Self.fields { d[k] = .string((details[k] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)) }
        var params: JSONObject = [:]
        params["p_church"] = .string(team.id.uuidString.lowercased())
        params["p_name"] = .string(name.trimmingCharacters(in: .whitespaces))
        params["p_details"] = .object(d)
        do {
            try await supabase.rpc("save_team_details", params: params).execute()
            let newName = isAdmin ? name.trimmingCharacters(in: .whitespaces) : current.name
            saved = (newName, details)
            name = newName
            state = .saved
            editing = false
            if newName != team.name { await session.loadTeams() }
        } catch {
            state = .failed
        }
    }
}

/// Team Details from the Team page's title-bar button: everything about the user's teams.
struct TeamDetailsSheet: View {
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            TeamSettingsForm()
                .navigationTitle("Team Details")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { HeaderTextButton("Done") { dismiss() } }.headerIconItem() }
        }
    }
}

/// One screen for the user's teams. The team being shown comes first: its Team Details (Admins and
/// Leaders), the user's calendar color for its sets, and whether members see Worship Leader notes
/// (Admins). Then a section for each other team the user is on, with its color (and the notes
/// switch where they're an Admin), and a way to switch to it.
struct TeamSettingsForm: View {
    @Environment(SessionStore.self) private var session

    private var others: [Team] { session.teams.filter { $0.id != session.currentTeam?.id } }

    var body: some View {
        Form {
            // My Team: the team being shown. Its details, your color for its sets, and (Admins)
            // whether members see Worship Leader notes, all in one pane.
            if let t = session.currentTeam {
                if t.canEdit {
                    TeamDetailsSection(alwaysOpen: true, team: t, heading: "My Team · \(t.name)",
                                       extra: AnyView(Group { TeamColorRow(team: t); MembersSeeNotesRow(team: t) }))
                        .id(t.id)
                } else {
                    Section("My Team · \(t.name)") { TeamColorRow(team: t) }
                }
            }
            // Each other team you've joined: just your color for its sets.
            ForEach(others) { t in
                Section(t.name) { TeamColorRow(team: t) }
            }
        }
    }
}

/// The user's calendar color for one team's sets (only they see it).
struct TeamColorRow: View {
    @Environment(SessionStore.self) private var session
    let team: Team
    var body: some View {
        let current = session.teamColorHex[team.id]?.lowercased()
        VStack(alignment: .leading, spacing: 10) {
            PrefLabel(icon: "paintpalette") {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Calendar Color")
                    Text("Sets from \(team.name) show in this color on your calendar. Only you see it.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            HStack(spacing: 10) {
                ForEach(SessionStore.teamColors, id: \.self) { hex in
                    Button {
                        Task { await session.setTeamColor(team.id, hex) }
                    } label: {
                        Circle().fill(Color(hex: hex) ?? .gray)
                            .frame(width: 28, height: 28)
                            .overlay {
                                if current == hex { Image(systemName: "checkmark").font(.caption.bold()).foregroundStyle(.black.opacity(0.7)) }
                            }
                            .overlay(Circle().stroke(Color.white.opacity(current == hex ? 0.8 : 0.15), lineWidth: current == hex ? 2 : 1))
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Color \(SessionStore.teamColors.firstIndex(of: hex).map { $0 + 1 } ?? 0) for \(team.name)")
                    .accessibilityAddTraits(current == hex ? .isSelected : [])
                }
            }
            .padding(.leading, 26)
        }
        .padding(.vertical, 2)
    }
}

/// Team setting (Admins): whether everyone added to a set sees Worship Leader notes (a song's notes
/// in the Song Viewer and the set's Worship Leader Note items). Off: only Admins and Leaders see them.
struct MembersSeeNotesRow: View {
    @Environment(SessionStore.self) private var session
    let team: Team
    @State private var error: String?

    var body: some View {
        if team.role == "admin" {
            Toggle(isOn: Binding(get: { !session.leaderNotesHidden.contains(team.id) }, set: { membersSee in
                Task {
                    error = nil
                    do { try await session.setLeaderNotesHidden(!membersSee, team: team.id) } catch { self.error = "Couldn't save. Try again." }
                }
            })) {
                PrefLabel(icon: "note.text") {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Members See Worship Leader Notes")
                        Text("Song notes and the set's Worship Leader Notes, for everyone in a set. Off: only Admins and Leaders.")
                            .font(.caption).foregroundStyle(.secondary)
                        if let error { Text(error).font(.caption).foregroundStyle(.red) }
                    }
                }
            }
        }
    }
}
