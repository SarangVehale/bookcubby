import clsx from 'clsx';
import * as React from 'react';
import { PiX } from 'react-icons/pi';
import { useTranslation } from '@/hooks/useTranslation';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';

interface SendToDeviceAlertProps {
  selectedCount: number;
  safeAreaBottom: number;
  devices: { id: string; name: string }[];
  onCancel: () => void;
  onSend: (deviceId: string) => void;
}

/** Choose which of the person's other devices gets the selected books. */
const SendToDeviceAlert: React.FC<SendToDeviceAlertProps> = ({
  selectedCount,
  safeAreaBottom,
  devices,
  onCancel,
  onSend,
}) => {
  const _ = useTranslation();
  const divRef = useKeyDownActions({ onCancel });

  return (
    <div
      ref={divRef}
      className={clsx('fixed bottom-0 left-0 right-0 z-50 flex justify-center')}
      style={{ paddingBottom: `${safeAreaBottom + 16}px` }}
    >
      <div
        className={clsx(
          'flex w-auto min-w-[16rem] max-w-[90vw] flex-col gap-3',
          'border-base-content/10 bg-base-200/95 rounded-2xl border p-4',
          'shadow-lg backdrop-blur-xs',
        )}
      >
        <div className='relative flex items-center justify-center'>
          <div className='text-center text-sm font-medium'>
            {_('Send {{count}} book(s) to', { count: selectedCount })}
          </div>
          <button
            className='text-base-content/70 hover:text-base-content absolute right-0 rounded-full p-1.5 transition-colors'
            onClick={onCancel}
            aria-label={_('Cancel')}
          >
            <PiX className='size-5' />
          </button>
        </div>
        <div className='flex flex-col gap-2'>
          {devices.map((device) => (
            <button
              key={device.id}
              className={clsx(
                'btn btn-sm h-10 min-h-10 rounded-lg text-sm normal-case',
                'not-eink:bg-base-300 eink-bordered',
              )}
              onClick={() => onSend(device.id)}
            >
              {device.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export default SendToDeviceAlert;
