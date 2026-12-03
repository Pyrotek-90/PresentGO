import SwiftUI
import Supabase

/// The team: members with their positions, add / edit / remove people, invite them to join the
/// team, and message the team. For Admins and Leaders.
struct TeamView: View {
    @Environment(SessionStore.self) private var session
    @State private var members: [TeamMember] = []
    @State private var positions: [Position] = []
    @State private var search = ""
    @State private var editing: TeamMember?
    @State private var adding = false
    @State private var messaging = false
    @State private var inviting = false
    @State private var confirmRequests = false
    @State private var confirmRequestsFull = false
    @State private var sendingRequests = false
    @State private var historyToken = 0
    @State private var openRequests: [OpenRequest] = []
    @State private var openSets: [ServiceSet] = []
    @State private var note: String?
    @State private var loading = true
    @AppStorage("teamMembersCollapsed") private var membersCollapsed = false
    @AppStorage("servingMatrixCollapsed") private var matrixCollapsed = false
    @State private var reloadToken = 0
    @State private var openSet: ServiceSet?
    @State private var expanded = false      // Serving full screen
    @State private var assigning = false     // Assign Team (from the Serving header)
    @State private var assigningFull = false // Assign Team (from the full-screen view)
    @State private var coverSet: ServiceSet?
    /// The set selected in Serving (shared by the pane and the full-screen view).
    @State private var matrixSelected: UUID?
    @State private var filterPosition: UUID?
    @Environment(\.horizontalSizeClass) private var sizeClass

    private var membersByID: [UUID: TeamMember] { Dictionary(uniqueKeysWithValues: members.map { ($0.id, $0) }) }
    @State private var showingDetails = false
    private var canEdit: Bool { session.currentTeam?.canEdit ?? false }
    private var filtering: Bool { !search.trimmingCharacters(in: .whitespaces).isEmpty || filterPosition != nil }
    private var showMembers: Bool { !membersCollapsed || filtering }

