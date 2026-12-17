// Type-checked by the iOS SDK on macOS. Keep in sync with swift-api-contracts.json.
import StoreKit

func checkStoreKitSignatures(_ id: String) async {
    _ = await Transaction.latest(for: id)
    _ = try? await Product.products(for: [id])
}
