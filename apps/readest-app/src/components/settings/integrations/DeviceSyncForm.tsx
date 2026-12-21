import clsx from 'clsx';
import { invoke, type PermissionState } from '@tauri-apps/api/core';
import React, { useEffect, useRef, useState } from 'react';

import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { countServerOnlyBooks } from '@/services/sync/webdavSwitch';
import { runFileLibrarySyncPass } from '@/services/sync/file/runLibrarySync';
import { useHostSelfSync } from '@/hooks/useHostSelfSync';
import { eventDispatcher } from '@/utils/event';
import { getAppDisplayName } from '@/utils/forkBuild';
import { isTauriAppPlatform } from '@/services/environment';
import { decodePairingCode, pairingLinkFromCode } from '@/services/sync/host/pairingCode';
import { onPendingPairing, takePendingPairing } from '@/services/sync/host/pendingPairing';
import {
  getHostStatus,
  hostPairingCode,
  approvePeer,
  sharedLanPrefixes,
  setPeerLanTrust,
  forgetPeer,
  isOwnServer,
  isPeerUrl,
  joinDevice,
  keepServing,
  peerPairing,
  reachableUrls,
  startHosting,
  stopHosting,
  type HostStatus,
} from '@/services/sync/host/libraryHost';
import { takeShareRequest } from '@/services/sync/host/shareRequest';
import { saveSysSettings } from '@/helpers/settings';
import { BoxedList, SettingsSwitchRow } from '../primitives';
import type { LibraryPeer } from '@/types/settings';
import { diagnoseSync, HEALTH_CHECKLIST, type HealthLevel } from '@/services/sync/host/health';
import { formatBytes } from '@/utils/book';
import QRCode from './QRCode';

const DOT: Record<HealthLevel, string> = {
  ok: 'bg-success',
  info: 'bg-info',
  warning: 'bg-warning',
  problem: 'bg-error',
};

const buttonClass = clsx(
  'btn btn-sm eink-bordered h-10 min-h-10 rounded-lg px-4 text-sm font-medium normal-case',
);

