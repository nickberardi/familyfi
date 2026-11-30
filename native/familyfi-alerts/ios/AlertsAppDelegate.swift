import ExpoModulesCore
import UIKit

/// Hears the push token Apple gives the app, which reaches only its app delegate.
public class AlertsAppDelegate: ExpoAppDelegateSubscriber {
    @MainActor private static var waiting: [CheckedContinuation<String, Error>] = []
    /// Counts the requests to Apple, so a timeout ends only its own.
    @MainActor private static var round = 0

    /// Asks Apple for this app's push token (the same one again, unless Apple changed it). Gives up
    /// after 20 seconds, as Apple never answers a build without the push entitlement or a device offline.
    @MainActor static func token() async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            waiting.append(continuation)
            guard waiting.count == 1 else { return }
            round += 1
            let asked = round
            UIApplication.shared.registerForRemoteNotifications()
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 20_000_000_000)
                guard round == asked, !waiting.isEmpty else { return }
                finish(.failure(NSError(domain: "FamilyfiAlerts", code: 1, userInfo: [NSLocalizedDescriptionKey: "No push token from Apple."])))
            }
        }
    }

    @MainActor private static func finish(_ result: Result<String, Error>) {
        round += 1
        let pending = waiting
        waiting = []
        for continuation in pending { continuation.resume(with: result) }
    }

    public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in Self.finish(.success(hex)) }
    }

    public func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Task { @MainActor in Self.finish(.failure(error)) }
    }
}
