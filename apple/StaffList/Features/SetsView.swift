import SwiftUI
import Supabase

/// The current team's sets, Upcoming and Past. Members only see sets they're scheduled on — the
/// database enforces that. Admins and Leaders can create, edit and delete sets.
struct SetsView: View {
    @Environment(SessionStore.self) private var session
    @State private var sets: [ServiceSet] = []
    @State private var loading = true
    @State private var error: String?
    @State private var path: [ServiceSet] = []
    @State private var creating = false
    @State private var offline = false
    @State private var showingInbox = false
    @State private var selectedDay = Calendar.current.startOfDay(for: .now)
    /// How many upcoming sets are listed; More adds five at a time.
    @State private var upcomingShown = 5
    /// Songs in each set, like the web's "4 songs".
    @State private var songCounts: [UUID: Int] = [:]
    /// Sets I serve on in my other teams: set id → "invited" (waiting for my answer) or "accepted".
    @State private var serving: [UUID: String] = [:]
    /// Reloads the Requests section (pull to refresh).
    @State private var requestsToken = 0

    private func color(_ s: ServiceSet) -> Color { session.teamColor(s.churchId ?? session.currentTeam?.id) }
    /// The teams whose sets are on this page, for the color key (only when there's more than one).
    private var teamsShown: [Team] {
        let ids = Set(sets.compactMap(\.churchId))
        return ids.count > 1 ? session.teams.filter { ids.contains($0.id) } : []
    }

    private var canEdit: Bool { session.currentTeam?.canEdit ?? false }
    private var today: String { ServiceSet.dayFormatter.string(from: .now) }
    /// Today and later (and sets without a date), soonest first.
    private var upcoming: [ServiceSet] {
        sets.filter { ($0.serviceDate ?? today) >= today }
            .sorted { ($0.serviceDate ?? "9999") < ($1.serviceDate ?? "9999") }
    }
    private var setsOnSelectedDay: [ServiceSet] {
        sets.filter { $0.date.map { Calendar.current.isDate($0, inSameDayAs: selectedDay) } ?? false }
            .sorted { ($0.serviceTime ?? "") < ($1.serviceTime ?? "") }
    }

