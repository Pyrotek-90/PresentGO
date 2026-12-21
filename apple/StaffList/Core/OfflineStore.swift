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
    static func prefetch(_ sets: [ServiceSet], limit: Int = 12) async {
        guard enabled else { return }
        for set in sets.prefix(limit) {
            _ = try? await presentation(for: set.id)
        }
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
        let today = ServiceSet.dayFormatter.string(from: .now)
        if let sets: [ServiceSet] = try? await supabase.from("sets").select(ServiceSet.columns)
            .eq("church_id", value: team).gte("service_date", value: today)
            .order("service_date").limit(12).execute().value {
            await prefetch(sets)
        }
    }

    // MARK: - Keeping copies current as things change

    /// A set's items changed (added, removed, moved, edited) or it was opened: save it again.
    static func refreshSet(_ setID: UUID) async {
        guard enabled else { return }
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
            if let p = load(SetPresentation.self, from: presentationKey(setID)), p.songs.contains(where: { $0.id == song.id }) {
                _ = try? await presentation(for: setID)
            }
        }
    }

    private static func savedSetIDs() -> [UUID] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        return names.compactMap { n in
            guard n.hasPrefix("present-"), n.hasSuffix(".json") else { return nil }
            return UUID(uuidString: String(n.dropFirst("present-".count).dropLast(".json".count)))
        }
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
