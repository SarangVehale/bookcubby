import React from 'react';
import { RiComputerLine, RiDatabase2Line, RiGoogleLine, RiServerLine } from 'react-icons/ri';

import { useTranslation } from '@/hooks/useTranslation';
import { getAppDisplayName } from '@/utils/forkBuild';
import { BoxedList, NavigationRow } from '../primitives';

export type SyncChoice = 'gdrive' | 'devices' | 'webdav' | 's3';

interface SyncSetupProps {
  /** Only when this build has its own Google sign-in. */
  googleAvailable: boolean;
  onChoose: (choice: SyncChoice) => void;
}

/** The one place to start syncing: where should the library live? */
const SyncSetup: React.FC<SyncSetupProps> = ({ googleAvailable, onChoose }) => {
  const _ = useTranslation();
  return (
    <div className='space-y-3 px-4'>
      <BoxedList>
        {googleAvailable && (
          <NavigationRow
            icon={RiGoogleLine}
            title={_('Google Drive')}
            status={_('Sign in with Google. Books are kept in your own Drive.')}
            onClick={() => onChoose('gdrive')}
          />
        )}
        <NavigationRow
          icon={RiComputerLine}
          title={_('Your own devices')}
          status={_('One device is the server and the others join it.')}
          onClick={() => onChoose('devices')}
        />
        <NavigationRow
          icon={RiServerLine}
          title={_('Your own server')}
          status={_('Any WebDAV server')}
          onClick={() => onChoose('webdav')}
        />
        <NavigationRow
          icon={RiDatabase2Line}
          title={_('S3 Storage')}
          status={_('Any S3-compatible storage')}
          onClick={() => onChoose('s3')}
        />
      </BoxedList>
      <p className='text-base-content/65 ps-4 text-[0.85em] leading-relaxed'>
        {_(
          '{{app}} runs no servers. Your books and reading progress go only to the place you choose.',
          { app: getAppDisplayName() },
        )}
      </p>
    </div>
  );
};

export default SyncSetup;
