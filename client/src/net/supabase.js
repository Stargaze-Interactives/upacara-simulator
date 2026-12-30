import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

export const configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
export const supabase = configured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

/** Login anonim (tanpa akun/password). Sesi disimpan browser sehingga bisa masuk kembali setelah refresh. */
export async function ensureUser() {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user) return session.user;
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  return data.user;
}

async function rpc(fn, args = {}) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data;
}
export const createSession = (name) => rpc('create_session', { p_name: name });
export const joinSession = (code, name) => rpc('join_session', { p_code: code, p_name: name });
export { rpc };