    /// Earlier sets, most recent first.
    private var past: [ServiceSet] {
        sets.filter { ($0.serviceDate ?? today) < today }
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section { WeeklyThoughtCard() }
                Section {
                    SetsCalendar(sets: sets, selected: $selectedDay, onOpen: { path.append($0) }, color: color)
                        .listRowInsets(EdgeInsets())
                    if !teamsShown.isEmpty { colorKey }
                }
                if !setsOnSelectedDay.isEmpty || !Calendar.current.isDateInToday(selectedDay) {
                    Section(selectedDay.formatted(.dateTime.weekday(.wide).month(UIDevice.current.userInterfaceIdiom == .phone ? .abbreviated : .wide).day())) {
                        if setsOnSelectedDay.isEmpty {
                            Text("No sets on this day").foregroundStyle(.secondary)
                            if canEdit {
                                Button { creating = true } label: { Label("New Set", systemImage: "plus") }
                            }
                        }
                        ForEach(setsOnSelectedDay) { SetRow(set: $0, songs: songCounts[$0.id], color: color($0), reply: serving[$0.id] == "invited", team: teamName($0)) }
                    }
                }
                if canEdit && !offline {
                    TeamRequestsSection(show: .pending, reloadToken: requestsToken)
                }
                if offline {
                    Label("Offline — showing your saved sets", systemImage: "icloud.slash")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                if !upcoming.isEmpty {
                    Section {
                        ForEach(upcoming.prefix(upcomingShown)) { SetRow(set: $0, songs: songCounts[$0.id], color: color($0), reply: serving[$0.id] == "invited", team: teamName($0)) }
                        if upcoming.count > upcomingShown {
                            Button {
                                withAnimation { upcomingShown += 5 }
                            } label: {
                                Label("More (\(upcoming.count - upcomingShown))", systemImage: "chevron.down")
                                    .font(.subheadline.weight(.medium))
                            }
                        }
                    } header: {
                        HStack {
                            Text("Upcoming")
                            Spacer()
                            newSetButton
                        }
                    }
                } else if canEdit && !sets.isEmpty {
                    Section {
                        Text("No upcoming sets").foregroundStyle(.secondary)
                    } header: {
                        HStack { Text("Upcoming"); Spacer(); newSetButton }
                    }
                }
                if !past.isEmpty {
                    // The two most recent; earlier sets are found on the calendar.
                    Section {
                        ForEach(past.prefix(2)) { SetRow(set: $0, songs: songCounts[$0.id], color: color($0), reply: serving[$0.id] == "invited", team: teamName($0)) }
                    } header: {
                        Text("Past")
                    } footer: {
                        if past.count > 2 { Text("For earlier sets, go back on the calendar and tap a day.") }
                    }
                }
            }
            .macCentered(896, grouped: true)
            .overlay {
                if loading && sets.isEmpty { ProgressView() }
                else if let error { ContentUnavailableView("Couldn't load sets", systemImage: "wifi.exclamationmark", description: Text(error)) }
                else if sets.isEmpty {
                    ContentUnavailableView {
                        Label("No sets yet", systemImage: "calendar")
                    } actions: {
                        if canEdit { Button("New Set") { creating = true }.buttonStyle(.chipProminent) }
                    }
                }
            }
            .navigationTitle("Sets")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: ServiceSet.self) { SetDetailView(set: $0) }
            .navigationDestination(for: String.self) { _ in MyTeamsView() }
            .toolbar {
                // The StaffList wordmark: top left on the iPad, centered on the iPhone.
                // Notifications at the top right.
                ToolbarItem(placement: UIDevice.current.userInterfaceIdiom == .pad ? .topBarLeading : .principal) {
                    Image("Wordmark")
                        .resizable()
                        .scaledToFit()
                        .frame(width: 102, height: 45)   // the wordmark is 2.26 : 1
                        .fixedSize()
                        .foregroundStyle(.primary)
                        .accessibilityLabel("StaffList")
                }
                .headerIconItem()
                ToolbarItem(placement: .topBarTrailing) {
                    HeaderIconButton("Notifications", systemImage: "bell") { showingInbox = true }
                }
                .headerIconItem()
            }
            .sheet(isPresented: $showingInbox) { InboxView() }
            .sheet(isPresented: $creating) {
                SetDetailsSheet(set: nil, startDate: selectedDay >= Calendar.current.startOfDay(for: .now) ? selectedDay : nil, onSaved: { created, _ in
                    sets.insert(created, at: 0)
                    path.append(created)
                })
            }
            .refreshable { await load(); requestsToken += 1 }
            .task { await load() }
            .onReceive(NotificationCenter.default.publisher(for: .setsChanged)) { _ in
                Task { await load() }
            }
        }
    }

    private func load() async {
        guard let team = session.currentTeam else { loading = false; return }
        loading = true
        defer { loading = false }
        do {
            // Newest first; the view splits them into Upcoming and Past.
            sets = try await supabase.from("sets")
                .select(ServiceSet.columns)
                .eq("church_id", value: team.id)
                .order("service_date", ascending: false)
                .limit(200)
                .execute()
                .value
            let own = Set(sets.map(\.id))
            sets += await loadServing(team: team.id).filter { !own.contains($0.id) }
            sets.sort { ($0.serviceDate ?? "") > ($1.serviceDate ?? "") }
            error = nil
            offline = false
            OfflineStore.save(sets, as: OfflineStore.setsKey(team.id))
            await loadSongCounts()
            let soon = OfflineStore.worthKeeping(sets)
            let teamID = team.id
            Task.detached(priority: .background) {
                await OfflineStore.prefetch(soon)
                await OfflineStore.saveLibrary(team: teamID)
            }
        } catch {
            if let saved = OfflineStore.load([ServiceSet].self, from: OfflineStore.setsKey(team.id)) {
                sets = saved
                offline = true
            } else {
                self.error = error.localizedDescription
            }
        }
    }

    /// Quiet "+ New Set", like the Team tab's Add.
    @ViewBuilder private var newSetButton: some View {
        if canEdit {
            Button { creating = true } label: {
                Label("New Set", systemImage: "plus")
            }
            .buttonStyle(.chipSmall)
        }
    }

    private func teamName(_ s: ServiceSet) -> String? {
        guard let id = s.churchId, id != session.currentTeam?.id else { return nil }
        return session.teams.first { $0.id == id }?.name
    }

    private var colorKey: some View {
        HStack(spacing: 14) {
            ForEach(teamsShown) { t in
                HStack(spacing: 5) {
                    Circle().fill(session.teamColor(t.id)).frame(width: 8, height: 8)
                    Text(t.name).lineLimit(1)
                }
            }
            Spacer()
            NavigationLink(value: "myTeams") { Text("Colors").foregroundStyle(Theme.accentLight) }
                .fixedSize()
        }
        .font(.caption).foregroundStyle(.secondary)
    }

    private struct ServingRow: Decodable {
        let set_id: UUID
        let church_id: UUID?
        let status: String?
        let song_count: Int?
    }

    /// Sets I serve on in my other teams (accepted, or waiting for my answer), like the web.
    private func loadServing(team: UUID) async -> [ServiceSet] {
        guard let rows: [ServingRow] = try? await supabase.rpc("my_serving_sets").execute().value else { return [] }
        let others = rows.filter { $0.church_id != team }
        guard !others.isEmpty else { serving = [:]; return [] }
        serving = Dictionary(others.map { ($0.set_id, $0.status ?? "accepted") }, uniquingKeysWith: { a, _ in a })
        for r in others { if let n = r.song_count { songCounts[r.set_id] = n } }
        return (try? await supabase.from("sets").select(ServiceSet.columns)
            .in("id", values: others.map { $0.set_id.uuidString }).execute().value) ?? []
    }

    private struct ItemSet: Decodable {
        let setId: UUID
        enum CodingKeys: String, CodingKey { case setId = "set_id" }
    }

    /// Counts each set's songs, in batches so no single query hits the row limit.
    private func loadSongCounts() async {
        let ids = sets.map { $0.id.uuidString }
        var counts: [UUID: Int] = [:]
        await withTaskGroup(of: [ItemSet]?.self) { group in
            for start in stride(from: 0, to: ids.count, by: 40) {
                let chunk = Array(ids[start..<min(start + 40, ids.count)])
                group.addTask {
                    try? await supabase.from("set_items").select("set_id")
                        .eq("type", value: "song").in("set_id", values: chunk)
                        .limit(1000).execute().value
                }
            }
            for await rows in group { for r in rows ?? [] { counts[r.setId, default: 0] += 1 } }
        }
        for s in sets where counts[s.id] == nil { counts[s.id] = songCounts[s.id] ?? 0 }
        songCounts = counts
    }
}

struct SetRow: View {
    let set: ServiceSet
    var songs: Int?
    var color: Color? = nil
    /// A request from another team waiting for my answer.
    var reply = false
    /// Shown for sets from another team.
    var team: String? = nil

    var body: some View {
        NavigationLink(value: set) {
            HStack(spacing: 10) {
                if let color {
                    RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 4, height: 34)
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(set.name).font(.body.weight(.medium)).lineLimit(1)
                        if reply {
                            Text("Reply").font(.caption2.weight(.semibold))
                                .padding(.horizontal, 5).padding(.vertical, 1)
                                .foregroundStyle(.orange)
                                .overlay(RoundedRectangle(cornerRadius: 4).stroke(.orange.opacity(0.6)))
                        }
                    }
                    if let when = set.whenText {
                        Text([team, when].compactMap { $0 }.joined(separator: " · "))
                            .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                Spacer(minLength: 8)
                if let songs {
                    Text("\(songs) song\(songs == 1 ? "" : "s")")
                        .font(.caption).foregroundStyle(.secondary).monospacedDigit()
                }
            }
        }
    }
}

