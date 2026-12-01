// The app association files, served as JSON from the apex domain.

import { androidPackage, appleAppID } from './config.mjs';

export function appleAppSiteAssociation() {
  return {
    applinks: {
      details: [
        { appIDs: [appleAppID], components: [{ '/': '/l/*', comment: 'List share links' }] },
      ],
    },
  };
}

// Undefined while no fingerprint is configured, so placeholders never go live.
export function assetLinks(fingerprints) {
  if (!fingerprints.length) return undefined;
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: androidPackage, sha256_cert_fingerprints: [...fingerprints] },
    },
  ];
}
