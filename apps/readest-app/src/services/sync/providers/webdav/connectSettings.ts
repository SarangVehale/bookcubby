import { WebDAVSettings } from '@/types/settings';

export interface WebDAVConnectFormValues {
  serverUrl: string;
  username: string;
  password: string;
  /** Already passed through `normalizeRootPath` by the caller. */
  rootPath: string;
}

type LibraryIdentity = Partial<Pick<WebDAVSettings, 'serverUrl' | 'rootPath' | 'username'>>;

/** Whether two connections reach the same library. */
export const isSameWebDAVLibrary = (
  a: LibraryIdentity | undefined,
  b: LibraryIdentity | undefined,
): boolean => {
  const url = (value?: string) => (value ?? '').trim().replace(/\/+$/, '');
  return (
    !!url(a?.serverUrl) &&
    url(a?.serverUrl) === url(b?.serverUrl) &&
    (a?.rootPath || '/') === (b?.rootPath || '/') &&
    // Another account may have separate storage.
    (a?.username ?? '') === (b?.username ?? '')
  );
};

/**
 * Build the updated `webdav` block for a successful Connect submit.
 *
 * The form's Connect handler only owns the four credential/path fields the
 * user just typed. Everything else — `deviceId`, `syncBooks`, `strategy`,
 * `syncProgress`, `syncNotes`, `lastSyncedAt` — was earned by prior use
 * and MUST be preserved across a disconnect/reconnect cycle.
 *
 * Spreading `previous` first lets the form fields shadow the captured
 * credentials while every bookkeeping field rides through untouched.
 *
 * Deliberately does NOT touch `enabled`: activation belongs to
 * `withCloudProviderEnabled`, which the connect flow applies on top. If the
 * builder pre-set `enabled`, activation would never see the
 * disabled -> enabled transition and its side effects (the syncBooks
 * auto-flip, the providerSelectedAt stamp) would silently skip the most
 * common path.
 *
 * Pulled out as a pure helper specifically to unit-test the "reconnect
 * preserves prior state" invariant: the inline version in WebDAVForm
 * regressed in PR #4204 by replacing the whole webdav block, which
 * silently rotated the deviceId.
 */
export const buildWebDAVConnectSettings = (
  previous: Partial<WebDAVSettings> | undefined,
  form: WebDAVConnectFormValues,
  now: number = Date.now(),
  /** Whether the server holds the library this device already has, when known. */
  knownSameLibrary?: boolean,
): WebDAVSettings => {
  const serverUrl = form.serverUrl.trim();
  const sameLibrary = knownSameLibrary ?? isSameWebDAVLibrary(previous, { ...form, serverUrl });
  return {
    ...(previous ?? {}),
    serverUrl,
    ...(sameLibrary ? {} : { ignoreDeletionsBefore: now }),
    username: form.username,
    password: form.password,
    rootPath: form.rootPath,
  } as WebDAVSettings;
};

export interface WebDAVTargetSummary {
  /** Scheme, host, port and path of the server, without any login or query. */
  address: string;
  /** The folder on that server, as the sync sees it. */
  folder: string;
  username: string;
}

/**
 * What a connection points at, in a form that two devices can be compared by eye.
 * Anything that is a secret or only a request detail is left out: a login written
 * into the address, a query string, a fragment, the password.
 */
export const summarizeWebDAVTarget = (
  settings: Partial<WebDAVSettings> | undefined,
): WebDAVTargetSummary => {
  const raw = (settings?.serverUrl ?? '').trim();
  let address = raw;
  try {
    const url = new URL(raw);
    address = `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    address = raw.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1').replace(/[?#].*$/, '');
  }
  return {
    address: address.replace(/\/+$/, '') || address,
    folder: settings?.rootPath || '/',
    username: settings?.username ?? '',
  };
};
