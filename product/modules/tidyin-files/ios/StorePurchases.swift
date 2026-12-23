import Foundation
import StoreKit

@MainActor
final class StorePurchases {
    private let productID = "local.tidyin.app.removeads"
    private let paidKey = "tidyin.verifiedRemoveAds"
    private(set) var paid = false
    private(set) var price = ""
    private var product: Product?
    private var updates: Task<Void, Never>?
    var onChange: (() -> Void)?
    var onRevoked: (() -> Void)?

    func start() async {
        paid = UserDefaults.standard.bool(forKey: paidKey)
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                guard let self else { return }
                await self.handle(result)
            }
        }
        await refreshEntitlements(authoritative: false)
    }

    private func setPaid(_ value: Bool) {
        paid = value
        UserDefaults.standard.set(value, forKey: paidKey)
        onChange?()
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
            if !paid { onRevoked?() }
        case .unverified(let transaction, let error):
            if transaction.productID == productID { tidyinDiagnostic("purchase", "verify", error) }
        }
    }
    func loadProduct() async {
        do {
            product = try await Product.products(for: [productID]).first
            price = product?.displayPrice ?? ""
            onChange?()
        } catch { tidyinDiagnostic("purchase", "loadProduct", error) }
    }
    func purchase() async -> String {
        if paid { return "owned" }
        if product == nil { await loadProduct() }
        guard let product else { return tidyinGaveUp("unavailable") }
        do {
            let purchase = try await product.purchase()
            switch purchase {
            case .success(let result):
                guard case .verified(let transaction) = result else { return tidyinGaveUp("unverified") }
                guard transaction.productID == productID, transaction.revocationDate == nil else { return tidyinGaveUp("unverified") }
                setPaid(true)
                await transaction.finish()
                return "owned"
            case .pending: return "pending"
            case .userCancelled: return "cancelled"
            @unknown default: return "unavailable"
            }
        } catch { tidyinDiagnostic("purchase", "buy", error); return "unavailable" }
    }
    func restore() async -> String {
        do {
            try await AppStore.sync()
            await refreshEntitlements(authoritative: true)
            return paid ? "owned" : "none"
        } catch { tidyinDiagnostic("purchase", "restore", error); return "unavailable" }
    }
}
