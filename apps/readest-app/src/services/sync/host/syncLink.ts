/**
 * `readest://sync` asks for a sync pass now: the launcher shortcut on Android,
 * and anything else that can open a link (an automation app, a bookmark). It
 * carries nothing, so all another app can do with it is make this one sync with
 * the devices it already syncs with.
 */
export const isSyncLink = (url: string): boolean => /^readest:\/\/sync\/?$/i.test(url.trim());
