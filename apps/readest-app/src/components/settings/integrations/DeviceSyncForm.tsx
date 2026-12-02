import clsx from 'clsx';
import React, { useEffect, useState } from 'react';

import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useLibraryStore } from '@/store/libraryStore';
import { countServerOnlyBooks } from '@/services/sync/webdavSwitch';
import { runFileLibrarySyncPass } from '@/services/sync/file/runLibrarySync';
import { eventDispatcher } from '@/utils/event';
import { getAppDisplayName } from '@/utils/forkBuild';
import { isTauriAppPlatform } from '@/services/environment';
import { decodePairingCode, pairingLinkFromCode } from '@/services/sync/host/pairingCode';
import { takePendingPairing } from '@/services/sync/host/pendingPairing';
import {
  getHostStatus,
  hostPairingCode,
  forgetPeer,
  isOwnServer,
  isPeerUrl,
  joinDevice,
  peerPairing,
  reachableUrls,
  startHosting,
  stopHosting,
  stopServingOnly,
  type HostStatus,
} from '@/services/sync/host/libraryHost';
import { BoxedList, SettingsSwitchRow } from '../primitives';
import QRCode from './QRCode';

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

  useEffect(() => {
    if (!canHost) return;
    getHostStatus()
      .then(setStatus)
      .catch((error) => console.warn('library host: status failed', error));
  }, [canHost]);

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
  const mayReplaceServer = async () => {
    const webdav = settings.webdav;
    if (!webdav?.enabled || !webdav.serverUrl) return true;
    const question = isOwnServer(webdav.serverUrl)
      ? _('This device is serving its own library. Stop serving it and join the other device?')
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
    return confirmed(question + warning);
  };

  // The library's own sync waits for the library to change, or for sync to be
  // switched on. Moving between servers with it already on is neither.
  const syncNow = () => void runFileLibrarySyncPass(envConfig, _);

  const start = (options: { allowLan: boolean; newPassword?: boolean }) =>
    run(async () => {
      setStatus(await startHosting(envConfig, options));
      syncNow();
    });

  const handleStart = async () => {
    // Restarting this device's own server replaces nothing.
    const own = isOwnServer(settings.webdav?.serverUrl);
    if (own || (await mayReplaceServer())) await start({ allowLan });
  };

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

  const handleJoin = async () => {
    const pairing = decodePairingCode(code);
    if (!pairing) {
      toast('error', _('That is not a complete setup code. Copy all of it and try again.'));
      return;
    }
    if (!(await mayReplaceServer())) return;
    await run(async () => {
      const result = await joinDevice(envConfig, pairing);
      if (result.success) {
        // A device cannot serve its own library and follow another at once.
        if (status?.running) setStatus(await stopServingOnly(envConfig));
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

  const peers = settings.libraryPeers ?? [];

  /** Use one of the paired devices now; the library is the same on all of them. */
  const handleUsePeer = async (id: string) => {
    const peer = peers.find((p) => p.id === id);
    if (!peer) return;
    if (!(await mayReplaceServer())) return;
    await run(async () => {
      const result = await joinDevice(envConfig, peerPairing(peer));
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
      if (status?.running) setStatus(await stopServingOnly(envConfig));
      toast('info', _('Now syncing with {{name}}.', { name: peer.name }));
      syncNow();
    });
  };

  const handleForgetPeer = async (id: string, name: string) => {
    if (await confirmed(_('Forget {{name}}? You can pair it again with a new code.', { name }))) {
      await run(() => forgetPeer(envConfig, id));
    }
  };

  const pairingCode =
    status && host?.enabled ? hostPairingCode(status, { ...host, allowLan }) : null;

  const copyCode = async () => {
    if (!pairingCode) return;
    try {
      await navigator.clipboard.writeText(pairingCode);
      toast('info', _('Code copied. Treat it like a password.'));
    } catch {
      toast('error', _('Could not copy. Select the code and copy it yourself.'));
    }
  };

  return (
    <div className='space-y-6 px-4'>
      {canHost && (
        <section className='space-y-3'>
          <h3 className='font-semibold'>{_('Use this device as the server')}</h3>
          <p className='text-base-content/70 leading-relaxed'>
            {appService?.isMobileApp
              ? _(
                  'Other devices can sync only while {{app}} is open on this screen. A computer that stays on works better.',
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
          {status?.running ? (
            <div className='space-y-3'>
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
          <h3 className='font-semibold'>{_('Your devices')}</h3>
          <p className='text-base-content/70 leading-relaxed'>
            {_(
              'Each of these keeps its own copy of your library, and they catch up with each other through the device you sync with. Pick any of them, now or later. If the one you use goes away, {{app}} moves to another of them by itself, but only over Tailscale.',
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
                      {current ? _('Syncing with this one') : _('Paired')}
                    </div>
                  </div>
                  <div className='flex shrink-0 gap-2'>
                    {!current && (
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
            'Paste the setup code shown on the device that is the server. Books you deleted before connecting are not removed from the other side.',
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
          onClick={handleJoin}
        >
          {_('Connect')}
        </button>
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
