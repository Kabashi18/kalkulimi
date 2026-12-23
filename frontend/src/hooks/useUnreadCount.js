import { useState, useEffect, useCallback } from 'react';
import { notificationApi } from '../api/notificationApi';
import { useDataChanged } from '../services/workspace';

export const useUnreadCount = (enabled) => {
  const [count, setCount] = useState(0);
  const load = useCallback(() => {
    if (enabled) notificationApi.unreadCount().then(setCount).catch(() => {});
  }, [enabled]);
  useEffect(load, [load]);
  useDataChanged(load);
  return enabled ? count : 0;
};
