import '@/i18n/i18n';
import { applyAppName } from '@/utils/forkBuild';
import { useCallback } from 'react';
import { useTranslation as _useTranslation } from 'react-i18next';

export type TranslationFunc = (key: string, options?: Record<string, number | string>) => string;

export const useTranslation = (namespace: string = 'translation') => {
  const { t } = _useTranslation(namespace);

  return useCallback(
    (key: string, options = {}) => applyAppName(t(key, { defaultValue: key, ...options })),
    [t],
  );
};
