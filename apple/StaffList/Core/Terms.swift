import Foundation
import Supabase

/// The Terms of Use agreement (src/lib/terms.js): everyone agrees to the current version once —
/// the checkbox at Create Account, or a one-time prompt (Google / Apple accounts made from Sign In,
/// older accounts, and after the Terms change). Recorded in terms_acceptances.
enum Terms {
    /// Keep in step with TERMS_VERSION in src/lib/terms.js.
    static let version = "2026-12-27"

    private static let pendingKey = "stafflist.termsAgreed"
    private static func doneKey(_ uid: UUID) -> String { "stafflist.terms.\(uid.uuidString.lowercased())" }

    /// Ticked on Create Account: saved once they're signed in.
    static func markPending() { UserDefaults.standard.set(version, forKey: pendingKey) }

    private struct Row: Codable { let user_id: UUID; let version: String; var platform: String? = nil }

    /// Has this person agreed to the current Terms? Saves an agreement made at Create Account.
    /// Offline, or before the database update, it lets them in rather than locking them out.
    static func agreed(user: User) async -> Bool {
        if UserDefaults.standard.string(forKey: doneKey(user.id)) == version { return true }
        do {
            let rows: [Row] = try await supabase.from("terms_acceptances").select("user_id,version")
                .eq("user_id", value: user.id).eq("version", value: version).execute().value
            if !rows.isEmpty { remember(user.id); return true }
        } catch {
            return true
        }
        let metaVersion: String? = {
            if case .string(let v)? = user.userMetadata["terms_version"] { return v }
            return nil
        }()
        if UserDefaults.standard.string(forKey: pendingKey) == version || metaVersion == version {
            try? await record(user: user)
            return true
        }
        return false
    }

    static func record(user: User) async throws {
        try await supabase.from("terms_acceptances")
            .upsert(Row(user_id: user.id, version: version, platform: platform), onConflict: "user_id,version", ignoreDuplicates: true)
            .execute()
        remember(user.id)
        UserDefaults.standard.removeObject(forKey: pendingKey)
    }

    private static func remember(_ uid: UUID) { UserDefaults.standard.set(version, forKey: doneKey(uid)) }

    private static var platform: String {
        #if targetEnvironment(macCatalyst)
        return "mac"
        #else
        return "ios"
        #endif
    }
}
