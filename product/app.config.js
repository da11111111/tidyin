module.exports = ({ config }) => {
  const sampleApp = 'ca-app-pub-3940256099942544~1458002511';
  const appId = process.env.TIDYIN_ADMOB_APP_ID || sampleApp;
  const unitId = process.env.TIDYIN_ADMOB_INTERSTITIAL_ID || '';
  const deviceDevelopment = process.env.TIDYIN_DEVICE_DEV_BUILD === '1';
  const adsApproved = process.env.TIDYIN_ADS_APPROVED === '1';
  const adsTest = process.env.TIDYIN_ADS_TEST === '1';
  if (!/^ca-app-pub-\d{16}~\d{10}$/.test(appId)) throw new Error('Invalid AdMob app ID');
  if (unitId && !/^ca-app-pub-\d{16}\/\d{10}$/.test(unitId)) throw new Error('Invalid AdMob ad unit ID');
  if (adsApproved && (adsTest || appId === sampleApp || !unitId || unitId === 'ca-app-pub-3940256099942544/4411468910')) {
    throw new Error('Approved ads require production AdMob IDs and test mode off');
  }
  return {
    ...config,
    ios: {
      ...config.ios,
      infoPlist: {
        ...config.ios?.infoPlist,
        GADApplicationIdentifier: appId,
        GADDelayAppMeasurementInit: true,
        TidyinAdUnitID: unitId,
        TidyinAdsApproved: adsApproved,
        TidyinAdsTest: adsTest,
        // Read only by simulator code: the browser preview starts with sample files.
        ...(process.env.TIDYIN_PREVIEW_BUILD === '1' ? { TidyinPreviewFixture: true } : {}),
        NSLocalNetworkUsageDescription: 'Connect to shared folders on your network.',
        ...(deviceDevelopment ? {
          ...(/^\d{1,20}$/.test(process.env.GITHUB_RUN_ID ?? '') ? { TidyinBuildID: process.env.GITHUB_RUN_ID } : {}),
          NSLocalNetworkUsageDescription: 'Connect to shared folders and the local development server.',
          NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
        } : {}),
      },
    },
  };
};