extension ServiceSet {
    /// "Sunday, November 16, 2026 · 10:30 AM"
    var whenText: String? {
        var parts: [String] = []
        let phone = UIDevice.current.userInterfaceIdiom == .phone
        if let date { parts.append(date.formatted(.dateTime.weekday(phone ? .abbreviated : .wide).month(phone ? .abbreviated : .wide).day().year())) }
        if let time = timeValue { parts.append(time.formatted(date: .omitted, time: .shortened)) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// The service time as a Date today (only the hours and minutes matter).
    var timeValue: Date? {
        guard let serviceTime, serviceTime.count >= 5 else { return nil }
        let parts = serviceTime.split(separator: ":").compactMap { Int($0) }
        guard parts.count >= 2 else { return nil }
        return Calendar.current.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: .now)
    }
}

// MARK: - One set

struct SetDetailView: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State var set: ServiceSet
    @State private var items: [SetItem] = []
    @State private var songs: [UUID: Song] = [:]
    @State private var loading = true
    @State private var sheet: SheetKind?
    @State private var error: String?
    @State private var presenting = false
    @State private var showingCharts = false
    @State private var usingRemote = false

    @State private var arranging: SetItem?
    @State private var notice: String?
    /// Tap a song: key, arrangement and Song Leader for this set. Tap media: rename / replace.
    @State private var songOptions: SetItem?
    @State private var mediaEditing: SetItem?
    @Environment(\.horizontalSizeClass) private var sizeClass

    enum SheetKind: String, Identifiable {
        case addSong, announcement, details, media, customSlide, notes
        var id: String { rawValue }
    }

    private var canEdit: Bool { session.team(for: set)?.canEdit ?? false }
    @State private var showingBoard = false
    @State private var showingExport = false

