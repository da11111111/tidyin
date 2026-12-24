import Foundation
@preconcurrency import GoogleMobileAds
import UserMessagingPlatform
import UIKit

@MainActor
final class Monetization: NSObject, FullScreenContentDelegate {
    static let shared = Monetization()
    private let purchases = StorePurchases()
    private var paid: Bool { purchases.paid }
    private var price: String { purchases.price }
    private var impressionDay: AdImpressionDay?
    private let responseKey = "tidyin.lastAdResponse"
    private let sampleApp = "ca-app-pub-3940256099942544~1458002511"
    private let sampleUnit = "ca-app-pub-3940256099942544/4411468910"
    private var ready = false
    private var started = false
    private var sdkStarted = false
    private var sdkStarting = false
    private var loading = false
    private var ad: InterstitialAd?
    private var presenting: InterstitialAd?
    private var presentation: CheckedContinuation<String, Never>?
    var onChange: (() -> Void)?

    private var unit: String? {
        let info = Bundle.main.infoDictionary ?? [:]
        #if DEBUG || targetEnvironment(simulator)
        if info["TidyinAdsTest"] as? Bool == true { return sampleUnit }
        #endif
        guard info["TidyinAdsApproved"] as? Bool == true,
              let app = info["GADApplicationIdentifier"] as? String, app != sampleApp,
              let unit = info["TidyinAdUnitID"] as? String, !unit.isEmpty, unit != sampleUnit else { return nil }
        return unit
    }
    /// True only in a development build showing Google's sample ads.
    private var testing: Bool { unit == sampleUnit }
    func resetAdDay() -> Bool {
        guard testing else { return false }
        impressionDay?.reset()
        return true
    }
    private var privacyRequired: Bool {
        unit != nil && ConsentInformation.shared.privacyOptionsRequirementStatus == .required
    }
    func state() -> [String: Any] {
        ["ready": ready, "paid": paid, "price": price, "privacyRequired": privacyRequired,
         "adsConfigured": unit != nil, "adsTest": testing, "canReport": UserDefaults.standard.string(forKey: responseKey) != nil]
    }
    func start(host: UIViewController?) async -> [String: Any] {
        if started { return state() }
        started = true
        impressionDay = AdImpressionDay(today: day())
        purchases.onChange = { [weak self] in
            guard let self else { return }
            if self.purchases.paid { self.ad = nil }
            self.onChange?()
        }
        purchases.onRevoked = { [weak self] in
            Task { @MainActor in
                guard let self, self.unit != nil else { return }
                await self.prepareAds(host: nil)
            }
        }
        await purchases.start()
        ready = true
        note("start", unit == nil ? "noUnit" : paid ? "paid" : testing ? "test" : "live")
        onChange?()
        Task { [weak self] in await self?.purchases.loadProduct() }
        if unit != nil && !paid && AppSecurity.shared.canPresentContent {
            await prepareAds(host: host)
        }
        return state()
    }
    func purchase() async -> String { await purchases.purchase() }

    func restore(host: UIViewController?) async -> String {
        let result = await purchases.restore()
        if result == "none" && unit != nil { await prepareAds(host: host) }
        return result
    }

