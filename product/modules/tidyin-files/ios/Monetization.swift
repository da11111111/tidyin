import Foundation
@preconcurrency import GoogleMobileAds
import UserMessagingPlatform
import StoreKit
import UIKit

@MainActor
final class Monetization: NSObject, FullScreenContentDelegate {
    static let shared = Monetization()
    private let productID = "local.tidyin.app.removeads"
    private let paidKey = "tidyin.verifiedRemoveAds"
    private let datesKey = "tidyin.adImpressions"
    private let responseKey = "tidyin.lastAdResponse"
    private let sampleApp = "ca-app-pub-3940256099942544~1458002511"
    private let sampleUnit = "ca-app-pub-3940256099942544/4411468910"
    private var paid = false
    private var ready = false
    private var started = false
    private var sdkStarted = false
    private var sdkStarting = false
    private var loading = false
    private var price = ""
    private var product: Product?
    private var ad: InterstitialAd?
    private var presenting: InterstitialAd?
    private var presentation: CheckedContinuation<String, Never>?
    private var updates: Task<Void, Never>?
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
    private var privacyRequired: Bool {
        unit != nil && ConsentInformation.shared.privacyOptionsRequirementStatus == .required
    }
    func state() -> [String: Any] {
        ["ready": ready, "paid": paid, "price": price, "privacyRequired": privacyRequired,
         "adsConfigured": unit != nil, "canReport": UserDefaults.standard.string(forKey: responseKey) != nil]
    }
    private func setPaid(_ value: Bool) {
        paid = value
        UserDefaults.standard.set(value, forKey: paidKey)
        if value { ad = nil }
        onChange?()
    }
    func start(host: UIViewController?) async -> [String: Any] {
        if started { return state() }
        started = true
        paid = UserDefaults.standard.bool(forKey: paidKey)
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                guard let self else { return }
                await self.handle(result)
            }
        }
        await refreshEntitlements(authoritative: false)
        ready = true
        onChange?()
        Task { [weak self] in await self?.loadProduct() }
        if unit != nil && !paid && AppSecurity.shared.canPresentContent {
            await prepareAds(host: host)
        }
        return state()
    }
    private func refreshEntitlements(authoritative: Bool) async {
        var found = false
        var unverified = false
        for await result in Transaction.currentEntitlements {
            switch result {
            case .verified(let transaction):
                if transaction.productID == productID && transaction.revocationDate == nil { found = true }
            case .unverified(let transaction, _):
                if transaction.productID == productID { unverified = true }
            }
        }
        if found { setPaid(true); return }
        if let latest = await Transaction.latest(for: productID), case .verified(let transaction) = latest,
           transaction.revocationDate != nil { setPaid(false); return }
        // Preserve a previously verified purchase while offline or verification is unavailable.
        if authoritative && !unverified { setPaid(false) }
    }
    private func handle(_ result: VerificationResult<Transaction>) async {
        switch result {
        case .verified(let transaction):
            guard transaction.productID == productID else { return }
            setPaid(transaction.revocationDate == nil)
            await transaction.finish()
            if !paid && unit != nil { await prepareAds(host: nil) }
        case .unverified(let transaction, let error):
            if transaction.productID == productID { tidyinDiagnostic("purchase", "verify", error) }
        }
    }
    private func loadProduct() async {
        do {
            product = try await Product.products(for: [productID]).first
            price = product?.displayPrice ?? ""
            onChange?()
        } catch { tidyinDiagnostic("purchase", "loadProduct", error) }
    }
    func purchase() async -> String {
        if paid { return "owned" }
        if product == nil { await loadProduct() }
        guard let product else { return "unavailable" }
        do {
            let purchase = try await product.purchase()
            switch purchase {
            case .success(let result):
                guard case .verified(let transaction) = result else { return "unverified" }
                guard transaction.productID == productID, transaction.revocationDate == nil else { return "unverified" }
                setPaid(true)
                await transaction.finish()
                return "owned"
            case .pending: return "pending"
            case .userCancelled: return "cancelled"
            @unknown default: return "unavailable"
            }
        } catch { tidyinDiagnostic("purchase", "buy", error); return "unavailable" }
    }
    func restore(host: UIViewController?) async -> String {
        do {
            try await AppStore.sync()
            await refreshEntitlements(authoritative: true)
            if !paid && unit != nil { await prepareAds(host: host) }
            return paid ? "owned" : "none"
        } catch { tidyinDiagnostic("purchase", "restore", error); return "unavailable" }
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
        guard ConsentInformation.shared.canRequestAds, !paid else { return }
        if !sdkStarted {
            guard !sdkStarting else { return }
            sdkStarting = true
            defer { sdkStarting = false }
            MobileAds.shared.disableSDKCrashReporting()
            MobileAds.shared.requestConfiguration.publisherPrivacyPersonalizationState = .disabled
            MobileAds.shared.requestConfiguration.setPublisherFirstPartyIDEnabled(false)
            MobileAds.shared.requestConfiguration.coarseLocationCollectionEnabled = false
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
        (UserDefaults.standard.stringArray(forKey: datesKey) ?? []).contains(day())
    }
    func present(host: UIViewController?) async -> String {
        guard ready, !paid, unit != nil, !shownToday(), presenting == nil,
              AppSecurity.shared.canPresentContent, UIApplication.shared.applicationState == .active,
              let host, host.presentedViewController == nil else { return "skipped" }
        guard let ad else {
            Task {
                if sdkStarted { await preload() }
                else { await prepareAds(host: nil) }
            }
            return "skipped"
        }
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
        var dates = UserDefaults.standard.stringArray(forKey: datesKey) ?? []
        dates.append(day())
        UserDefaults.standard.set(Array(dates.suffix(400)), forKey: datesKey)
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
        guard privacyRequired, let host, host.presentedViewController == nil, AppSecurity.shared.canPresentContent else { return false }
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
              let host, host.presentedViewController == nil, AppSecurity.shared.canPresentContent else { return false }
        let sheet = UIActivityViewController(activityItems: ["\(heading)\n\(reason)\n\(response)"], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = host.view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.midY, width: 1, height: 1)
        host.present(sheet, animated: true)
        return true
    }
}