    var body: some View {
        itemList
        .navigationTitle("Set Details")
        .squaredBackButton()
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                HeaderIconButton("Message Board", systemImage: "bubble.left.and.bubble.right") { showingBoard = true }
                    .help("Message Board: messages for everyone on this set")
                HeaderIconButton("Export", systemImage: "square.and.arrow.up") { showingExport = true }
                    .help("Export the set as a PDF or JPEG service sheet")
                HeaderIconButton("Song Viewer", systemImage: "book") { showingCharts = true }
                    .help("Song Viewer: step through the songs in order")
                    .disabled(!items.contains { $0.type == "song" })
                if session.team(for: set)?.canPresent ?? false {
                    HeaderIconButton("Remote", systemImage: "iphone.radiowaves.left.and.right") { usingRemote = true }
                        .help("Phone remote: control this set while an iPad or Mac presents it")
                        .disabled(items.isEmpty)
                    HeaderIconButton("Present", systemImage: "play.display") { presenting = true }
                        .disabled(items.isEmpty)
                }
            }
            .headerIconItem()
        }
        .navigationDestination(isPresented: $showingBoard) { SetMessageBoardView(setID: set.id, setName: set.name) }
        .sheet(isPresented: $showingExport) { ExportSetSheet(setID: set.id, setName: set.name) }
        .fullScreenCover(isPresented: $presenting) { PresenterView(set: set) }
        .fullScreenCover(isPresented: $showingCharts) { SetChartsView(set: set) }
        .fullScreenCover(isPresented: $usingRemote) { RemoteView(setID: set.id) }
        .sheet(item: $sheet) { kind in sheetView(kind) }
        .sheet(item: $songOptions) { item in
            if let id = item.songId, let song = songs[id] {
                SongItemSheet(set: set, item: item, song: song,
                              onChange: { await updateContent($0, on: item) },
                              onRemove: { await removeItem(item) })
            }
        }
        .sheet(item: $mediaEditing) { item in
            if item.content["custom_slide"] != nil {
                CustomSlideSheet(churchID: set.churchId, existing: item.content) { content in await updateContent(content, on: item) }
            } else {
            MediaItemSheet(item: item, onSave: { await updateContent($0, on: item) }, onRemove: { await removeItem(item) })
            }
        }
        .sheet(item: $arranging) { item in
            if let id = item.songId, let song = songs[id] {
                SetArrangementSheet(song: song, initial: item.arrangement) { order in
                    Task { await setArrangement(order, on: item) }
                }
            }
        }
        .alert("Something went wrong", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK") {}
        } message: { Text(error ?? "") }
        .refreshable { await load() }
        .task { await load() }
        // Opening a set, and every add / remove / move / edit, saves it again for offline use
        // (slides, songs and the set's pictures). A moment after the last change, so a burst of
        // edits saves once.
        .task(id: items) {
            guard !items.isEmpty, OfflineStore.enabled else { return }
            try? await Task.sleep(for: .seconds(2))
            if Task.isCancelled { return }
            let id = set.id
            Task.detached(priority: .utility) { await OfflineStore.refreshSet(id) }
        }
    }

    private var itemList: some View {
        List {
            detailsSection
            Section {
                if items.isEmpty {
                    if loading {
                        HStack { Spacer(); ProgressView(); Spacer() }
                    } else {
                        HStack(spacing: 12) {
                            Image(systemName: "square.stack").foregroundStyle(.secondary).frame(width: 30)
                            Text(canEdit ? "Nothing in this set yet — add songs, a welcome, announcements or media." : "The leader hasn't added the program yet.")
                                .foregroundStyle(.secondary)
                        }

                    }
                }
                // Worship Leader Note items: hidden from the rest of the team when the team's setting says so.
                ForEach(session.leaderNotesVisible(for: set) ? items : items.filter { $0.type != "note" }) { item in
                    row(item)
                }
                .onMove { from, to in move(from: from, to: to) }
                .onDelete { offsets in remove(at: offsets) }
                .moveDisabled(!canEdit)
                .deleteDisabled(!canEdit)
            } header: {
                HStack {
                    Text("Program")
                    Spacer()
                    if canEdit { addMenu.textCase(nil) }
                }
            } footer: {
                if !items.isEmpty {
                    Text("\(items.count) item\(items.count == 1 ? "" : "s")\(canEdit ? " · press and hold to reorder, swipe to remove" : "")")
                }
            }
            SetTeamSection(set: set)
        }
        .macCentered(768, grouped: true)
        .environment(\.defaultMinListRowHeight, 30)
    }

    @ViewBuilder private func sheetView(_ kind: SheetKind) -> some View {
        switch kind {
        case .addSong:
            AddSongSheet { song in Task { await addSong(song) } }
        case .announcement:
            AnnouncementSheet { title, slides in Task { await addAnnouncement(title: title, slides: slides) } }
        case .details:
            SetDetailsSheet(set: set, hasProgram: !items.isEmpty, onSaved: { saved, message in
                set = saved
                notice = message
            }, onDeleted: { dismiss() })
        case .media:
            MediaLibraryView(onPick: { media in Task { await add(type: "media", content: media.setItemContent) } })
        case .customSlide:
            CustomSlideSheet(churchID: set.churchId) { content in await add(type: "media", content: content) }
        case .notes:
            AddLeaderNotesSheet(entries: noteTargets, canSaveToSong: canEdit, isPro: session.team(for: set)?.isPaid ?? false,
                                onSaved: { id, n in
                                    if var updated = songs[id] { updated.metadata?.leaderNote = n; songs[id] = updated }
                                },
                                onAdd: { picked in try await addNotes(picked) })
        }
    }

    private func addSong(_ song: Song) async {
        var content: JSONObject = [:]
        content["song_id"] = .string(song.id.uuidString)
        content["song_title"] = .string(song.title)
        content["song_artist"] = .string(song.artist ?? "")
        await add(type: "song", content: content)
    }

    private func addAnnouncement(title: String, slides: [[String]]) async {
        var slideValues: [AnyJSON] = []
        for lines in slides {
            let lineValues: [AnyJSON] = lines.map { AnyJSON.string($0) }
            let slide: JSONObject = ["lines": AnyJSON.array(lineValues)]
            slideValues.append(AnyJSON.object(slide))
        }
        var content: JSONObject = [:]
        content["title"] = .string(title)
        content["slides"] = .array(slideValues)
        await add(type: "announcement", content: content)
    }

    private func addWelcome() async {
        var content: JSONObject = [:]
        content["title"] = .string("Welcome")
        content["subtitle"] = .string("Glad you're here!")
        await add(type: "welcome", content: content)
    }

    /// A slim strip above the program: when and where, plus extra times and repeat on one small
    /// line, with a pencil to edit (Admins and Leaders). The set's name is in the title bar —
    /// the details were entered when the set was created, so the screen is about the program.
    private var detailsSection: some View {
        // The set: its name, when (date · time · length) and where. Edit sits in the header,
        // like Add Item and Assign below, and edits all of them together.
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text(set.name).font(.title3.weight(.bold)).foregroundStyle(.primary).lineLimit(2)
                detailLine(whenLine, "calendar")
                if let venue = set.venueText { detailLine(venue, "mappin.and.ellipse") }
                if let more = extraLine { detailLine(more, "clock.arrow.circlepath") }
                if let notice {
                    Text(notice).font(.caption).foregroundStyle(.tint)
                }
            }
            .padding(.vertical, 2)
        } header: {
            HStack {
                Text("Set")
                Spacer()
                if canEdit {
                    Button { sheet = .details } label: {
                        Label("Edit", systemImage: "pencil")
                    }
                    .buttonStyle(.chipSmall)
                    .accessibilityLabel("Edit the set's name, date, time, length and location")
                }
            }
        }
    }

    private func detailLine(_ text: String, _ icon: String) -> some View {
        Label {
            Text(text).foregroundStyle(.secondary).lineLimit(2)
        } icon: {
            Image(systemName: icon).foregroundStyle(Theme.accentLight).frame(width: 16)
        }
        .font(.subheadline)
        .labelStyle(.titleAndIcon)
    }

    /// Other times and the repeat rule: "Rehearsal Fri 7:00 PM · Repeats weekly"
    private var extraLine: String? {
        var parts: [String] = []
        for t in set.extraTimes ?? [] {
            var p = t.label
            if let d = ServiceSet.dayFormatter.date(from: t.date) { p += " " + d.formatted(.dateTime.weekday(.abbreviated)) }
            if let c = SetDetailsSheet.clock(t.time) { p += " " + c.formatted(date: .omitted, time: .shortened) }
            parts.append(p)
        }
        if set.seriesId != nil, let rule = set.recurrence { parts.append(Self.repeatText(rule, from: set.date)) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// "Main Sanctuary · Rehearsal Fri 7:00 PM · Repeats weekly"
    private var moreLine: String? {
        var parts: [String] = []
        if let venue = set.venueText { parts.append(venue) }
        for t in set.extraTimes ?? [] {
            var p = t.label
            if let d = ServiceSet.dayFormatter.date(from: t.date) { p += " " + d.formatted(.dateTime.weekday(.abbreviated)) }
            if let c = SetDetailsSheet.clock(t.time) { p += " " + c.formatted(date: .omitted, time: .shortened) }
            parts.append(p)
        }
        if set.seriesId != nil, let rule = set.recurrence { parts.append(Self.repeatText(rule, from: set.date)) }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// "Sunday, November 16, 2026 · 10:00 AM · 1 hr 30 min"
    private var whenLine: String {
        var parts: [String] = []
        if let d = set.date { parts.append(d.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day().year())) }
        if let t = set.timeValue { parts.append(t.formatted(date: .omitted, time: .shortened)) }
        if set.timeValue != nil, let m = set.durationMin { parts.append(SetDetailsSheet.durationLabel(m)) }
        return parts.isEmpty ? "No date yet" : parts.joined(separator: " · ")
    }

    static func extraTimeText(_ t: ExtraTime) -> String {
        var parts: [String] = []
        if let d = ServiceSet.dayFormatter.date(from: t.date) { parts.append(d.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())) }
        if let clock = SetDetailsSheet.clock(t.time) { parts.append(clock.formatted(date: .omitted, time: .shortened)) }
        if t.time != nil, let m = t.minutes { parts.append(SetDetailsSheet.durationLabel(m)) }
        return parts.joined(separator: " · ")
    }

    /// "Weekly · 12 sets", "Monthly (last Sunday) until Mar 1, 2027", "Monthly (day 15) · 6 sets".
    static func repeatText(_ r: RepeatRule, from start: Date?) -> String {
        var f = ["weekly": "Weekly", "biweekly": "Every 2 weeks", "monthly": "Monthly"][r.freq] ?? "Repeats"
        if r.freq == "monthly", let start {
            if r.by == "date" {
                f += " (day \(Calendar.current.component(.day, from: start)))"
            } else {
                let n = r.week ?? SetDetailsSheet.weekOfMonth(start)
                f += " (\(["1st", "2nd", "3rd", "4th", "last"][min(max(n, 0), 4)]) \(start.formatted(.dateTime.weekday(.wide))))"
            }
        }
        if let u = r.until, let d = ServiceSet.dayFormatter.date(from: u) { return "\(f) until \(d.formatted(date: .abbreviated, time: .omitted))" }
        return "\(f) · \(r.count ?? 12) sets"
    }

    /// The one key a song shows in this set: the key chosen for this set, else the song's
    /// Preferred Key, else its original key. Changing it here never changes the song.
    static func setKey(_ item: SetItem, _ song: Song) -> String? {
        let m = song.metadata
        for k in [item.key, m?.preferredKey, m?.originalKey, m?.key] { if let k, !k.isEmpty { return k } }
        return nil
    }

    private var addMenu: some View {
        Menu {
            Button("Add Song", systemImage: "music.note") { sheet = .addSong }
            Button("Custom Slide", systemImage: "sparkles.rectangle.stack") {
                if session.team(for: set)?.isPaid ?? false { sheet = .customSlide } else { error = "Custom Slides are part of Pro. Upgrade your team at stafflist.app → Settings → Subscription Plans." }
            }
            Button("Add Media", systemImage: "photo.on.rectangle") { sheet = .media }
            if session.team(for: set)?.isPaid ?? false {
                Button("Add Worship Leader Notes", systemImage: "text.quote") {
                    if noteTargets.isEmpty { error = "Every song in this set already has a note." } else { sheet = .notes }
                }
            }
            Button("Add Blank Slide", systemImage: "rectangle") { Task { await add(type: "blank", content: JSONObject()) } }
        } label: {
            // Same as New Set on the Sets page.
            Label("Add Item", systemImage: "plus")
        }
        .menuStyle(.button)
        .buttonStyle(.chipSmall)
    }

    @ViewBuilder private func row(_ item: SetItem) -> some View {
        if item.type == "song", let id = item.songId, let song = songs[id], canEdit {
            // Like the web: tap a song for its key, arrangement and Song Leader in this set.
            Button { songOptions = item } label: {
                HStack(spacing: 12) {
                    ItemIcon(type: "song")
                    VStack(alignment: .leading, spacing: 1) {
                        SongRow(song: song, showKeys: false, review: song.needsReview)
                        if let lead = item.content["lead"]?.objectValue?["name"]?.stringValue {
                            Label(lead, systemImage: "music.mic").font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                    if let key = Self.setKey(item, song) {
                        Text(Song.shortKey(key)).font(.caption.bold()).foregroundStyle(.tint)
                    }
                    Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary)
                }
                .contentShape(Rectangle())
            }
            .tint(.primary)
        } else if item.type == "song", let id = item.songId, let song = songs[id] {
            NavigationLink {
                SongView(song: song, setKey: item.key)
            } label: {
                HStack(spacing: 12) {
                    ItemIcon(type: "song")
                    SongRow(song: song, showKeys: false)
                    if let key = Self.setKey(item, song) {
                        Text(Song.shortKey(key)).font(.caption.bold()).foregroundStyle(.tint)
                    }
                }
            }
            .contextMenu {
                if canEdit {
                    Button("Song Order for This Set", systemImage: "list.number") { arranging = item }
                Menu("Key for This Set", systemImage: "tuningfork") {
                        Button("Song's Key" + (song.key.map { " (\(Song.shortKey($0)))" } ?? "")) {
                            Task { await setKey(nil, on: item) }
                        }
                        ForEach(MusicKeys.options(like: song.key), id: \.self) { k in
                            Button(Song.shortKey(k)) { Task { await setKey(k, on: item) } }
                        }
                    }
                }
            }
        } else if item.type == "note" {
            NavigationLink {
                NoteView(content: noteContent(item))
            } label: {
                ItemLabel(item: item)
            }
        } else if item.type == "media" && canEdit {
            Button { mediaEditing = item } label: {
                HStack {
                    ItemLabel(item: item)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary)
                }
                .contentShape(Rectangle())
            }
            .tint(.primary)
        } else {
            ItemLabel(item: item)
        }
    }

    /// Saves a program item's content (key, arrangement, Song Leader, media name or slides).
    private func updateContent(_ content: JSONObject, on item: SetItem) async {
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { return }
        do {
            let patch: JSONObject = ["content": AnyJSON.object(content)]
            try await supabase.from("set_items").update(patch).eq("id", value: item.id).execute()
            items[index].content = content
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func removeItem(_ item: SetItem) async {
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { return }
        remove(at: IndexSet(integer: index))
    }

    /// A note item shows its song's saved Worship Leader Note when the song has one (edited since).
    private func noteContent(_ item: SetItem) -> JSONObject {
        var c = item.content
        guard let sid = c["song_id"]?.stringValue, let id = UUID(uuidString: sid),
              let n = songs[id]?.metadata?.savedLeaderNote else { return c }
        c["summary"] = .string(n.summary)
        c["reflection"] = .string(n.reflection)
        c["verses"] = n.json.objectValue?["verses"] ?? .array([])
        return c
    }

    /// Song items that don't have a Worship Leader Note in the set yet.
    private var noteTargets: [AddLeaderNotesSheet.Entry] {
        var noted = Set<String>()
        for item in items where item.type == "note" { if let s = item.content["song_id"]?.stringValue { noted.insert(s.lowercased()) } }
        return items.compactMap { item in
            guard item.type == "song", let id = item.songId, !noted.contains(id.uuidString.lowercased()), let song = songs[id] else { return nil }
            return AddLeaderNotesSheet.Entry(id: item.id, song: song)
        }
    }

    /// Puts each picked note just before its song item.
    private func addNotes(_ picked: [(itemID: UUID, note: LeaderNote)]) async throws {
        for (itemID, n) in picked {
            guard let at = items.firstIndex(where: { $0.id == itemID }), let id = items[at].songId, let song = songs[id] else { continue }
            var content: JSONObject = [:]
            content["song_id"] = .string(id.uuidString.lowercased())
            content["song_title"] = .string(song.title)
            content["song_artist"] = .string(song.artist ?? "")
            content["summary"] = .string(n.summary)
            content["reflection"] = .string(n.reflection)
            content["verses"] = .array(n.verses.map { v in .object(["reference": .string(v.reference), "text": .string(v.text)]) })
            let row = NewSetItem(set_id: set.id, type: "note", content: content, position: items[at].position)
            let saved: SetItem = try await supabase.from("set_items").insert(row).select(SetItem.columns).single().execute().value
            items.insert(saved, at: at)
            for i in items.indices where i > at {
                items[i].position += 1
                let patch: JSONObject = ["position": .integer(items[i].position)]
                try await supabase.from("set_items").update(patch).eq("id", value: items[i].id).execute()
            }
        }
    }

    private func setArrangement(_ order: [String]?, on item: SetItem) async {
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { return }
        var content = items[index].content
        if let order, !order.isEmpty { content["arrangement"] = .array(order.map { AnyJSON.string($0) }) }
        else { content.removeValue(forKey: "arrangement") }
        do {
            let patch: JSONObject = ["content": AnyJSON.object(content)]
            try await supabase.from("set_items").update(patch).eq("id", value: item.id).execute()
            items[index].content = content
        } catch {
            self.error = error.localizedDescription
        }
    }

    // MARK: Loading and saving

    private func load() async {
        defer { loading = false }
        do {
            items = try await supabase.from("set_items")
                .select(SetItem.columns)
                .eq("set_id", value: set.id)
                .order("position")
                .execute()
                .value
            await loadSongs()
            // Keep this set's program for offline use (the slides are saved a moment later too).
            OfflineStore.saveContents(set.id, items: items, songs: items.compactMap { $0.songId.flatMap { songs[$0] } })
        } catch {
            // Offline: use the saved copy of this set, if there is one.
            if let saved = OfflineStore.savedContents(set.id) {
                items = saved.items
                for s in saved.songs { songs[s.id] = s }
                // Songs not in the saved copy: from the saved Song Library.
                if let team = session.team(for: set), let library = OfflineStore.load([Song].self, from: OfflineStore.songsKey(team.id)) {
                    let need = Set(items.compactMap(\.songId)).subtracting(songs.keys)
                    for s in library where need.contains(s.id) { songs[s.id] = s }
                }
            } else {
                self.error = "This set hasn't been saved on this device yet — open it once with internet and it'll be here offline."
            }
        }
    }

    private func loadSongs() async {
        let ids = Set(items.compactMap(\.songId)).subtracting(songs.keys).map(\.uuidString)
        guard !ids.isEmpty else { return }
        if let found: [Song] = try? await supabase.from("songs").select(Song.columns).in("id", values: ids).execute().value {
            for s in found { songs[s.id] = s }
        }
    }

    private func add(type: String, content: JSONObject) async {
        do {
            let row = NewSetItem(set_id: set.id, type: type, content: content, position: (items.map(\.position).max() ?? -1) + 1)
            let saved: SetItem = try await supabase.from("set_items").insert(row).select(SetItem.columns).single().execute().value
            items.append(saved)
            await loadSongs()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func move(from source: IndexSet, to destination: Int) {
        items.move(fromOffsets: source, toOffset: destination)
        var changed: [(UUID, Int)] = []
        for i in items.indices where items[i].position != i {
            items[i].position = i
            changed.append((items[i].id, i))
        }
        Task {
            do {
                for (id, position) in changed {
                    let patch: JSONObject = ["position": AnyJSON.integer(position)]
                    try await supabase.from("set_items").update(patch).eq("id", value: id).execute()
                }
            } catch {
                self.error = "Couldn't save the new order. \(error.localizedDescription)"
                await load()
            }
        }
    }

    private func remove(at offsets: IndexSet) {
        let doomed = offsets.map { items[$0].id.uuidString }
        items.remove(atOffsets: offsets)
        Task {
            do {
                try await supabase.from("set_items").delete().in("id", values: doomed).execute()
            } catch {
                self.error = error.localizedDescription
                await load()
            }
        }
    }

    private func setKey(_ key: String?, on item: SetItem) async {
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { return }
        var content = items[index].content
        if let key { content["key"] = .string(key) } else { content.removeValue(forKey: "key") }
        do {
            let patch: JSONObject = ["content": AnyJSON.object(content)]
            try await supabase.from("set_items").update(patch).eq("id", value: item.id).execute()
            items[index].content = content
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Sheets

/// Pick a song from the team's library to add to a set.
struct AddSongSheet: View {
    @Environment(SessionStore.self) private var session
    @Environment(\.dismiss) private var dismiss
    var onPick: (Song) -> Void
    @State private var songs: [Song] = []
    @State private var search = ""

    private var filtered: [Song] {
        let q = search.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return songs }
        return songs.filter { $0.title.lowercased().contains(q) || ($0.artist ?? "").lowercased().contains(q) }
    }

    var body: some View {
        NavigationStack {
            List(filtered) { song in
                Button {
                    onPick(song)
                    dismiss()
                } label: {
                    SongRow(song: song)
                }
                .tint(.primary)
            }
            .listStyle(.plain)
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search songs")
            .navigationTitle("Add Song")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { HeaderIconButton("Cancel", systemImage: "xmark") { dismiss() } }.headerIconItem() }
            .task {
                guard let team = session.currentTeam else { return }
                songs = (try? await supabase.from("songs").select(Song.columns)
                    .eq("church_id", value: team.id).order("title").limit(5000).execute().value) ?? []
            }
        }
    }
}

/// An announcement: a title and one or more slides (separate slides with a blank line).
struct AnnouncementSheet: View {
    @Environment(\.dismiss) private var dismiss
    var onSave: (String, [[String]]) -> Void
    @State private var title = "Announcements"
    @State private var text = ""

    private var slides: [[String]] {
        text.components(separatedBy: "\n\n")
            .map { $0.split(separator: "\n").map { String($0).trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }
            .filter { !$0.isEmpty }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section { TextField("Title", text: $title) }
                Section {
                    TextEditor(text: $text).frame(minHeight: 200)
                } header: {
                    Text("Slides")
                } footer: {
                    Text("Leave a blank line between slides. \(slides.count) slide\(slides.count == 1 ? "" : "s").")
                }
            }
            .navigationTitle("Announcement")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { HeaderIconButton("Cancel", systemImage: "xmark") { dismiss() } }.headerIconItem()
                ToolbarItem(placement: .confirmationAction) {
                    HeaderTextButton("Add") { onSave(title, slides); dismiss() }.disabled(slides.isEmpty)
                }.headerIconItem()
            }
        }
    }
}

/// A song's order of sections for one set only (the song itself keeps its own order).
struct SetArrangementSheet: View {
    @Environment(\.dismiss) private var dismiss
    let song: Song
    var onSave: ([String]?) -> Void
    @State private var order: [String]
    private let sections: [String]

    init(song: Song, initial: [String]?, onSave: @escaping ([String]?) -> Void) {
        self.song = song
        self.onSave = onSave
        let own = slideSequence(song.slides)
        var unique: [String] = []
        for label in own where !unique.contains(label) { unique.append(label) }
        sections = unique
        _order = State(initialValue: initial ?? own)
    }

    var body: some View {
        NavigationStack {
            ArrangementEditor(title: song.title, order: $order, sections: sections,
                              resetLabel: "Use the Song's Own Order", onReset: { order = slideSequence(song.slides) })
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { HeaderIconButton("Cancel", systemImage: "xmark") { dismiss() } }.headerIconItem()
                    ToolbarItem(placement: .confirmationAction) {
                        HeaderTextButton("Save") {
                            onSave(order == slideSequence(song.slides) ? nil : order)
                            dismiss()
                        }
                    }.headerIconItem()
                }
        }
    }
}

/// A Worship Leader Note: summary, reflection and Scripture for a song.
struct NoteView: View {
    let content: JSONObject

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(content["song_title"]?.stringValue ?? "Song").font(.title2.bold())
                    if let a = content["song_artist"]?.stringValue, !a.isEmpty { Text(a).foregroundStyle(.secondary) }
                }
                if let s = content["summary"]?.stringValue, !s.isEmpty {
                    section("Summary") { Text(s) }
                }
                if let r = content["reflection"]?.stringValue, !r.isEmpty {
                    section("Reflection") { Text(r) }
                }
                if let verses = content["verses"]?.arrayValue, !verses.isEmpty {
                    section("Scripture") {
                        ForEach(Array(verses.enumerated()), id: \.offset) { _, v in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(v.objectValue?["reference"]?.stringValue ?? "").font(.headline).foregroundStyle(.tint)
                                Text("“\(v.objectValue?["text"]?.stringValue ?? "")”").italic().font(.system(.body, design: .serif))
                            }
                        }
                    }
                }
            }
            .padding()
            .frame(maxWidth: 720, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .navigationTitle("Worship Leader Note")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func section<C: View>(_ title: String, @ViewBuilder _ body: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title.uppercased()).font(.caption.bold()).foregroundStyle(.secondary)
            body()
        }
    }
}

