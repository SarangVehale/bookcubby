import { useEffect } from 'react';
import { getCurrent } from '@tauri-apps/plugin-deep-link';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { isTauriAppPlatform } from '@/services/environment';
import { eventDispatcher } from '@/utils/event';
import { markLaunchUrl } from '@/utils/deeplinkConsume';
import { isMainAppWindow } from '@/utils/window';
import { parsePairingLink } from '@/services/sync/host/pairingCode';
import { setPendingPairing } from '@/services/sync/host/pendingPairing';

let coldStartConsumed = false;

/** The launch-link marker is stored, and the link holds a password: store a digest instead. */
const fingerprint = (text: string) => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
};

/**
 * A `readest://pair?code=…` link (the QR code on a serving device) opens Sync
 * Setup with the code filled in. It never connects by itself: the user reads
 * the screen and taps Join.
 */
export function useOpenPairLink() {
  const { appService } = useEnv();
  const { setRequestedPanel, setRequestedSubPage, setSettingsDialogOpen } = useSettingsStore();

  useEffect(() => {
    if (!isTauriAppPlatform() || !appService) return;

    const handle = (url: string, coldStart = false) => {
      const code = parsePairingLink(url);
      if (!code) return;
      // The launch URL is read again on every start of the hook (see useOpenShareLink).
      const fresh = markLaunchUrl('launchPairLinkUrls', fingerprint(url));
      if (coldStart && !fresh) return;
      setPendingPairing(code);
      setRequestedPanel('Integrations');
      setRequestedSubPage('devices');
      setSettingsDialogOpen(true);
    };

    if (!coldStartConsumed && isMainAppWindow()) {
      coldStartConsumed = true;
      getCurrent()
        .then((urls) => urls?.forEach((u) => handle(u, true)))
        .catch(() => {
          // Plugin not available on this platform: the live channel still works.
        });
    }

    const onIncoming = (event: CustomEvent) => {
      const { urls } = event.detail as { urls: string[] };
      urls.forEach((u) => handle(u));
    };
    eventDispatcher.on('app-incoming-url', onIncoming);
    return () => {
      eventDispatcher.off('app-incoming-url', onIncoming);
    };
  }, [appService, setRequestedPanel, setRequestedSubPage, setSettingsDialogOpen]);
}
