/**
 * Build-time switches for this fork. Bracket access on purpose: it is what the
 * Next.js build inlines here (dot access also trips TS4111).
 */

/** Not a Readest-operated build: no Readest Cloud account, no upstream telemetry. */
export const isStandaloneBuild = () => !!process.env['NEXT_PUBLIC_STANDALONE'];

// A script in a book can reach the app and everything the app can do, so BookCubby
// builds never run one, whatever a stored or synced setting says.
export const allowsBookScripts = (settings?: { allowScript?: boolean }) =>
  !!settings?.allowScript && !isStandaloneBuild();

/** Store build without All Files Access: books come in through the system file picker. */
export const isScopedStorageBuild = () => !!process.env['NEXT_PUBLIC_SCOPED_STORAGE'];

/**
 * Whether a book's download or upload has anywhere to go. Other builds always
 * do (Readest Cloud); a standalone one only with a server switched on.
 */
export const canTransferBooks = (fileBackendCount: number) =>
  !isStandaloneBuild() || fileBackendCount > 0;

/** The name this build shows. */
export const getAppDisplayName = () => process.env['NEXT_PUBLIC_APP_NAME'] || 'BookCubby';

/** Where this build's source is published (AGPL). Empty until it is published. */
export const getForkSourceUrl = () => process.env['NEXT_PUBLIC_SOURCE_URL'] || '';

/** The policy that belongs to this build's own source. Override with its hosted URL. */
export const getPrivacyPolicyUrl = () => {
  const hosted = process.env['NEXT_PUBLIC_PRIVACY_URL'];
  const source = getForkSourceUrl().replace(/\/+$/, '');
  if (hosted || !source) return hosted || '';
  const base = source.includes('/tree/')
    ? source.replace('/tree/', '/blob/')
    : `${source}/blob/HEAD`;
  return `${base}/selfhosted/store/PRIVACY.md`;
};

/** Wording about services that upstream Readest runs. It stays as written. */
const UPSTREAM_PHRASE = /Get Readest|Don't have Readest|Go to Readest|Sign in to Readest/;
const UPSTREAM_SERVICE =
  /Readest(?! (?:Cloud|cloud|Premium|servers|account|Community|address|Voice)\b)/g;

/** Put this build's name into translated UI text that says "Readest". */
export const applyAppName = (text: string) => {
  const name = getAppDisplayName();
  if (name === 'Readest' || UPSTREAM_PHRASE.test(text)) return text;
  return text.replace(UPSTREAM_SERVICE, () => name);
};

/**
 * A title made from a file name, for books that carry none. Rewritten only when
 * the name plainly uses _ or - as its spacing (any underscore, or two or more
 * hyphens) and has letters, so "Moby-Dick" and ISBN file names stay as they are.
 */
export const prettifyFileTitle = (name: string) => {
  const dashedSpacing = name.includes('_') || name.split('-').length > 2;
  if (!isStandaloneBuild() || /\s/.test(name) || !dashedSpacing || !/\p{L}/u.test(name)) {
    return name;
  }
  const words = name.replace(/[-_]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
};

/** Plain http sends the login and the books unencrypted unless a VPN wraps it. */
export const isUnencryptedServerUrl = (url: string) => /^\s*http:\/\//i.test(url);
