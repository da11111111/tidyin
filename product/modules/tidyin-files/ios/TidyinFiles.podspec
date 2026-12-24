Pod::Spec.new do |s|
  s.name = 'TidyinFiles'
  s.version = '0.1.0'
  s.summary = 'Local iOS directory access for tidyin'
  s.description = s.summary
  s.homepage = 'https://github.com/da11111111/tidyin'
  s.license = { :type => 'Proprietary' }
  s.author = 'tidyin'
  s.source = { :git => 'https://github.com/da11111111/tidyin.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.0'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ZIPFoundation', '= 0.9.20'
  s.dependency 'SMBClient', '= 0.3.1'
  s.dependency 'Google-Mobile-Ads-SDK', '= 13.13.0'
  s.dependency 'GoogleUserMessagingPlatform', '= 3.1.0'
  # Ads are AdMob only (DEC-2026-12-24-ADMOB-ONLY). To bring these back, restore AdMediationPrivacy with them.
  # s.dependency 'GoogleMobileAdsMediationAppLovin', '= 13.7.0.0'
  # s.dependency 'AppLovinSDK', '= 13.7.0'
  # s.dependency 'GoogleMobileAdsMediationUnity', '= 4.21.0.0'
  # s.dependency 'UnityAds', '= 4.21.0'
  # s.dependency 'UnityCoherenceLib', '= 0.2.0'
  s.dependency 'TidyinRARBridge', '= 0.1.0'
  s.source_files = '**/*.swift'
  s.resource_bundles = { 'TidyinFilesStrings' => ['*.xcstrings', 'Licenses/*.txt'] }
end
