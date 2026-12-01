// Fixed values for the share page, and the Worker variables that can replace
// them. See README.md for what the owner must fill in before publishing.

export const siteOrigin = 'https://lodestartabletop.com';
export const appleAppID = '36AATE4VS3.com.smbarne.lodestar';
export const androidPackage = 'com.smbarne.lodestar';
export const appScheme = 'com.smbarne.lodestar';
export const rulesSite = 'https://sc.starcraft-tmg.com/';
export const discordURL = 'https://discord.gg/dgadqJXsA';

export const defaults = Object.freeze({
  supabaseURL: 'https://sncysyzvoxstxffaokcj.supabase.co',
  // Public client identifier for the same project used by the native apps
  // (iOS SupabasePublic.json, Android AccountBackendConfiguration.kt).
  supabasePublishableKey: 'sb_publishable_OnuhCilNzHQuAiO6juOXGQ_W4WIFfwZ',
  // PLACEHOLDER: the numeric Apple ID from App Store Connect (App Information).
  // Until it is set, the page has no Smart App Banner and the App Store button
  // goes to the website's testing section.
  appStoreID: 'REPLACE_WITH_APP_STORE_ID',
  playStoreURL: 'https://play.google.com/store/apps/details?id=com.smbarne.lodestar',
  reportEmail: 'bristly.midair5v@icloud.com',
  // PLACEHOLDERS: SHA-256 certificate fingerprints for assetlinks.json, as
  // AA:BB:… (32 pairs). Play Console ▸ Test and release ▸ App integrity lists
  // the app signing key and the upload key. Entries that aren't fingerprints
  // are left out, and with none left /.well-known/assetlinks.json is a 404.
  androidFingerprints: [
    'REPLACE_WITH_PLAY_APP_SIGNING_KEY_SHA256',
    'REPLACE_WITH_UPLOAD_KEY_SHA256',
  ],
});

const fingerprint = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;

export function isFingerprint(value) {
  return typeof value === 'string' && fingerprint.test(value);
}

function text(value, fallback) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

// The hosted game data pointer in the configured project's public bucket.
export function defaultNamesPointerURL(supabaseURL) {
  return `${supabaseURL}/storage/v1/object/public/game-data/sctmg/latest.json`;
}

// Worker variables (wrangler.jsonc "vars") override the defaults:
// SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, NAMES_POINTER_URL, APP_STORE_ID,
// PLAY_STORE_URL, REPORT_EMAIL, ANDROID_SHA256_FINGERPRINTS (comma-separated).
export function configFrom(env = {}) {
  const fingerprints = typeof env.ANDROID_SHA256_FINGERPRINTS === 'string'
    ? env.ANDROID_SHA256_FINGERPRINTS.split(',').map(value => value.trim()).filter(Boolean)
    : defaults.androidFingerprints;
  const appStoreID = text(env.APP_STORE_ID, defaults.appStoreID);
  const supabaseURL = text(env.SUPABASE_URL, defaults.supabaseURL).replace(/\/+$/, '');
  return {
    supabaseURL,
    supabasePublishableKey: text(env.SUPABASE_PUBLISHABLE_KEY, defaults.supabasePublishableKey),
    namesPointerURL: text(env.NAMES_POINTER_URL, defaultNamesPointerURL(supabaseURL)),
    appStoreID: /^\d{6,12}$/.test(appStoreID) ? appStoreID : undefined,
    playStoreURL: text(env.PLAY_STORE_URL, defaults.playStoreURL),
    reportEmail: text(env.REPORT_EMAIL, defaults.reportEmail),
    androidFingerprints: fingerprints.filter(isFingerprint),
  };
}
