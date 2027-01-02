import Foundation
import SwiftUI
import Observation
import Supabase
import AuthenticationServices
import CryptoKit
import UIKit

/// Who is signed in and which team they're looking at. Shared with every screen through the
/// SwiftUI environment.
@MainActor
@Observable
final class SessionStore {
    enum Phase { case loading, signedOut, signedIn }

    private(set) var phase: Phase = .loading
    private(set) var user: User?
    private(set) var teams: [Team] = []
    var currentTeamID: UUID? {
        didSet { UserDefaults.standard.set(currentTeamID?.uuidString, forKey: "stafflist.team") }
    }
    var errorMessage: String?

    var currentTeam: Team? {
        teams.first { $0.id == currentTeamID } ?? teams.first { $0.canEdit } ?? teams.first
    }

    /// The team a set belongs to (it may not be the current team when it's a set I serve on).
    func team(for set: ServiceSet) -> Team? {
        teams.first { $0.id == set.churchId } ?? currentTeam
    }

    // MARK: Team colors (src/lib/teamColors.js): chosen per person, shown on the Sets page.

    static let teamColors = ["#22d3ee", "#a78bfa", "#fbbf24", "#f472b6", "#4ade80", "#fb923c", "#60a5fa", "#f87171"]

    /// My color for each team: my own pick, else teal for teams I lead, else the next color in line.
    var teamColorHex: [UUID: String] {
        var out: [UUID: String] = [:]
        var k = 0
        for t in teams {
            if let c = t.color, !c.isEmpty { out[t.id] = c }
            else if t.canEdit { out[t.id] = Self.teamColors[0] }
            else { out[t.id] = Self.teamColors[1 + k % (Self.teamColors.count - 1)]; k += 1 }
        }
        return out
    }

    func teamColor(_ id: UUID?) -> Color {
        Color(hex: id.flatMap { teamColorHex[$0] } ?? Self.teamColors[0]) ?? .cyan
    }

    func setTeamColor(_ id: UUID, _ hex: String) async {
        if let i = teams.firstIndex(where: { $0.id == id }) { teams[i].color = hex }
        var params: JSONObject = [:]
        params["p_church"] = .string(id.uuidString.lowercased())
        params["p_color"] = .string(hex)
        if (try? await supabase.rpc("set_my_team_color", params: params).execute()) == nil { await loadTeams() }
    }

    private var currentNonce: String?

    init() {
        if let saved = UserDefaults.standard.string(forKey: "stafflist.team") {
            currentTeamID = UUID(uuidString: saved)
        }
    }

    /// Follows Supabase's sign-in state for the life of the app.
    func observeAuth() async {
        for await (event, session) in supabase.auth.authStateChanges {
            switch event {
            case .initialSession, .signedIn, .tokenRefreshed, .userUpdated:
                if var session {
                    // The stored session comes through as it was saved, even when it has expired:
                    // refresh it. Offline, keep the saved user so offline copies still open.
                    if event == .initialSession, session.isExpired, let fresh = try? await supabase.auth.session {
                        session = fresh
                    }
                    let isNew = user?.id != session.user.id
                    user = session.user
                    phase = .signedIn
                    if isNew { await loadTeams(); await noteSeen(); await PushCenter.shared.save() }
                } else {
                    signedOutState()
                }
            case .signedOut:
                signedOutState()
            default:
                break
            }
        }
    }

    /// Tells the ops console which app and version this account uses (platform, version, OS only).
    func noteSeen() async {
        #if targetEnvironment(macCatalyst)
        let platform = "mac"
        #else
        let platform = UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone"
        #endif
        let info = Bundle.main.infoDictionary
        let version = "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
        let os = ProcessInfo.processInfo.operatingSystemVersionString
        var params: JSONObject = [:]
        params["p_platform"] = .string(platform)
        params["p_version"] = .string(version)
        params["p_os"] = .string(os)
        _ = try? await supabase.rpc("note_seen", params: params).execute()
    }

    private func signedOutState() {
        user = nil
        teams = []
        phase = .signedOut
    }

