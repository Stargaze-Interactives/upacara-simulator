// Konfigurasi dari variabel lingkungan Vite (lihat .env.example). Kunci "anon" memang publik; keamanan dijaga RLS.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || '';
export const USERNAME_RE = /^[A-Za-z0-9_ ]{3,20}$/;
export const HEARTBEAT_MS = 15000;
