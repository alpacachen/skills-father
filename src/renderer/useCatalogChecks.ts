import { useCallback, useEffect, useRef, useState } from 'react';
import type { BackupStatus, Library, SubscriptionCheck } from '../shared/types';
import { errorMessage } from './notices';
import { pendingSubscriptions } from './sharing.mjs';

export function useCatalogChecks(library: Library | null, status: BackupStatus | null) {
  const [checks, setChecks] = useState<SubscriptionCheck[]>([]);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const serial = useRef(0);
  const key = status?.login && !status.reauthorizationRequired && library?.subscriptions?.length
    ? JSON.stringify([status.login, ...library.subscriptions.map(({ owner, digest }) => [owner, digest])]) : '';

  const refresh = useCallback(async () => {
    const id = ++serial.current;
    setError('');
    if (!key) { setChecks([]); setChecking(false); return; }
    setChecking(true);
    try {
      const rows = await window.skillsFather.checkSubscriptions();
      if (serial.current === id) setChecks(rows);
    } catch (issue) {
      if (serial.current === id) setError(errorMessage(issue));
    } finally { if (serial.current === id) setChecking(false); }
  }, [key]);

  // The existing five-hour private sync also triggers a read-only catalog check.
  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 350);
    return () => { window.clearTimeout(timer); serial.current++; };
  }, [refresh, status?.lastSync]);

  return { checks, checking, error, refresh, pending: pendingSubscriptions(library, checks) };
}