    func loadTeams() async {
        do {
            _ = try? await supabase.rpc("join_my_teams").execute()
            teams = try await supabase.rpc("my_churches").execute().value
            cacheTeams()
            await loadTeamSettings()
        } catch {
            // No internet: use the saved list, so the saved sets and songs still open.
            if let saved = savedTeams(), !saved.isEmpty {
                teams = saved
            } else if let id = currentTeamID {
                // Nothing saved yet: at least the last team used, so its offline copies show.
                teams = [Team(id: id, name: "My Team", plan: "pro", role: nil, color: nil, editor: false, workspaces: nil)]
            } else {
                errorMessage = "Couldn't load your teams. \(error.localizedDescription)"
            }
        }
    }

    // MARK: Worship Leader notes (team setting, in churches.details like the web)

    /// Teams whose admins turned on "Only leaders see Worship Leader notes".
    private(set) var leaderNotesHidden: Set<UUID> = Set((UserDefaults.standard.stringArray(forKey: "stafflist.leaderNotesHidden") ?? []).compactMap(UUID.init))

    private struct TeamDetailsRow: Decodable { let id: UUID; let details: JSONObject? }

    func loadTeamSettings() async {
        guard !teams.isEmpty,
              let rows: [TeamDetailsRow] = try? await supabase.from("churches").select("id, details")
                .in("id", values: teams.map { $0.id.uuidString }).execute().value else { return }
        leaderNotesHidden = Set(rows.filter { $0.details?["hide_leader_notes"]?.boolValue == true }.map(\.id))
        UserDefaults.standard.set(leaderNotesHidden.map(\.uuidString), forKey: "stafflist.leaderNotesHidden")
    }

    /// Song notes and a set's Worship Leader Note items: shown to everyone unless the team hides
    /// them from all but its admins and leaders.
    func leaderNotesVisible(for set: ServiceSet?) -> Bool {
        guard let team = set.flatMap({ team(for: $0) }) ?? currentTeam, leaderNotesHidden.contains(team.id) else { return true }
        return team.role == "admin" || team.canEdit
    }

    func setLeaderNotesHidden(_ on: Bool, team: UUID) async throws {
        let rows: [TeamDetailsRow] = try await supabase.from("churches").select("id, details").eq("id", value: team).execute().value
        var details = rows.first?.details ?? [:]
        details["hide_leader_notes"] = .bool(on)
        try await supabase.from("churches").update(["details": AnyJSON.object(details)]).eq("id", value: team).execute()
        if on { leaderNotesHidden.insert(team) } else { leaderNotesHidden.remove(team) }
        UserDefaults.standard.set(leaderNotesHidden.map(\.uuidString), forKey: "stafflist.leaderNotesHidden")
    }

    /// The team list, kept in the app's settings (not the Offline folder, so clearing or
    /// re-saving offline copies never loses it).
    private var teamsDefaultsKey: String? { user.map { "stafflist.teams.\($0.id.uuidString)" } }

    func cacheTeams() {
        guard let key = teamsDefaultsKey, !teams.isEmpty, let data = try? JSONEncoder().encode(teams) else { return }
        UserDefaults.standard.set(data, forKey: key)
    }

    private func savedTeams() -> [Team]? {
        if let key = teamsDefaultsKey, let data = UserDefaults.standard.data(forKey: key),
           let list = try? JSONDecoder().decode([Team].self, from: data) { return list }
        if let id = user?.id { return OfflineStore.load([Team].self, from: OfflineStore.teamsKey(id)) }
        return nil
    }

    // MARK: - Email and password

    func signIn(email: String, password: String) async {
        errorMessage = nil
        do {
            try await supabase.auth.signIn(email: email.trimmingCharacters(in: .whitespaces), password: password)
        } catch {
            errorMessage = "That email and password didn't match. Try again or reset your password on stafflist.app."
        }
    }

    /// Create Account, like the web: returns true when Supabase sent a confirmation email
    /// (the person is signed in once they click it); false if it failed or signed in right away.
    func signUp(email: String, password: String) async -> Bool {
        errorMessage = nil
        do {
            // The Terms version they agreed to goes with the account (Terms.swift saves it once signed in).
            let r = try await supabase.auth.signUp(email: email.trimmingCharacters(in: .whitespaces), password: password,
                                                   data: ["terms_version": .string(Terms.version)],
                                                   redirectTo: URL(string: "https://stafflist.app"))
            return r.session == nil
        } catch {
            errorMessage = error.localizedDescription
            return false
        }
    }