/** Sync with no server but the reader's own devices. */
const DeviceSyncForm: React.FC = () => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const settings = useSettingsStore((s) => s.settings);
  const app = getAppDisplayName();

  const canHost = isTauriAppPlatform() && !appService?.isIOSApp;
  const host = settings.libraryHost;
  const [status, setStatus] = useState<HostStatus | null>(null);
  const [allowLan, setAllowLan] = useState(!!host?.allowLan);
  const [code, setCode] = useState(() => takePendingPairing() ?? '');
  const [busy, setBusy] = useState(false);
  const [noNotice, setNoNotice] = useState(false);

  // A link that arrives while this screen is already open.
  useEffect(
    () =>
      onPendingPairing(() => {
        const waiting = takePendingPairing();
        if (waiting) setCode(waiting);
      }),
    [],
  );

  useEffect(() => {
    if (!canHost) return;
    getHostStatus()
      .then(setStatus)
      .catch((error) => console.warn('library host: status failed', error));
  }, [canHost]);

  useHostSelfSync(!!status?.running, () => runFileLibrarySyncPass(envConfig, _));

  const toast = (type: 'info' | 'error', message: string) =>
    eventDispatcher.dispatch('toast', { type, message });

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      console.warn('device sync failed', error);
      toast('error', error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const confirmed = async (message: string) => !!(await appService?.ask(message));

  /** Switching servers replaces the connection, so say what that means first. */
  // `target` is the address inside a setup code, which nobody can read by eye.
  const mayReplaceServer = async (target?: string) => {
    const webdav = settings.webdav;
    const destination = target
      ? _('Connect to {{server}}? Your library, notes and reading places will be copied there.', {
          server: target,
        })
      : '';
    if (!webdav?.enabled || !webdav.serverUrl) return !target || confirmed(destination);
    const question = isOwnServer(webdav.serverUrl)
      ? _(
          'This device will join the other device’s library and keep serving. Devices that joined this one before may need to join again.',
        )
      : _('This device now syncs with {{server}}. Replace that connection?', {
          server: webdav.serverUrl,
        });
    const left = countServerOnlyBooks(useLibraryStore.getState().library);
    const warning =
      left > 0
        ? `\n\n${_(
            'Books with no copy on this device will not move: {{count}}. To keep them, cancel and download them first.',
            { count: left },
          )}`
        : '';
    return confirmed((destination ? `${destination}\n\n` : '') + question + warning);
  };

  // The library's own sync waits for the library to change, or for sync to be
  // switched on. Moving between servers with it already on is neither.
  const syncNow = () => {
    void import('@/services/sync/host/mesh').then((m) => m.resetMeshBackoff());
    void runFileLibrarySyncPass(envConfig, _);
  };

  const start = (options: { allowLan: boolean; newPassword?: boolean }) =>
    run(async () => {
      setStatus(await startHosting(envConfig, options));
      syncNow();
    });

  // Android shows the sharing notice only when notifications are allowed, and
  // nothing else asks before sharing starts. Sharing works either way.
  const askForNotice = async () => {
    if (!appService?.isAndroidApp) return;
    type Permissions = { postNotification: PermissionState };
    try {
      let permission = await invoke<Permissions>('plugin:native-tts|checkPermissions');
      if (permission.postNotification.startsWith('prompt')) {
        permission = await invoke<Permissions>('plugin:native-tts|requestPermissions', {
          permissions: ['postNotification'],
        });
      }
      setNoNotice(permission.postNotification !== 'granted');
    } catch (error) {
      console.warn('notification permission request failed', error);
    }
  };

  /** One press: over Tailscale straight away, over plain Wi-Fi after asking once. */
  const handleStart = async () => {
    // Restarting this device's own server replaces nothing.
    const own = isOwnServer(settings.webdav?.serverUrl);
    if (!own && !(await mayReplaceServer())) return;
    const addresses = (await getHostStatus().catch(() => null))?.addresses ?? [];
    let lan = allowLan;
    if (!lan && !addresses.some((a) => a.kind === 'vpn') && addresses.length > 0) {
      lan = await confirmed(
        _(
          'Share over this Wi-Fi? The connection is not encrypted: someone watching the network could read the password and your books. Say yes only on a network you trust, such as your home.',
        ),
      );
      if (!lan) return;
      setAllowLan(true);
    }
    await askForNotice();
    await start({ allowLan: lan });
  };

  // The library's Share button lands here and should need no second press.
  const shareRequested = useRef(false);
  useEffect(() => {
    shareRequested.current ||= takeShareRequest();
    if (!shareRequested.current || !canHost || !status || !settings.version) return;
    shareRequested.current = false;
    if (!status.running) void handleStart();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const toggleKeepSharing = async () => {
    await saveSysSettings(envConfig, 'keepSharing', !settings.keepSharing);
    await keepServing(!!status?.running);
  };

  const [fromStore, setFromStore] = useState(false);
  useEffect(() => {
    if (!canHost || appService?.isMobileApp) return;
    invoke<{ fromStore: boolean }>('launch_info')
      .then((info) => setFromStore(!!info?.fromStore))
      .catch(() => {});
  }, [canHost, appService?.isMobileApp]);

  const handleStop = async () => {
    const message = _(
      'Stop hosting? Devices that joined this one cannot sync until you start again.',
    );
    if (!(await confirmed(message))) return;
    await run(async () => {
      setStatus(await stopHosting(envConfig));
    });
  };

  const handleLanToggle = () => {
    const next = !allowLan;
    setAllowLan(next);
    if (status?.running) void start({ allowLan: next });
  };

  const handleNewCode = async () => {
    const message = _(
      'Make a new code? Devices connected with the old one stop syncing until you enter the new code on them.',
    );
    if (await confirmed(message)) await start({ allowLan, newPassword: true });
  };

  const handlePasteAndConnect = async () => {
    let pasted = '';
    try {
      const { readText } = await import('@tauri-apps/plugin-clipboard-manager');
      pasted = (await readText()) ?? '';
    } catch (error) {
      console.warn('could not read the clipboard', error);
    }
    setCode(pasted.trim());
    await handleJoin(pasted.trim());
  };

  const handleJoin = async (text: string = code) => {
    const pairing = decodePairingCode(text);
    if (!pairing) {
      toast('error', _('That is not a complete setup code. Copy all of it and try again.'));
      return;
    }
    if (!(await mayReplaceServer(pairing.urls.join(', ')))) return;
    await run(async () => {
      // A device that is serving keeps serving: it syncs with the other one on the side.
      const result = await joinDevice(envConfig, pairing, {
        keepHosting: !!host?.enabled,
      });
      if (result.success) {
        setCode('');
        toast('info', _('Connected. Syncing now.'));
        syncNow();
      } else if (result.reason === 'password') {
        toast('error', _('That code no longer works. Get the current one from the other device.'));
      } else {
        toast(
          'error',
          _(
            'Could not reach the other device. Check that it is awake with {{app}} open, and that Tailscale is on for both devices or both use the same Wi-Fi.',
            { app },
          ),
        );
      }
    });
  };

  /** Look again now: refresh whether this device is sharing, and run a sync pass. */
  const checkNow = () =>
    run(async () => {
      if (canHost) setStatus(await getHostStatus().catch(() => null));
      syncNow();
    });

  const rules = settings.storageRules ?? { enabled: false, keepRecent: 10 };
  const saveRules = async (next: { enabled: boolean; keepRecent: number }) => {
    const { settings: current, setSettings: set, saveSettings: save } = useSettingsStore.getState();
    const merged = { ...current, storageRules: next };
    set(merged);
    await save(envConfig, merged);
  };

  const peers = (settings.libraryPeers ?? []).filter(
    (p) => p.id !== host?.deviceId && !(settings.libraryForgotten ?? []).includes(p.id),
  );

  const waiting = (peer: LibraryPeer) => peer.source === 'gossip' && peer.approved !== true;

  const peerStatus = (peer: LibraryPeer, current: boolean): string => {
    if (waiting(peer)) {
      const base = _(
        'Found through another device. Allow it only if it is yours: it will receive this library and this device’s password.',
      );
      return sharedLanPrefixes(peer.lanUrls, status?.addresses ?? []).length > 0
        ? `${base} ${_('“Also on Wi-Fi” sends that password over this network without encryption, and to anyone who uses the same addresses on another network (a café or hotel). Use it only at home.')}`
        : base;
    }
    if (current) return _('Syncing with this one');
    if (peer.lastError === 'password')
      return _('Its password changed. Enter its new code under Join another device.');
    if (peer.lastError === 'other-library') return _('Belongs to a different library');
    if (peer.lastError === 'unreachable') return _('Not reachable right now');
    if (peer.lastError) return _('The last sync had problems');
    if (peer.lastSyncedAt)
      return _('Synced {{time}}', { time: new Date(peer.lastSyncedAt).toLocaleString() });
    return peer.source === 'gossip' ? _('Found through another device') : _('Paired');
  };

  /** What a device says it holds, when it has said. */
  const peerHolds = (peer: LibraryPeer): string | null => {
    if (peer.held === undefined) return null;
    return _('{{count}} books on it, {{size}}', {
      count: peer.held,
      size: formatBytes(peer.bytes ?? 0),
    });
  };

  /** Use one of the paired devices now; the library is the same on all of them. */
  const handleUsePeer = async (id: string) => {
    const peer = peers.find((p) => p.id === id);
    if (!peer) return;
    if (!(await mayReplaceServer())) return;
    await run(async () => {
      const result = await joinDevice(envConfig, peerPairing(peer), { existing: true });
      if (!result.success) {
        toast(
          'error',
          _(
            'Could not reach {{name}}. Check that it is awake with {{app}} open and connected to the same network or Tailscale.',
            { name: peer.name, app },
          ),
        );
        return;
      }
      toast('info', _('Now syncing with {{name}}.', { name: peer.name }));
      syncNow();
    });
  };

  const handleForgetPeer = async (id: string, name: string) => {
    if (
      await confirmed(
        _(
          'Forget {{name}} on this device? It can still sync with any device that knows its password. To lock it out, make a new code on the devices that host.',
          { name },
        ),
      )
    ) {
      await run(() => forgetPeer(envConfig, id));
    }
  };

  const pairingCode =
    status && host?.enabled ? hostPairingCode(status, { ...host, allowLan }) : null;

  const copyCode = async () => {
    if (!pairingCode) return;
    try {
      // Android can be told this is a secret; elsewhere it is an ordinary copy.
      await invoke('plugin:native-bridge|copy_secret', { payload: { text: pairingCode } }).catch(
        () => navigator.clipboard.writeText(pairingCode),
      );
      toast('info', _('Code copied. Treat it like a password.'));
    } catch {
      toast('error', _('Could not copy. Select the code and copy it yourself.'));
    }
  };

  return (
    <div className='space-y-6 px-4'>
      {canHost && (
        <section className='space-y-3'>
          <h3 className='font-semibold'>{_('Let other devices sync with this one')}</h3>
          <p className='text-base-content/70 leading-relaxed'>
            {appService?.isMobileApp
              ? _(
                  'Other devices can sync while {{app}} is running. Your phone may pause it in the background, so a computer that stays on works better.',
                  { app },
                )
              : _('Other devices can sync while {{app}} is open here and this computer is awake.', {
                  app,
                })}
          </p>
          <p className='text-base-content/70 leading-relaxed'>
            {_(
              'Before you start, turn on Tailscale on both devices, or connect both to the same Wi-Fi and allow it below. The server keeps its own copy of each book, so this device needs room for two.',
            )}
          </p>
          <BoxedList innerClassName='pe-4'>
            <SettingsSwitchRow
              label={_('Also allow this Wi-Fi network')}
              checked={allowLan}
              disabled={busy}
              onChange={handleLanToggle}
            />
          </BoxedList>
          <p className='text-base-content/70 text-[0.85em] leading-relaxed'>
            {_(
              'Not needed with Tailscale. On Wi-Fi alone the connection is not encrypted: someone watching the network could read the password and your books. Use only on a network you trust.',
            )}
          </p>
          {!appService?.isMobileApp && (
            <BoxedList innerClassName='pe-4'>
              <SettingsSwitchRow
                label={_('Keep sharing after I close the window and restart')}
                description={
                  fromStore
                    ? _(
                        'To start it with Windows, also turn {{app}} on under Settings, Apps, Startup.',
                        {
                          app,
                        },
                      )
                    : ''
                }
                checked={!!settings.keepSharing}
                disabled={busy}
                onChange={() => void toggleKeepSharing()}
              />
            </BoxedList>
          )}
          {status?.running ? (
            <div className='space-y-3'>
              {noNotice && (
                <p role='status' className='text-warning leading-relaxed'>
                  {_(
                    'Notifications are off, so no notice shows while this device is sharing. It keeps sharing until you stop it here.',
                  )}
                </p>
              )}
              {pairingCode ? (
                <>
                  <p className='leading-relaxed'>
                    {_(
                      'Tap Copy code and send it to your other device, for example in a note or message to yourself. There, open the library menu, then Sync Setup, then Your own devices, and paste it under Join another device. Or point the other device’s camera at the picture below: it opens the app with the code filled in.',
                    )}
                  </p>
                  <QRCode value={pairingLinkFromCode(pairingCode)} />
                  <code className='bg-base-200 block select-all break-all rounded-lg p-3 text-xs'>
                    {pairingCode}
                  </code>
                  <p className='text-base-content/70 text-[0.85em] leading-relaxed'>
                    {_(
                      'Anyone with this code can read, change and delete the shared library. Treat it like a password.',
                    )}
                  </p>
                  <p className='text-base-content/70 text-[0.85em]'>
                    {reachableUrls(status, allowLan).join('  ·  ')}
                  </p>
                </>
              ) : (
                <p role='status' className='text-warning leading-relaxed'>
                  {_(
                    'No other device can reach this one yet. Turn on Tailscale on both devices, or allow this Wi-Fi network.',
                  )}
                </p>
              )}
              <div className='flex flex-wrap gap-2'>
                {pairingCode && (
                  <button type='button' className={buttonClass} onClick={copyCode}>
                    {_('Copy code')}
                  </button>
                )}
                <button
                  type='button'
                  className={buttonClass}
                  disabled={busy}
                  onClick={handleNewCode}
                >
                  {_('New code')}
                </button>
                <button type='button' className={buttonClass} disabled={busy} onClick={handleStop}>
                  {_('Stop hosting')}
                </button>
              </div>
            </div>
          ) : (
            <button
              type='button'
              className={clsx(buttonClass, 'btn-primary')}
              disabled={busy}
              onClick={handleStart}
            >
              {_('Start hosting')}
            </button>
          )}
        </section>
      )}

      {peers.length > 0 && (
        <section className='space-y-3'>
          <h3 className='font-semibold'>{_('Free space on this device')}</h3>
          <p className='text-base-content/70 leading-relaxed'>
            {_(
              'Keep only the books you read most recently on this device. The others stay in your library and download again from another of your devices when you open them. A file is only removed when another device has been checked just now to hold the same file.',
            )}
          </p>
          <BoxedList innerClassName='pe-4'>
            <SettingsSwitchRow
              label={_('Free space automatically')}
              checked={rules.enabled}
              onChange={() => void saveRules({ ...rules, enabled: !rules.enabled })}
            />
            {rules.enabled && (
              <div className='flex items-center justify-between gap-2 py-3'>
                <span>{_('Books to keep')}</span>
                <select
                  className='select select-bordered select-sm eink-bordered'
                  aria-label={_('Books to keep')}
                  value={rules.keepRecent}
                  onChange={(e) => void saveRules({ ...rules, keepRecent: Number(e.target.value) })}
                >
                  {[5, 10, 20, 50, 100].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </BoxedList>
        </section>
      )}

      <section className='space-y-3'>
        <h3 className='font-semibold'>{_('Sync health')}</h3>
        <ul className='space-y-2'>
          {diagnoseSync({ settings, hostStatus: status, canHost }).map((item) => (
            <li key={item.id} className='flex items-start gap-2 leading-relaxed'>
              <span
                aria-hidden
                className={clsx('mt-[0.45em] h-2 w-2 shrink-0 rounded-full', DOT[item.level])}
              />
              <span>{_(item.text, item.params)}</span>
            </li>
          ))}
        </ul>
        <details className='text-base-content/80 text-[0.9em]'>
          <summary className='cursor-pointer'>{_('A device does not show up?')}</summary>
          <ul className='ms-4 mt-2 list-disc space-y-1 leading-relaxed'>
            {HEALTH_CHECKLIST.map((line) => (
              <li key={line}>{_(line)}</li>
            ))}
          </ul>
        </details>
        <button type='button' className={buttonClass} disabled={busy} onClick={checkNow}>
          {_('Check now')}
        </button>
      </section>

      {peers.length > 0 && (
        <section className='space-y-3'>
          <h3 className='font-semibold'>{_('Your devices')}</h3>
          <p className='text-base-content/70 leading-relaxed'>
            {_(
              'Each of these keeps its own copy of your library. {{app}} syncs with every one it can reach, directly, so a change made on one gets to the rest even when some are switched off. Devices you pair learn about each other through the ones they connect to.',
              { app },
            )}
          </p>
          <BoxedList innerClassName='pe-4'>
            {peers.map((peer) => {
              const current =
                !!settings.webdav?.enabled && isPeerUrl(peer, settings.webdav.serverUrl);
              return (
                <div key={peer.id} className='flex items-center justify-between gap-2 py-3'>
                  <div className='min-w-0'>
                    <div className='truncate font-medium'>{peer.name}</div>
                    <div className='text-base-content/65 text-[0.85em]'>
                      {peerStatus(peer, current)}
                    </div>
                    {peerHolds(peer) && (
                      <div className='text-base-content/65 text-[0.85em]'>{peerHolds(peer)}</div>
                    )}
                  </div>
                  <div className='flex shrink-0 gap-2'>
                    {waiting(peer) && (
                      <button
                        type='button'
                        className={clsx(buttonClass, 'btn-primary')}
                        disabled={busy}
                        onClick={() => run(() => approvePeer(envConfig, peer.id)).then(syncNow)}
                      >
                        {_('Allow')}
                      </button>
                    )}
                    {waiting(peer) &&
                      sharedLanPrefixes(peer.lanUrls, status?.addresses ?? []).length > 0 && (
                        <button
                          type='button'
                          className={buttonClass}
                          disabled={busy}
                          title={_(
                            'Also use this device’s Wi-Fi addresses. Only on a network you trust: the connection is not encrypted.',
                          )}
                          onClick={() =>
                            run(() =>
                              approvePeer(envConfig, peer.id, {
                                trustLan: true,
                                lanPrefixes: sharedLanPrefixes(
                                  peer.lanUrls,
                                  status?.addresses ?? [],
                                ),
                              }),
                            ).then(syncNow)
                          }
                        >
                          {_('Allow, also on Wi-Fi')}
                        </button>
                      )}
                    {!waiting(peer) && peer.source === 'gossip' && peer.trustLan && (
                      <button
                        type='button'
                        className={buttonClass}
                        disabled={busy}
                        onClick={() => run(() => setPeerLanTrust(envConfig, peer.id, false))}
                      >
                        {_('Stop using Wi-Fi')}
                      </button>
                    )}
                    {!waiting(peer) &&
                      peer.source === 'gossip' &&
                      !peer.trustLan &&
                      sharedLanPrefixes(peer.lanUrls, status?.addresses ?? []).length > 0 && (
                        <button
                          type='button'
                          className={buttonClass}
                          disabled={busy}
                          onClick={() =>
                            run(() =>
                              setPeerLanTrust(
                                envConfig,
                                peer.id,
                                true,
                                sharedLanPrefixes(peer.lanUrls, status?.addresses ?? []),
                              ),
                            ).then(syncNow)
                          }
                        >
                          {_('Also use Wi-Fi')}
                        </button>
                      )}
                    {!current && !host?.enabled && !waiting(peer) && (
                      <button
                        type='button'
                        className={buttonClass}
                        disabled={busy}
                        onClick={() => handleUsePeer(peer.id)}
                      >
                        {_('Use')}
                      </button>
                    )}
                    <button
                      type='button'
                      className={buttonClass}
                      disabled={busy}
                      onClick={() => handleForgetPeer(peer.id, peer.name)}
                    >
                      {_('Forget')}
                    </button>
                  </div>
                </div>
              );
            })}
          </BoxedList>
        </section>
      )}

      <section className='space-y-3'>
        <h3 className='font-semibold'>{_('Join another device')}</h3>
        <p className='text-base-content/70 leading-relaxed'>
          {_(
            'Paste the setup code shown on one of your devices that is hosting. You only need one: the rest of your devices are found through it. Books you deleted before connecting are not removed from the other side.',
          )}
        </p>
        <textarea
          className='textarea textarea-bordered eink-bordered w-full font-mono text-xs'
          rows={3}
          value={code}
          aria-label={_('Setup code')}
          placeholder='BCPAIR1.…'
          autoCapitalize='off'
          autoCorrect='off'
          spellCheck={false}
          onChange={(e) => setCode(e.target.value)}
        />
        <button
          type='button'
          className={clsx(buttonClass, 'btn-primary')}
          disabled={busy || !code.trim()}
          onClick={() => handleJoin()}
        >
          {_('Connect')}
        </button>
        {isTauriAppPlatform() && !code.trim() && (
          <button
            type='button'
            className={buttonClass}
            disabled={busy}
            onClick={handlePasteAndConnect}
          >
            {_('Paste and connect')}
          </button>
        )}
        {settings.webdav?.enabled && !isOwnServer(settings.webdav.serverUrl) && (
          <p role='status' className='text-base-content/70 text-[0.85em]'>
            {_('Connected to {{server}}', { server: settings.webdav.serverUrl })}
          </p>
        )}
      </section>
    </div>
  );
};

export default DeviceSyncForm;
