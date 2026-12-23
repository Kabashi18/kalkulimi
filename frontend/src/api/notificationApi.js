import { supabase, toAppError } from '../lib/supabaseClient';

const rpc = async (name, args, fallback) => {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw toAppError(error, fallback);
  return data;
};

export const notificationApi = {
  list: (before = null) => rpc('list_notifications', { p_before: before, p_limit: 30 }, 'Dështoi ngarkimi i njoftimeve.'),
  unreadCount: async () => (await rpc('list_notifications', { p_before: null, p_limit: 1 }, 'Dështoi ngarkimi i njoftimeve.')).unread,
  markRead: (ids = null) => rpc('mark_notifications_read', { p_ids: ids }, 'Dështoi shënimi i njoftimeve.'),
  getPreferences: () => rpc('get_notification_preferences', {}, 'Dështoi ngarkimi i preferencave.'),
  savePreferences: (p) => rpc('save_notification_preferences', { p }, 'Dështoi ruajtja e preferencave.')
};