    func signOut() async {
        try? await supabase.auth.signOut()
    }

    // MARK: - Google

    /// Signs in with Google in Apple's secure sign-in sheet (ASWebAuthenticationSession).
    /// Google returns to https://stafflist.app (the web app's own, always-allowed address); the
    /// small page we start from (public/app-signin.html) marks the tab as the app's, so the website
    /// hands the sign-in code back to the app (stafflist://login-callback) instead of signing itself
    /// in. That works the same on iPhone, iPad and the Mac (where the sign-in may open in the Mac's
    /// default browser).
    func signInWithGoogle() async {
        errorMessage = nil
        do {
            let authorize = try supabase.auth.getOAuthSignInURL(
                provider: .google,
                redirectTo: URL(string: "https://stafflist.app")!,
                queryParams: [(name: "prompt", value: "select_account")]
            )
            var start = URLComponents(string: "https://stafflist.app/app-signin.html")!
            start.queryItems = [URLQueryItem(name: "to", value: authorize.absoluteString)]
            let callback = try await WebSignIn.run(start.url!, scheme: "stafflist")
            if let q = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems,
               let message = q.first(where: { $0.name == "error_description" })?.value ?? q.first(where: { $0.name == "error" })?.value {
                errorMessage = "Google sign-in didn't finish. \(message)"
                return
            }
            try await supabase.auth.session(from: callback)
        } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
            return
        } catch {
            errorMessage = "Google sign-in didn't finish. \(error.localizedDescription)"
        }
    }

    // MARK: - Sign in with Apple

    /// Call from SignInWithAppleButton's onRequest.
    func prepareAppleRequest(_ request: ASAuthorizationAppleIDRequest) {
        let nonce = Self.randomNonce()
        currentNonce = nonce
        request.requestedScopes = [.fullName, .email]
        request.nonce = Self.sha256(nonce)
    }

    /// Call from SignInWithAppleButton's onCompletion.
    func completeApple(_ result: Result<ASAuthorization, Error>) async {
        errorMessage = nil
        switch result {
        case .failure(let error):
            if (error as? ASAuthorizationError)?.code == .canceled { return }
            errorMessage = error.localizedDescription
        case .success(let auth):
            guard
                let credential = auth.credential as? ASAuthorizationAppleIDCredential,
                let tokenData = credential.identityToken,
                let idToken = String(data: tokenData, encoding: .utf8),
                let nonce = currentNonce
            else {
                errorMessage = "Sign in with Apple didn't return a token. Try again."
                return
            }
            do {
                try await supabase.auth.signInWithIdToken(
                    credentials: .init(provider: .apple, idToken: idToken, nonce: nonce)
                )
            } catch {
                errorMessage = "Sign in with Apple failed. \(error.localizedDescription)"
            }
        }
    }

    private static func randomNonce(length: Int = 32) -> String {
        let charset = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVXYZabcdefghijklmnopqrstuvwxyz-._")
        var generator = SystemRandomNumberGenerator()
        return String((0..<length).map { _ in charset.randomElement(using: &generator)! })
    }

    private static func sha256(_ input: String) -> String {
        SHA256.hash(data: Data(input.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

/// Runs one web sign-in in Apple's sign-in sheet and returns the stafflist:// address it ends on.
@MainActor
final class WebSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private static var current: WebSignIn?
    private var session: ASWebAuthenticationSession?

    static func run(_ url: URL, scheme: String) async throws -> URL {
        let box = WebSignIn()
        current = box
        defer { current = nil }
        return try await withCheckedThrowingContinuation { (cont: CheckedContinuation<URL, Error>) in
            let s = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { callback, error in
                if let callback { cont.resume(returning: callback) } else { cont.resume(throwing: error ?? URLError(.cancelled)) }
            }
            s.presentationContextProvider = box
            s.prefersEphemeralWebBrowserSession = false
            box.session = s
            if !s.start() { cont.resume(throwing: URLError(.unsupportedURL)) }
        }
    }

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
            return windows.first(where: \.isKeyWindow) ?? windows.first ?? ASPresentationAnchor()
        }
    }
}