/// The web Program list's item icon: a tinted rounded square (src/pages/SetEditor.jsx ITEM_ICONS / ITEM_COLORS).
struct ItemIcon: View {
    let type: String

    var body: some View {
        Image(systemName: Self.symbol(type))
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Self.color(type))
            .frame(width: 30, height: 30)
            .background(Self.color(type).opacity(type == "song" ? 0.2 : 0.12), in: RoundedRectangle(cornerRadius: 7))
    }

    static func symbol(_ type: String) -> String {
        switch type {
        case "song": return "music.note"
        case "welcome": return "star"
        case "announcement": return "megaphone"
        case "blank": return "square"
        case "media": return "folder"
        case "note": return "square.and.pencil"
        default: return "square.stack"
        }
    }

    static func color(_ type: String) -> Color {
        switch type {
        case "song": return Theme.accentLight
        case "welcome": return Color(red: 0.98, green: 0.80, blue: 0.08)       // yellow-400
        case "announcement": return Color(red: 0.98, green: 0.57, blue: 0.24)  // orange-400
        case "media": return Color(red: 0.75, green: 0.52, blue: 0.99)         // purple-400
        case "note": return Color(red: 0.98, green: 0.57, blue: 0.24)
        default: return .secondary
        }
    }
}

struct ItemLabel: View {
    let item: SetItem