    private var filtered: [TeamMember] {
        let q = search.lowercased().trimmingCharacters(in: .whitespaces)
        let digits = q.filter(\.isNumber)
        return members
            .filter { q.isEmpty || $0.name.lowercased().contains(q) || ($0.email ?? "").lowercased().contains(q)
                || (!digits.isEmpty && ($0.phone ?? "").filter(\.isNumber).contains(digits)) }
            .filter { filterPosition == nil || ($0.positionIds ?? []).contains(filterPosition!) }
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    var body: some View {
        NavigationStack {
            List {
                if let note {
                    Section { Text(note).font(.footnote) }
                }
                Section {
                    if showMembers {
                        filterBar
                        if sizeClass == .regular && !filtered.isEmpty { columnHeader }
                        if filtered.isEmpty && !members.isEmpty {
                            Text("No members match your search.").font(.subheadline).foregroundStyle(.secondary)
                        }
                        ForEach(filtered) { m in
                            Button { editing = m } label: { row(m) }
                                .tint(.primary)
                                .swipeActions {
                                    Button("Remove", role: .destructive) { Task { await remove(m) } }
                                    if m.email != nil, m.joinStatus != "accepted" {
                                        Button("Invite") { Task { note = await Invites.send(members: [m.id]); await load() } }.tint(.accentColor)
                                    }
                                }
                        }
                    }
                } header: {
                    Button {
                        withAnimation(.snappy) { membersCollapsed.toggle() }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "chevron.down")
                                .rotationEffect(.degrees(showMembers ? 0 : -90))
                            Text("Team Members")
                            Text("\(members.count)").foregroundStyle(.secondary)
                            Spacer()
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .overlay(alignment: .trailing) {
                        HStack(spacing: 14) {
                            Button { messaging = true } label: {
                                Label("Message", systemImage: "envelope")
                            }
                            .disabled(members.isEmpty)
                            Button { inviting = true } label: {
                                Label("Invite", systemImage: "paperplane")
                            }
                            .disabled(members.isEmpty)
                            Button { adding = true } label: {
                                Label("Add", systemImage: "person.badge.plus")
                            }
                        }
                        .buttonStyle(.chipSmall)
                        .environment(\.chipIconOnly, sizeClass != .regular)
                    }
                    .accessibilityHint(membersCollapsed ? "Shows the team members" : "Hides the team members")
                }
                if canEdit && !members.isEmpty {
                    TeamRequestsSection(show: .history, reloadToken: reloadToken, historyToken: historyToken) { reloadToken += 1 }
                }
                if !members.isEmpty {
                    Section {
                        if !matrixCollapsed {
                            ScheduleMatrix(members: membersByID, positions: positions, reloadToken: reloadToken,
                                           selectedID: matrixSelected, onSelect: { matrixSelected = $0.id },
                                           showsLegend: false) { openSet = $0 }
                                .listRowInsets(EdgeInsets())
                        }
                    } header: {
                        HStack(spacing: 14) {
                            Button {
                                withAnimation(.snappy) { matrixCollapsed.toggle() }
                            } label: {
                                HStack(spacing: 6) {
                                    Image(systemName: "chevron.down").rotationEffect(.degrees(matrixCollapsed ? -90 : 0))
                                    Text("Serving")
                                    Spacer()
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityHint(matrixCollapsed ? "Shows the serving matrix" : "Hides the serving matrix")
                            // Quiet, like the Team Members' Message and Add buttons.
                            if canEdit {
                                Button { Task { await prepareRequests() } } label: {
                                    if sendingRequests { ProgressView().controlSize(.mini) } else {
                                        Label("Send Request", systemImage: "paperplane")
                                    }
                                }
                                .buttonStyle(.chipSmall)
                                .disabled(sendingRequests)
                                Button { assigning = true } label: {
                                    Label("Assign", systemImage: "person.2.badge.plus")
                                }
                                .buttonStyle(.chipSmall)
                            }
                            Button { expanded = true } label: {
                                Image(systemName: "arrow.up.left.and.arrow.down.right").imageScale(.small)
                            }
                            .buttonStyle(.chipSmall)
                            .accessibilityLabel("Expand the serving matrix to full screen")
                        }
                        .environment(\.chipIconOnly, sizeClass != .regular)
                    } footer: {
                        if !matrixCollapsed { ScheduleMatrix.Legend() }
                    }
                }
            }
            .navigationDestination(item: $openSet) { SetDetailView(set: $0) }
            .overlay {
                if loading && members.isEmpty { ProgressView() }
                else if !loading && members.isEmpty {
                    ContentUnavailableView {
                        Label("No team members yet", systemImage: "person.3")
                    } actions: {
                        Button("Add Member") { adding = true }.buttonStyle(.chipProminent)
                    }
                }
            }
            .navigationTitle("Team")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if canEdit {
                    // Team Details is set once, so it lives behind a title-bar button.
                    ToolbarItem(placement: .primaryAction) {
                        HeaderIconButton("Team Details", systemImage: "building.2") { showingDetails = true }
                    }
                    .headerIconItem()
                }
            }
            .sheet(isPresented: $showingDetails) { TeamDetailsSheet() }
            .modifier(requestsDialog($confirmRequests))
            .sheet(item: $editing) { m in
                MemberEditor(member: m, positions: $positions) { await load() }
            }
            .sheet(isPresented: $adding) {
                MemberEditor(member: nil, positions: $positions) { await load() }
            }
            .sheet(isPresented: $messaging) {
                MessageTeamView(members: members) { historyToken += 1 }
            }
            .sheet(isPresented: $inviting) {
                MessageTeamView(members: members, mode: .invite) { await load(); historyToken += 1 }
            }
            .sheet(isPresented: $assigning, onDismiss: { reloadToken += 1 }) {
                TeamAssignSheet(members: membersByID, positions: positions, initialSetID: matrixSelected)
            }
            .fullScreenCover(isPresented: $expanded, onDismiss: { reloadToken += 1 }) {
                NavigationStack {
                    ScrollView {
                        if let note {
                            HStack(alignment: .top, spacing: 8) {
                                Text(note).font(.footnote).frame(maxWidth: .infinity, alignment: .leading)
                                Button { self.note = nil } label: { Image(systemName: "xmark").font(.caption) }
                                    .buttonStyle(.borderless).accessibilityLabel("Dismiss")
                            }
                            .padding(10)
                            .background(Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
                            .padding(.horizontal).padding(.top, 8)
                        }
                        ScheduleMatrix(members: membersByID, positions: positions, reloadToken: reloadToken,
                                       selectedID: matrixSelected, onSelect: { matrixSelected = $0.id }) { coverSet = $0 }
                    }
                    .navigationTitle("Serving")
                    .navigationBarTitleDisplayMode(.inline)
                    .navigationDestination(item: $coverSet) { SetDetailView(set: $0) }
                    .toolbar {
                        if canEdit {
                            ToolbarItem(placement: .topBarLeading) {
                                if sendingRequests { ProgressView() } else {
                                    HeaderIconButton("Send Request", systemImage: "paperplane") {
                                        Task { await prepareRequests(full: true) }
                                    }
                                }
                            }.headerIconItem()
                            ToolbarItem(placement: .topBarLeading) {
                                HeaderIconButton("Assign", systemImage: "person.2.badge.plus") { assigningFull = true }
                            }.headerIconItem()
                        }
                        ToolbarItem(placement: .confirmationAction) { HeaderTextButton("Done") { expanded = false } }.headerIconItem()
                    }
                    .modifier(requestsDialog($confirmRequestsFull))
                    .sheet(isPresented: $assigningFull, onDismiss: { reloadToken += 1 }) {
                        TeamAssignSheet(members: membersByID, positions: positions, initialSetID: matrixSelected)
                    }
                }
            }
            .refreshable { await load(); reloadToken += 1 }
            .task { await load() }
        }
    }

    // MARK: Members table (like the web: Name, Positions, Email, Phone, Joined)

    private var filterBar: some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Search name, email or phone", text: $search)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                if !search.isEmpty {
                    Button { search = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }
                        .buttonStyle(.borderless).accessibilityLabel("Clear search")
                }
            }
            .padding(.horizontal, 8).frame(height: 34)
            .background(Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
            Menu {
                Picker("Position", selection: $filterPosition) {
                    Text("All positions").tag(UUID?.none)
                    ForEach(MemberEditor.sorted(positions)) { p in Text(p.name).tag(Optional(p.id)) }
                }
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "line.3.horizontal.decrease.circle\(filterPosition == nil ? "" : ".fill")")
                    Text(positions.first { $0.id == filterPosition }?.name ?? "All positions").lineLimit(1)
                }
                .font(.subheadline)
                .padding(.horizontal, 10).frame(height: 34)
                .background(Color.secondary.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
            }
            if filterPosition != nil {
                Button("Clear") { filterPosition = nil }.font(.caption).buttonStyle(.borderless)
            }
        }
        .listRowSeparator(.hidden)
    }

    private enum Col {
        static let name: CGFloat = 150, email: CGFloat = 220, phone: CGFloat = 112, joined: CGFloat = 64
    }

    private var columnHeader: some View {
        HStack(spacing: 12) {
            Text("Name").frame(width: Col.name, alignment: .leading)
            Text("Positions").frame(maxWidth: .infinity, alignment: .leading)
            Text("Email").frame(width: Col.email, alignment: .leading)
            Text("Phone").frame(width: Col.phone, alignment: .leading)
            Text("Joined").frame(width: Col.joined)
            Color.clear.frame(width: 8)
        }
        .font(.system(size: 10, weight: .semibold)).tracking(0.8).textCase(.uppercase)
        .foregroundStyle(.secondary)
        .accessibilityHidden(true)
    }

    private func memberPositions(_ m: TeamMember) -> [Position] {
        MemberEditor.sorted(positions).filter { (m.positionIds ?? []).contains($0.id) }
    }

    @ViewBuilder
    private func row(_ m: TeamMember) -> some View {
        if sizeClass == .regular {
            HStack(spacing: 12) {
                Text(m.name).font(.subheadline.weight(.medium)).lineLimit(1)
                    .frame(width: Col.name, alignment: .leading)
                chips(m).frame(maxWidth: .infinity, alignment: .leading)
                Group {
                    if let e = m.email { Text(e).foregroundStyle(.secondary) } else { Text("No email").foregroundStyle(.orange.opacity(0.8)) }
                }
                .font(.caption).lineLimit(1).truncationMode(.middle)
                .frame(width: Col.email, alignment: .leading)
                Group {
                    if let p = m.phone, !p.isEmpty { Text(MemberEditor.formatPhone(p)).foregroundStyle(.secondary) } else { Text("No phone").foregroundStyle(.orange.opacity(0.8)) }
                }
                .font(.caption).lineLimit(1)
                .frame(width: Col.phone, alignment: .leading)
                joined(m, large: true).frame(width: Col.joined)
                Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary).frame(width: 8)
            }
            .contentShape(Rectangle())
        } else {
            // Phone: two lines in two columns. Left: name (and joined), then email.
            // Right, in one aligned column: positions, then phone.
            HStack(alignment: .center, spacing: 8) {
                Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 2) {
                    GridRow {
                        HStack(spacing: 6) {
                            Text(m.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                            joined(m, large: false)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Text(memberPositions(m).map(\.name).joined(separator: ", ").ifEmpty("—"))
                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            .frame(width: 112, alignment: .leading)
                    }
                    GridRow {
                        Group {
                            if let e = m.email { Text(e).foregroundStyle(.secondary).truncationMode(.middle) } else { Text("No email").foregroundStyle(.orange.opacity(0.8)) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        Group {
                            if let p = m.phone, !p.isEmpty { Text(MemberEditor.formatPhone(p)).foregroundStyle(.secondary).monospacedDigit() } else { Text("No phone").foregroundStyle(.orange.opacity(0.8)) }
                        }
                        .frame(width: 112, alignment: .leading)
                    }
                    .font(.caption).lineLimit(1)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary)
            }
            .contentShape(Rectangle())
        }
    }

    @ViewBuilder
    private func chips(_ m: TeamMember) -> some View {
        let list = memberPositions(m)
        if !list.isEmpty {
            FlowLayout(spacing: 3) {
                ForEach(list) { p in
                    Text(p.name).font(.system(size: 10))
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .foregroundStyle(.secondary)
                        .overlay(Capsule().stroke(Color.secondary.opacity(0.35)))
                }
            }
        }
    }

    /// Joined / Invited / Declined / Not invited, as on the web.
    @ViewBuilder
    private func joined(_ m: TeamMember, large: Bool) -> some View {
        let size: Font = large ? .body : .caption
        switch m.joinStatus {
        case "accepted":
            Image(systemName: "checkmark.circle.fill").font(size).foregroundStyle(.green).accessibilityLabel("Joined")
        case _ where m.email == nil:
            if large { Text("—").foregroundStyle(.tertiary).accessibilityLabel("No email to invite") }
        case "invited":
            Image(systemName: "clock").font(size).foregroundStyle(.orange).accessibilityLabel("Invited, waiting")
        case "declined":
            Image(systemName: "xmark.circle").font(size).foregroundStyle(.red).accessibilityLabel("Declined")
        default:
            if large { Text("Not invited").font(.system(size: 10)).foregroundStyle(.secondary) }
        }
    }

    private func load() async {
        guard let team = session.currentTeam else { loading = false; return }
        defer { loading = false }
        async let m: [TeamMember] = supabase.from("team_members").select(TeamMember.columns).eq("church_id", value: team.id).order("name").execute().value
        async let p: [Position] = supabase.from("positions").select("id,name,category").eq("church_id", value: team.id).order("created_at").execute().value
        if let list = try? await m { members = list }
        if let list = try? await p { positions = list }
    }

    /// The set picked in Serving, if it has requests to send.
    private var selectedOpenSet: ServiceSet? {
        guard let id = matrixSelected, openRequests.contains(where: { $0.setId == id }) else { return nil }
        return openSets.first { $0.id == id }
    }

    /// "Send service requests": the selected set, or every upcoming set.
    private func requestsDialog(_ isPresented: Binding<Bool>) -> RequestsDialog {
        RequestsDialog(isPresented: isPresented, selected: selectedOpenSet, requests: openRequests) { ids in
            Task { await sendRequests(ids) }
        }
    }

    private func prepareRequests(full: Bool = false) async {
        guard let team = session.currentTeam else { return }
        sendingRequests = true
        defer { sendingRequests = false }
        let open = await TeamRequests.loadOpen(teamId: team.id)
        openSets = open.sets
        openRequests = open.requests
        if openRequests.isEmpty {
            note = "Everyone scheduled for upcoming sets has already answered — there are no requests to send."
        } else {
            if full { confirmRequestsFull = true } else { confirmRequests = true }
        }
    }

    private func sendRequests(_ ids: [UUID]) async {
        guard !ids.isEmpty else { return }
        sendingRequests = true
        defer { sendingRequests = false }
        note = await Invites.send(assignments: ids)
        reloadToken += 1
        historyToken += 1
    }

    private func remove(_ m: TeamMember) async {
        do {
            try await supabase.from("team_members").delete().eq("id", value: m.id).execute()
            members.removeAll { $0.id == m.id }
        } catch {
            note = error.localizedDescription
        }
    }
}

/// Add or edit a team member, like the web Team page: name, email, phone (or fill them in from
/// Contacts), the positions they can fill (with + Add for a new one), and the invitation to join.
struct MemberEditor: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    let member: TeamMember?
    @Binding var positions: [Position]
    var onSaved: () async -> Void

    @State private var name = ""
    @State private var email = ""
    @State private var phone = ""
    @State private var picked: Set<UUID> = []
    @State private var newPosition: String?
    @State private var inviteAfterSave = true
    @State private var saving = false
    @State private var confirmDelete = false
    @State private var note: String?
    @State private var error: String?
    @FocusState private var newPositionFocused: Bool

    private var emailValid: Bool {
        let e = email.trimmingCharacters(in: .whitespaces)
        return e.contains("@") && e.split(separator: "@").last?.contains(".") == true
    }
    /// Not joined yet and not already asked.
    private var canAskToJoin: Bool { !["accepted", "invited"].contains(member?.joinStatus ?? "") }
    private var willInvite: Bool { inviteAfterSave && canAskToJoin && emailValid }

    private var first: String { name.trimmingCharacters(in: .whitespaces).split(separator: " ").first.map(String.init) ?? "them" }
    private var teamName: String { session.currentTeam?.name ?? "the team" }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Full name", text: $name).textContentType(.name)
                    TextField("name@example.com", text: $email)
                        .keyboardType(.emailAddress).textContentType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("555.555.5555", text: $phone)
                        .keyboardType(.phonePad).textContentType(.telephoneNumber)
                        .onChange(of: phone) { _, v in
                            let f = MemberEditor.formatPhone(v)
                            if f != v { phone = f }
                        }
                } header: {
                    HStack {
                        Text("Name, Email, Phone")
                        Spacer()
                        Button {
                            ContactPicker.present { c in
                                name = c.name; if let e = c.email { email = e }; if let p = c.phone { phone = MemberEditor.formatPhone(p) }
                            }
                        } label: {
                            Label("Import from Contacts", systemImage: "person.crop.circle.badge.plus")
                                .font(.caption.weight(.medium)).textCase(nil)
                        }
                    }
                }

                Section("Positions") {
                    FlowLayout(spacing: 6) {
                        ForEach(MemberEditor.sorted(positions)) { p in
                            let on = picked.contains(p.id)
                            Button {
                                if on { picked.remove(p.id) } else { picked.insert(p.id) }
                            } label: {
                                HStack(spacing: 4) {
                                    if on { Image(systemName: "checkmark").font(.caption2.bold()) }
                                    Text(p.name)
                                }
                                .font(.footnote.weight(.medium))
                                .padding(.horizontal, 10).frame(height: 30)
                                .foregroundStyle(on ? Theme.accentLight : .secondary)
                                .background(on ? Theme.accent.opacity(0.2) : .clear, in: Capsule())
                                .overlay(Capsule().stroke(on ? Theme.accent : Color.secondary.opacity(0.35)))
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(on ? .isSelected : [])
                        }
                        if let binding = Binding($newPosition) {
                            HStack(spacing: 4) {
                                TextField("New position", text: binding)
                                    .font(.footnote).frame(width: 110)
                                    .focused($newPositionFocused)
                                    .submitLabel(.done)
                                    .onSubmit { Task { await addPosition() } }
                                Button { Task { await addPosition() } } label: { Image(systemName: "checkmark") }
                                    .font(.caption.bold())
                                    .disabled(binding.wrappedValue.trimmingCharacters(in: .whitespaces).isEmpty)
                                Button { newPosition = nil } label: { Image(systemName: "xmark") }
                                    .font(.caption).foregroundStyle(.secondary)
                                    .accessibilityLabel("Cancel new position")
                            }
                            .buttonStyle(.plain)
                            .padding(.leading, 10).padding(.trailing, 6).frame(height: 30)
                            .background(Theme.accent.opacity(0.1), in: Capsule())
                            .overlay(Capsule().stroke(Theme.accent))
                        } else {
                            Button {
                                newPosition = ""
                                newPositionFocused = true
                            } label: {
                                Label("Add", systemImage: "plus")
                                    .font(.footnote.weight(.medium))
                                    .padding(.horizontal, 10).frame(height: 30)
                                    .foregroundStyle(Theme.accentLight)
                                    .overlay(Capsule().strokeBorder(Theme.accent.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [3])))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.vertical, 4)
                }

                Section { invitation }
                if let note { Section { Text(note).font(.footnote) } }
                if let error { Section { Text(error).foregroundStyle(.red).font(.footnote) } }
                if member != nil {
                    Section {
                        Button("Delete Member", role: .destructive) { confirmDelete = true }
                    }
                }
            }
            .navigationTitle(member == nil ? "Add Team Member" : "Edit Team Member")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { HeaderIconButton("Cancel", systemImage: "xmark") { dismiss() } }.headerIconItem()
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView() } else {
                        HeaderTextButton(willInvite ? "Save & Invite" : member == nil ? "Save" : "Update") { Task { await save() } }
                            .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || (inviteAfterSave && canAskToJoin && !emailValid))
                    }
                }.headerIconItem()
            }
            .confirmationDialog("Delete \(member?.name ?? "this member")?", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { Task { await delete() } }
            } message: {
                Text("They'll be removed from the team and from any sets they're scheduled on.")
            }
            .onAppear {
                name = member?.name ?? ""
                email = member?.email ?? ""
                phone = MemberEditor.formatPhone(member?.phone ?? "")
                picked = Set(member?.positionIds ?? [])
                // New people: invite by default. Editing someone: only if you turn it on.
                inviteAfterSave = member == nil
            }
        }
    }

    @ViewBuilder
    private var invitation: some View {
        switch member?.joinStatus {
        case "accepted":
            Label("\(first) has joined \(teamName).", systemImage: "checkmark.circle.fill")
                .font(.footnote).foregroundStyle(.green)
        case "invited":
            HStack {
                Label("Invitation to join sent; waiting for \(first).", systemImage: "clock")
                    .font(.footnote).foregroundStyle(.orange)
                Spacer()
                Button("Send Again") {
                    guard let id = member?.id else { return }
                    Task { note = await Invites.send(members: [id]) }
                }
                .font(.footnote)
            }
        default:
            Toggle(isOn: $inviteAfterSave) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Send an invitation email to join \(teamName)\(member?.joinStatus == "declined" ? " again" : "")")
                    Text("Once they join, they get set requests and see their sets, charts and lyrics.")
                        .font(.caption).foregroundStyle(.secondary)
                    if inviteAfterSave {
                        if name.trimmingCharacters(in: .whitespaces).isEmpty || !emailValid {
                            Text("Fill in the name and email to send it.")
                                .font(.caption).foregroundStyle(.orange)
                        } else {
                            Text("Sent to \(email.trimmingCharacters(in: .whitespaces)) when you tap Save & Invite.")
                                .font(.caption).foregroundStyle(Theme.accentLight)
                        }
                    }
                }
            }
        }
    }

    /// Standard positions first, in the web's order, then the team's own.
    static func sorted(_ list: [Position]) -> [Position] {
        let order = ["singer", "keys", "acoustic", "electric", "bass", "drums", "audio", "presenter"]
        return list.enumerated().sorted { a, b in
            let ia = order.firstIndex(of: a.element.name.lowercased()) ?? 1000
            let ib = order.firstIndex(of: b.element.name.lowercased()) ?? 1000
            return (ia, a.offset) < (ib, b.offset)
        }.map(\.element)
    }

    /// 555.555.5555, like the web (US numbers; anything else is left as typed).
    static func formatPhone(_ raw: String) -> String {
        var digits = raw.filter(\.isNumber)
        if digits.count == 11, digits.hasPrefix("1") { digits.removeFirst() }
        guard digits.count <= 10, !raw.contains("+") || digits.count == 10 else { return raw }
        let d = Array(digits)
        switch d.count {
        case 0...3: return String(d)
        case 4...6: return "\(String(d[0..<3])).\(String(d[3...]))"
        default: return "\(String(d[0..<3])).\(String(d[3..<6])).\(String(d[6...]))"
        }
    }

    private func addPosition() async {
        let n = (newPosition ?? "").trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty else { return }
        if let existing = positions.first(where: { $0.name.caseInsensitiveCompare(n) == .orderedSame }) {
            picked.insert(existing.id); newPosition = nil; return
        }
        guard let team = session.currentTeam, let user = session.user else { return }
        do {
            let p: Position = try await supabase.from("positions")
                .insert(NewPosition(name: n, category: "Other", user_id: user.id, church_id: team.id))
                .select("id,name,category").single().execute().value
            positions.append(p)
            picked.insert(p.id)
            newPosition = nil
        } catch {
            self.error = "Couldn't add that position. \(error.localizedDescription)"
        }
    }

    private func save() async {
        guard let team = session.currentTeam, let user = session.user else { return }
        saving = true
        defer { saving = false }
        let trimmedEmail = email.trimmingCharacters(in: .whitespaces)
        let trimmedPhone = phone.trimmingCharacters(in: .whitespaces)
        var payload = MemberPayload(name: name.trimmingCharacters(in: .whitespaces),
                                    email: trimmedEmail.isEmpty ? nil : trimmedEmail,
                                    phone: trimmedPhone.isEmpty ? nil : trimmedPhone,
                                    position_ids: Array(picked))
        do {
            let saved: TeamMember
            if let member {
                saved = try await supabase.from("team_members").update(payload).eq("id", value: member.id)
                    .select(TeamMember.columns).single().execute().value
            } else {
                payload.user_id = user.id
                payload.church_id = team.id
                saved = try await supabase.from("team_members").insert(payload)
                    .select(TeamMember.columns).single().execute().value
            }
            if inviteAfterSave, saved.email != nil, !["accepted", "invited"].contains(saved.joinStatus ?? "") {
                let result = await Invites.send(members: [saved.id])
                note = result
            }
            await onSaved()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func delete() async {
        guard let member else { return }
        do {
            try await supabase.from("team_members").delete().eq("id", value: member.id).execute()
            await onSaved()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Message Team and Invite to Team: pick the people, then StaffList sends it — a notification in the
/// app plus a one-way email from StaffList (no device mail app involved).
struct MessageTeamView: View {
    enum Mode { case message, invite }
    @Environment(\.dismiss) private var dismiss
    let members: [TeamMember]
    var mode: Mode = .message
    var onSent: () async -> Void = {}
    @State private var picked: Set<UUID> = []
    @State private var subject = ""
    @State private var message = ""
    @State private var sending = false
    @State private var result: String?

    /// People who can be picked: for invitations, those with an email who haven't joined yet.
    private var choices: [TeamMember] {
        let list = members.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        return mode == .invite ? list.filter { $0.email != nil && $0.joinStatus != "accepted" } : list
    }
    private var canSend: Bool {
        !picked.isEmpty && result == nil && (mode == .invite || !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    var body: some View {
        NavigationStack {
            Form {
                if mode == .message {
                    Section {
                        TextField("Subject", text: $subject)
                        ZStack(alignment: .topLeading) {
                            if message.isEmpty {
                                Text("Message").foregroundStyle(.tertiary).padding(.top, 8).padding(.leading, 5)
                            }
                            TextEditor(text: $message).frame(minHeight: 140)
                        }
                    } footer: {
                        Text("Sent from StaffList (a no-reply address). It also appears in each person's Notifications.")
                    }
                } else {
                    Section {
                        Text("Each person gets an email from StaffList with a link to join the team, plus a notification in the app if they already use StaffList.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                Section {
                    if choices.isEmpty {
                        Text(mode == .invite ? "Everyone with an email address has already joined." : "No team members yet.")
                            .font(.subheadline).foregroundStyle(.secondary)
                    } else {
                        Button(picked.count == choices.count ? "Clear All" : "Select All") {
                            picked = picked.count == choices.count ? [] : Set(choices.map(\.id))
                        }
                    }
                    ForEach(choices) { m in
                        Button {
                            if picked.contains(m.id) { picked.remove(m.id) } else { picked.insert(m.id) }
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: picked.contains(m.id) ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(picked.contains(m.id) ? AnyShapeStyle(.tint) : AnyShapeStyle(.tertiary))
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(m.name)
                                    if let e = m.email {
                                        Text(e).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                                    } else {
                                        Text("No email — in-app only").font(.caption).foregroundStyle(.orange.opacity(0.8))
                                    }
                                }
                                Spacer()
                                if mode == .invite, let label = m.joinLabel {
                                    Text(label).font(.caption2).foregroundStyle(.secondary)
                                }
                            }
                        }
                        .tint(.primary)
                    }
                } header: { Text(mode == .invite ? "Invite" : "To") }
                if let result { Section { Text(result).font(.footnote) } }
            }
            .navigationTitle(mode == .invite ? "Invite to Team" : "Message Team")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { HeaderTextButton(result == nil ? "Cancel" : "Done", prominent: result != nil) { dismiss() } }.headerIconItem()
                ToolbarItem(placement: .confirmationAction) {
                    if sending { ProgressView() } else {
                        HeaderTextButton(mode == .invite ? "Invite" : "Send") { Task { await send() } }
                            .disabled(!canSend)
                    }
                }.headerIconItem()
            }
        }
    }

    private func send() async {
        sending = true
        defer { sending = false }
        let ids = choices.map(\.id).filter { picked.contains($0) }
        switch mode {
        case .invite:
            result = await Invites.send(members: ids)
        case .message:
            result = await Invites.message(members: ids, title: subject.trimmingCharacters(in: .whitespaces),
                                           body: message.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        await onSent()
    }
}


/// The Send Request confirmation, used on the Team page and in the full-screen Serving view.
struct RequestsDialog: ViewModifier {
    @Binding var isPresented: Bool
    let selected: ServiceSet?
    let requests: [OpenRequest]
    let send: ([UUID]) -> Void

    func body(content: Content) -> some View {
        content.confirmationDialog("Send service requests", isPresented: $isPresented, titleVisibility: .visible) {
            if let set = selected {
                let ids = requests.filter { $0.setId == set.id }.map(\.id)
                Button("\(set.name) — \(ids.count) \(ids.count == 1 ? "person" : "people")") { send(ids) }
            }
            if selected == nil || Set(requests.map(\.setId)).count > 1 {
                Button("All upcoming sets — \(requests.count) \(requests.count == 1 ? "request" : "requests")") {
                    send(requests.map(\.id))
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Emails and notifies everyone scheduled who hasn't been asked yet, and reminds anyone who hasn't answered.")
        }
    }
}