    private func prepareAds(host: UIViewController?) async {
        guard ready, !paid, unit != nil else { return }
        do {
            let parameters = RequestParameters()
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                ConsentInformation.shared.requestConsentInfoUpdate(with: parameters) { error in
                    if let error { continuation.resume(throwing: error) } else { continuation.resume() }
                }
            }
            if let host, host.presentedViewController == nil, AppSecurity.shared.canPresentContent {
                try await ConsentForm.loadAndPresentIfRequired(from: host)
            }
        } catch { tidyinDiagnostic("ads", "consent", error) }
        onChange?()
        guard ConsentInformation.shared.canRequestAds, !paid else {
            if !paid { note("prepare", "consentNotAllowed") }
            return
        }
        if !sdkStarted {
            guard !sdkStarting else { return }
            sdkStarting = true
            defer { sdkStarting = false }
            MobileAds.shared.disableSDKCrashReporting()
            MobileAds.shared.requestConfiguration.publisherPrivacyPersonalizationState = .disabled
            MobileAds.shared.requestConfiguration.setPublisherFirstPartyIDEnabled(false)
            MobileAds.shared.requestConfiguration.coarseLocationCollectionEnabled = false
            // AdMediationPrivacy.configure()  // AdMob only: see TidyinFiles.podspec.
            _ = await MobileAds.shared.start()
            sdkStarted = true
        }
        await preload()
    }
    private func preload() async {
        guard ready, sdkStarted, ConsentInformation.shared.canRequestAds, !paid,
              !loading, ad == nil, presenting == nil, let unit else { return }
        loading = true
        defer { loading = false }
        do {
            let loaded = try await InterstitialAd.load(with: unit, request: Request())
            guard !paid, ConsentInformation.shared.canRequestAds else { return }
            loaded.fullScreenContentDelegate = self
            ad = loaded
            note("load", "loaded")
        } catch { tidyinDiagnostic("ads", "load", error) }
    }
    private func day() -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: Date())
    }
    private func shownToday() -> Bool {
        impressionDay?.hasShown(on: day()) ?? false
    }
    /// What the ads did, without any user data, so a missing ad can be explained from the log.
    private func note(_ stage: String, _ result: String) {
        DiagnosticStore.shared.append("ads", stage, result, nil)
    }
    private func skip(_ reason: String) -> String {
        note("present", reason)
        return "skipped"
    }
    func present(host: UIViewController?) async -> String {
        guard ready else { return skip("notReady") }
        guard !paid else { return skip("paid") }
        guard unit != nil else { return skip("noUnit") }
        guard !shownToday() else { return skip("shownToday") }
        guard presenting == nil else { return skip("busy") }
        guard AppSecurity.shared.canPresentContent, UIApplication.shared.applicationState == .active
        else { return skip("inactive") }
        guard let host else { return skip("noHost") }
        guard host.presentedViewController == nil else { return skip("hostBusy") }
        guard let ad else {
            Task {
                if sdkStarted { await preload() }
                else { await prepareAds(host: nil) }
            }
            return skip("notLoaded")
        }
        note("present", "presented")
        self.ad = nil
        presenting = ad
        return await withCheckedContinuation { continuation in
            presentation = continuation
            ad.present(from: host)
        }
    }
    private func finish(_ result: String) {
        guard presenting != nil else { return }
        presenting = nil
        let waiting = presentation
        presentation = nil
        waiting?.resume(returning: result)
        Task { await preload() }
    }
    func stopPresentation() { finish("skipped") }
    func adDidRecordImpression(_ ad: FullScreenPresentingAd) {
        guard let presenting, (ad as AnyObject) === presenting else { return }
        impressionDay?.record(on: day())
        if let response = presenting.responseInfo.responseIdentifier, response.count <= 128,
           response.range(of: #"^[A-Za-z0-9_-]+$"#, options: .regularExpression) != nil {
            UserDefaults.standard.set(response, forKey: responseKey)
        } else { UserDefaults.standard.removeObject(forKey: responseKey) }
        onChange?()
    }
    func adDidDismissFullScreenContent(_ ad: FullScreenPresentingAd) {
        guard let presenting, (ad as AnyObject) === presenting else { return }
        finish("dismissed")
    }
    func ad(_ ad: FullScreenPresentingAd, didFailToPresentFullScreenContentWithError error: Error) {
        guard let presenting, (ad as AnyObject) === presenting else { return }
        tidyinDiagnostic("ads", "present", error)
        finish("failed")
    }
    func privacy(host: UIViewController?) async -> Bool {
        guard privacyRequired, let host, host.presentedViewController == nil, AppSecurity.shared.canPresentContent else { return tidyinGaveUp(false) }
        do {
            try await ConsentForm.presentPrivacyOptionsForm(from: host)
            ad = nil
            if !ConsentInformation.shared.canRequestAds { sdkStarted = false }
            else if !paid { await prepareAds(host: host) }
            onChange?()
            return true
        } catch { tidyinDiagnostic("ads", "privacy", error); return false }
    }
    func report(reason: String, heading: String, host: UIViewController?) -> Bool {
        guard let response = UserDefaults.standard.string(forKey: responseKey),
              let host, host.presentedViewController == nil, AppSecurity.shared.canPresentContent else { return tidyinGaveUp(false) }
        let sheet = UIActivityViewController(activityItems: ["\(heading)\n\(reason)\n\(response)"], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = host.view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 1, height: 1)
        host.present(sheet, animated: true)
        return true
    }
}
