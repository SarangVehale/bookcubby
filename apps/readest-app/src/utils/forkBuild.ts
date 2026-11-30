/**
 * Build-time switches for this fork. Bracket access on purpose: it is what the
 * Next.js build inlines here (dot access also trips TS4111).
 */

/** Not a Readest-operated build: no Readest Cloud account, no upstream telemetry. */
export const isStandaloneBuild = () => !!process.env['NEXT_PUBLIC_STANDALONE'];

/** Store build without All Files Access: books come in through the system file picker. */
export const isScopedStorageBuild = () => !!process.env['NEXT_PUBLIC_SCOPED_STORAGE'];

/** Store listing name. The personal build keeps upstream's. */
export const getAppDisplayName = () => process.env['NEXT_PUBLIC_APP_NAME'] || 'Readest';

/** Where this build's source is published (AGPL). Empty until it is published. */
export const getForkSourceUrl = () => process.env['NEXT_PUBLIC_SOURCE_URL'] || '';

/** Put this build's name into translated UI text that says "Readest". */
export const applyAppName = (text: string) => {
  const name = getAppDisplayName();
  return name === 'Readest' ? text : text.replace(/Readest/g, () => name);
};