    var body: some View {
        HStack(spacing: 12) {
            ItemIcon(type: item.type)
            Text(item.displayTitle)
                .foregroundStyle(item.type == "song" ? .secondary : .primary)
        }
    }
}

/// Row size shared by the set's Program and Team tables, so they match: the list's standard
/// spacing, with every row at least as tall as the Program's item icon.
enum SetRowMetrics {
    static let minHeight: CGFloat = 30
}


/// Add Item → Worship Leader Notes: the notes already saved on each song are ready to add; only the
/// songs missing a note are listed to write (with AI, or by hand). New notes are saved to the song.
struct AddLeaderNotesSheet: View {
    struct Entry: Identifiable { let id: UUID; let song: Song }   // id: the song's set item
    let entries: [Entry]
    let canSaveToSong: Bool
    let isPro: Bool
    var onSaved: (UUID, LeaderNote) -> Void
    var onAdd: ([(itemID: UUID, note: LeaderNote)]) async throws -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var written: [UUID: LeaderNote] = [:]
    @State private var picked: Set<UUID> = []
    @State private var writing: UUID?
    @State private var adding = false
    @State private var own: Entry?
    @State private var error: String?
    @State private var started = false

    private func note(_ e: Entry) -> LeaderNote? { written[e.id] ?? e.song.metadata?.savedLeaderNote }
    private var missing: [Entry] { entries.filter { note($0) == nil } }
    private var ready: [Entry] { entries.filter { note($0) != nil } }
    private var toAdd: [(itemID: UUID, note: LeaderNote)] { ready.filter { picked.contains($0.id) }.compactMap { e in note(e).map { (itemID: e.id, note: $0) } } }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text("Each song's note goes just before it in the set (shown in the Song Viewer, not on the TV). Notes already saved on a song are used as they are; only the songs missing one need a note.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if !missing.isEmpty {
                    Section {
                        ForEach(missing) { e in
                            HStack(spacing: 8) {
                                songLabel(e)
                                Spacer(minLength: 4)
                                Button { Task { await writeAI([e]) } } label: {
                                    if writing == e.id { ProgressView().controlSize(.small) } else { Label("AI", systemImage: "sparkles") }
                                }
                                .buttonStyle(.chipSmall).disabled(!isPro || writing != nil || adding)
                                .accessibilityLabel("Write the note for \(e.song.title) with AI")
                                Button { own = e } label: { Label("Write", systemImage: "plus") }
                                    .buttonStyle(.chipSmall).disabled(writing != nil || adding)
                                    .accessibilityLabel("Write the note for \(e.song.title) yourself")
                            }
                        }
                    } header: {
                        HStack {
                            Text("Missing a Note · \(missing.count)")
                            Spacer()
                            if missing.count > 1 {
                                Button { Task { await writeAI(missing) } } label: { Label("Write All with AI", systemImage: "sparkles") }
                                    .buttonStyle(.chipSmall).disabled(!isPro || writing != nil || adding)
                            }
                        }
                    } footer: {
                        if !isPro { Text("AI notes are part of Pro. You can still write your own.") }
                    }
                }
                if !ready.isEmpty {
                    Section("Ready · \(ready.count)") {
                        ForEach(ready) { e in
                            Toggle(isOn: Binding(get: { picked.contains(e.id) }, set: { on in if on { picked.insert(e.id) } else { picked.remove(e.id) } })) {
                                VStack(alignment: .leading, spacing: 2) {
                                    songLabel(e)
                                    Text(written[e.id] != nil ? "Written now" : "Saved note").font(.caption2)
                                        .foregroundStyle(written[e.id] != nil ? .green : .secondary)
                                }
                            }
                        }
                    }
                }
                if let error { Section { Text(error).font(.footnote).foregroundStyle(.red) } }
            }
            .navigationTitle("Worship Leader Notes")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { HeaderIconButton("Cancel", systemImage: "xmark") { dismiss() } }.headerIconItem()
                ToolbarItem(placement: .confirmationAction) {
                    if adding { ProgressView() } else {
                        HeaderTextButton(toAdd.isEmpty ? "Add" : "Add \(toAdd.count)") { Task { await add() } }.disabled(toAdd.isEmpty || writing != nil)
                    }
                }.headerIconItem()
            }
            .onAppear {
                guard !started else { return }
                started = true
                picked = Set(entries.filter { $0.song.metadata?.savedLeaderNote != nil }.map(\.id))
            }
            .sheet(item: $own) { e in
                LeaderNoteSheet(title: e.song.title, artist: e.song.artist ?? "", note: LeaderNote(summary: "", reflection: "", verses: []),
                                canEdit: true, startEditing: true) { n in
                    if !n.isEmpty { await keep(e, n) }
                }
            }
        }
    }

    private func songLabel(_ e: Entry) -> some View {
        (Text(e.song.title).font(.subheadline.weight(.medium))
         + Text((e.song.artist ?? "").isEmpty ? "" : "  ·  \(e.song.artist ?? "")").font(.caption).foregroundColor(.secondary))
            .lineLimit(1)
    }

    private func keep(_ e: Entry, _ n: LeaderNote) async {
        written[e.id] = n
        picked.insert(e.id)
        if canSaveToSong { try? await SongNotes.save(songID: e.song.id, ["leader_note": n.json]) }
        onSaved(e.song.id, n)
    }

    private func writeAI(_ list: [Entry]) async {
        error = nil
        for e in list {
            writing = e.id
            do {
                let n = try await SongNotes.write(title: e.song.title, artist: e.song.artist ?? "", lyrics: e.song.rawLyrics ?? "")
                await keep(e, n)
            } catch {
                self.error = AITools.message(for: error)
                break
            }
        }
        writing = nil
    }

    private func add() async {
        adding = true
        defer { adding = false }
        do {
            try await onAdd(toAdd)
            dismiss()
        } catch {
            self.error = AITools.message(for: error)
        }
    }
}


