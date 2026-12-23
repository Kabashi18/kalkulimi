import { supabase, toAppError } from '../lib/supabaseClient';

const rpc = async (name, args, fallback) => {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw toAppError(error, fallback);
  return data;
};

export const planningApi = {
  budgets: (month) => rpc('budget_status', { p_month: month }, 'Dështoi ngarkimi i buxheteve.'),
  recurring: () => rpc('list_recurring', {}, 'Dështoi ngarkimi i planeve.'),
  trash: () => rpc('list_trash', { p_limit: 200 }, 'Dështoi ngarkimi i koshit.'),
  history: ({ query, from, to, actor, entity, action, before }) =>
    rpc('search_history', { p_query: query || null, p_from: from || null, p_to: to || null, p_actor: actor || null, p_entity: entity || null, p_action: action || null, p_before: before || null, p_limit: 30 }, 'Dështoi ngarkimi i historikut.')
};
