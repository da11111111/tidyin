const { withPodfile } = require('expo/config-plugins');

module.exports = function withArchivePods(config) {
  return withPodfile(config, (config) => {
    const podfile = config.modResults;
    if (podfile.contents.includes("pod 'TidyinUnRAR'")) return config;
    const marker = /^([ \t]*)use_expo_modules![ \t]*$/m;
    if (!marker.test(podfile.contents)) throw new Error('Could not locate the Expo iOS target');
    podfile.contents = podfile.contents.replace(marker, (line, indent) => [
      `${indent}pod 'SMBClient', :podspec => '../modules/tidyin-files/ios/engines/SMBClient.podspec'`,
      `${indent}pod 'TidyinUnRAR', :podspec => '../modules/tidyin-files/ios/engines/TidyinUnRAR.podspec'`,
      `${indent}pod 'TidyinRARBridge', :path => '../modules/tidyin-files/ios/engines', :modular_headers => true`,
      line,
    ].join('\n'));
    return config;
  });
};
