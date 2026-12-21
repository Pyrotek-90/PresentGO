import Foundation
import Supabase
import UIKit
import CryptoKit

/// Copies of what the app last loaded, kept on the iPad so Sunday works without internet:
/// the team's songs and sets, and each upcoming set's presentation (slides, items and songs).
/// Plain JSON files in Application Support — small, and easy to throw away.
/// Settings → Offline Copies turns it off (and clears what's saved); it's on by default.
enum OfflineStore {
    static let enabledKey = "offlineEnabled"
    static var enabled: Bool { UserDefaults.standard.object(forKey: enabledKey) as? Bool ?? true }

    private static let folder: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let url = base.appendingPathComponent("Offline", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }()

    private static func file(_ name: String) -> URL { folder.appendingPathComponent(name + ".json") }

    static func save<T: Encodable>(_ value: T, as name: String) {
        guard enabled, let data = try? JSONEncoder().encode(value) else { return }
        try? data.write(to: file(name), options: .atomic)
    }

    static func load<T: Decodable>(_ type: T.Type, from name: String) -> T? {
        guard enabled, let data = try? Data(contentsOf: file(name)) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    static func savedAt(_ name: String) -> Date? {
        (try? FileManager.default.attributesOfItem(atPath: file(name).path))?[.modificationDate] as? Date
    }

    static func clear() {
        try? FileManager.default.removeItem(at: folder)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    static func teamsKey(_ user: UUID) -> String { "teams-\(user.uuidString)" }
    static func songsKey(_ team: UUID) -> String { "songs-\(team.uuidString)" }
    static func setsKey(_ team: UUID) -> String { "sets-\(team.uuidString)" }
    static func presentationKey(_ set: UUID) -> String { "present-\(set.uuidString)" }
    static func contentsKey(_ set: UUID) -> String { "setitems-\(set.uuidString)" }

    /// A set's program (its items and their songs), read straight from the database — so the set
    /// opens offline even if its slides were never built.
    struct SetContents: Codable { let items: [SetItem]; let songs: [Song] }

    static func saveContents(_ setID: UUID, items: [SetItem], songs: [Song]) {
        save(SetContents(items: items, songs: songs), as: contentsKey(setID))
    }

    /// The saved program of a set: the presentation copy, else the plain contents copy.
    static func savedContents(_ setID: UUID) -> SetContents? {
        let a = load(SetPresentation.self, from: presentationKey(setID)).map { SetContents(items: $0.items, songs: $0.songs) }
        let b = load(SetContents.self, from: contentsKey(setID))
        // Whichever was saved last.
        switch (a, b) {
        case let (a?, b?):
            return (savedAt(contentsKey(setID)) ?? .distantPast) > (savedAt(presentationKey(setID)) ?? .distantPast) ? b : a
        default: return a ?? b
        }
    }

    /// Saves a set's items and songs directly from the database.
    static func saveContents(of setID: UUID) async {
        guard enabled,
              let items: [SetItem] = try? await supabase.from("set_items").select(SetItem.columns)
                .eq("set_id", value: setID).order("position").execute().value else { return }
        let ids = Array(Set(items.compactMap(\.songId))).map(\.uuidString)
        var songs: [Song] = []
        if !ids.isEmpty, let found: [Song] = try? await supabase.from("songs").select(Song.columns).in("id", values: ids).execute().value {
            songs = found
        }
        saveContents(setID, items: items, songs: songs)
    }

    /// Loads a set's presentation from the API (and saves it), or the saved copy when offline.
    static func presentation(for setID: UUID) async throws -> (SetPresentation, offline: Bool) {
        do {
            let fresh = try await StaffListAPI.shared.post("sets/slides", SetIDRequest(set_id: setID), as: SetPresentation.self)
            save(fresh, as: presentationKey(setID))
            let pictures = fresh.slides.compactMap(\.image)
            if enabled, !pictures.isEmpty { Task.detached(priority: .utility) { await cacheMedia(pictures) } }
            return (fresh, false)
        } catch {
            if let saved = load(SetPresentation.self, from: presentationKey(setID)) { return (saved, true) }
            throw error
        }
    }

    /// Saves the upcoming sets (slides, songs and charts) for offline use, quietly in the background.
    static func prefetch(_ sets: [ServiceSet], limit: Int = 30) async {
        guard enabled else { return }
        for set in sets.prefix(limit) {
            await saveContents(of: set.id)
            _ = try? await presentation(for: set.id)
        }
    }

    /// The sets worth keeping: every upcoming one, and the last two weeks' (a set just past is
    /// often still in use, or used again).
    static func worthKeeping(_ sets: [ServiceSet]) -> [ServiceSet] {
        let from = ServiceSet.dayFormatter.string(from: Calendar.current.date(byAdding: .day, value: -14, to: .now) ?? .now)
        return sets.filter { ($0.serviceDate ?? "9999") >= from }
            .sorted { ($0.serviceDate ?? "9999") < ($1.serviceDate ?? "9999") }
    }

    /// Saves the whole Song Library, so it's there offline even if the Songs tab wasn't opened.
    static func saveLibrary(team: UUID) async {
        guard enabled else { return }
        if let songs: [Song] = try? await supabase.from("songs").select(Song.columns)
            .eq("church_id", value: team).order("title").limit(5000).execute().value {
            save(songs, as: songsKey(team))
        }
    }

    /// Everything offline mode keeps: the library and the upcoming sets.
    static func saveAll(team: UUID) async {
        guard enabled else { return }
        await saveLibrary(team: team)
        // The Sets list itself, as the Sets tab shows it, so it opens offline.
        if let all: [ServiceSet] = try? await supabase.from("sets").select(ServiceSet.columns)
            .eq("church_id", value: team).order("service_date", ascending: false).limit(200).execute().value {
            save(all, as: setsKey(team))
        }
        let from = ServiceSet.dayFormatter.string(from: Calendar.current.date(byAdding: .day, value: -14, to: .now) ?? .now)
        if let sets: [ServiceSet] = try? await supabase.from("sets").select(ServiceSet.columns)
            .eq("church_id", value: team).gte("service_date", value: from)
            .order("service_date").limit(30).execute().value {
            await prefetch(sets)
        }
    }

    // MARK: - Keeping copies current as things change

    /// A set's items changed (added, removed, moved, edited) or it was opened: save it again.
    static func refreshSet(_ setID: UUID) async {
        guard enabled else { return }
        await saveContents(of: setID)
        _ = try? await presentation(for: setID)
    }

    /// A song was imported or saved: update it in the saved library and in every saved set that has it.
    static func songSaved(_ song: Song, team: UUID?) async {
        guard enabled else { return }
        if let team {
            var songs = load([Song].self, from: songsKey(team)) ?? []
            if let i = songs.firstIndex(where: { $0.id == song.id }) { songs[i] = song } else { songs.append(song) }
            songs.sort { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending }
            save(songs, as: songsKey(team))
        }
        for setID in savedSetIDs() {
            if let c = savedContents(setID), c.items.contains(where: { $0.songId == song.id }) {
                await refreshSet(setID)
            }
        }
    }

    private static func savedSetIDs() -> [UUID] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        var ids = Set<UUID>()
        for n in names where n.hasSuffix(".json") {
            for prefix in ["present-", "setitems-"] where n.hasPrefix(prefix) {
                if let id = UUID(uuidString: String(n.dropFirst(prefix.count).dropLast(".json".count))) { ids.insert(id) }
            }
        }
        return Array(ids)
    }

    // MARK: - Pictures in sets
    // Only the pictures and PDF slides used in sets are saved — not the whole Media library.

    private static var mediaFolder: URL {
        let url = folder.appendingPathComponent("Media", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    private static func mediaFile(_ url: String) -> URL {
        let hash = SHA256.hash(data: Data(url.utf8)).map { String(format: "%02x", $0) }.joined()
        return mediaFolder.appendingPathComponent(hash)
    }

    /// Downloads the pictures that aren't saved yet.
    static func cacheMedia(_ urls: [String]) async {
        guard enabled else { return }
        for u in Set(urls) {
            let file = mediaFile(u)
            if FileManager.default.fileExists(atPath: file.path) { continue }
            guard let remote = URL(string: u), let (data, resp) = try? await URLSession.shared.data(from: remote),
                  (resp as? HTTPURLResponse)?.statusCode == 200, UIImage(data: data) != nil else { continue }
            try? data.write(to: file, options: .atomic)
        }
    }

    /// The saved copy of a picture if there is one, otherwise it's loaded from the internet.
    static func image(_ url: String) async -> UIImage? {
        let file = mediaFile(url)
        if let data = try? Data(contentsOf: file), let img = UIImage(data: data) { return img }
        guard let remote = URL(string: url), let (data, _) = try? await URLSession.shared.data(from: remote) else { return nil }
        return UIImage(data: data)
    }
}