/// Set Details → Export: the set as a one-page service sheet (order of service with keys,
/// arrangements, leads and band notes, and who's serving), as a PDF or a JPEG, to share or save.
struct ExportSetSheet: View {
    let setID: UUID
    let setName: String
    @Environment(\.dismiss) private var dismiss
    @State private var format = "pdf"
    @State private var team = true
    @State private var band = true
    @State private var busy = false
    @State private var fileURL: URL?
    @State private var error: String?

    private struct ExportBody: Encodable { let set_id: String; let format: String; let team: Bool; let band: Bool }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("File type", selection: $format) {
                        Text("PDF").tag("pdf")
                        Text("JPEG image").tag("jpeg")
                    }
                    .pickerStyle(.segmented)
                    .onChange(of: format) { fileURL = nil }
                } footer: {
                    Text(format == "pdf" ? "Best for printing." : "Best for texting to the team.")
                }
                Section {
                    Toggle("Who's Serving", isOn: $team).onChange(of: team) { fileURL = nil }
                    Toggle("Band Notes", isOn: $band).onChange(of: band) { fileURL = nil }
                } footer: {
                    Text("A one-page sheet with the set's date, time and place, and the order of service with each song's key, arrangement and lead.")
                }
                Section {
                    if let fileURL {
                        ShareLink(item: fileURL) { Label("Share or Save \(format == "pdf" ? "PDF" : "JPEG")", systemImage: "square.and.arrow.up") }
                    } else {
                        Button { Task { await build() } } label: {
                            HStack {
                                Label("Create \(format == "pdf" ? "PDF" : "JPEG")", systemImage: format == "pdf" ? "doc.richtext" : "photo")
                                if busy { Spacer(); ProgressView() }
                            }
                        }
                        .disabled(busy)
                    }
                }
                if let error { Section { Text(error).font(.footnote).foregroundStyle(.red) } }
            }
            .navigationTitle("Export Set")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { HeaderTextButton("Done") { dismiss() } }.headerIconItem() }
        }
        .presentationDetents([.medium, .large])
    }

    private func build() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            let data = try await StaffListAPI.shared.postData("export-set", ExportBody(set_id: setID.uuidString.lowercased(), format: format, team: team, band: band))
            let safe = setName.components(separatedBy: CharacterSet(charactersIn: "/\\:?%*|\"<>")).joined().trimmingCharacters(in: .whitespaces)
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(safe.isEmpty ? "Set" : safe).\(format == "pdf" ? "pdf" : "jpg")")
            try data.write(to: url, options: .atomic)
            fileURL = url
        } catch {
            self.error = AITools.message(for: error)
        }
    }
}
