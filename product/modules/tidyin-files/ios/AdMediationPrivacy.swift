import AppLovinSDK
import UnityAds

/// Apply the app's contextual-only policy before Google Mobile Ads starts its adapters.
@MainActor
enum AdMediationPrivacy {
    static func configure() {
        ALPrivacySettings.setHasUserConsent(false)
        ALPrivacySettings.setDoNotSell(true)
        UnityAds.setUserConsent(false)
        UnityAds.setUserOptOut(true)
        UnityAds.setNonBehavioral(true)
    }
}
