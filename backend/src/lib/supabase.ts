import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';

let _serverClient: SupabaseClient<any> | null = null;
let _serverKey: string | null = null;

export function getSupabaseServer(): SupabaseClient<any> {
  const url = env.supabaseUrl;
  const serviceRoleKey = env.supabaseServiceRoleKey;
  if (!url || !serviceRoleKey) {
    throw new Error('Missing Supabase server configuration (VITE_SUPABASE_URL / SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY).');
  }
  if (_serverClient && _serverKey === serviceRoleKey) {
    return _serverClient;
  }
  _serverClient = createClient<any>(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  _serverKey = serviceRoleKey;
  return _serverClient;
}
