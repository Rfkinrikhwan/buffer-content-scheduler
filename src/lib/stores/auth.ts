import { writable, derived } from 'svelte/store';
import { supabase, isSupabaseConfigured } from '$lib/supabase.client';
import type { User, AuthChangeEvent, Session } from '@supabase/supabase-js';
import { browser } from '$app/environment';

export const user = writable<User | null>(null);
export const authLoading = writable(true);
export const isLoggedIn = derived(user, ($u) => $u !== null);
export const isAdmin = derived(user, ($u) => {
  if (!$u) return false;
  const role = $u.user_metadata?.role || $u.app_metadata?.role;
  return role === 'admin' || role === 'staff';
});

export const userDisplayName = derived(user, ($u) => {
  if (!$u) return 'Admin';
  return (
    $u.user_metadata?.full_name ||
    $u.user_metadata?.name ||
    $u.email?.split('@')[0] ||
    'Admin'
  );
});

export const userEmail = derived(user, ($u) => $u?.email ?? '');

// Initialize
export async function initAuth() {
  const isConfigured = isSupabaseConfigured() && !!supabase;

  if (!isConfigured || !browser) {
    authLoading.set(false);
    return;
  }

  try {
    // Use getUser to force verify the JWT against the server (detecting global logout)
    const { data: { user: serverUser }, error } = await supabase.auth.getUser();
    if (error || !serverUser) {
      user.set(null);
      localStorage.removeItem('cs_admin_user');
    } else {
      user.set(serverUser);
      localStorage.setItem('cs_admin_user', JSON.stringify(serverUser));
    }
  } catch (e) {
    console.warn('initAuth Supabase failed, falling back to local cache:', e);
    if (browser) {
      const localUser = localStorage.getItem('cs_admin_user');
      if (localUser) {
        user.set(JSON.parse(localUser));
      }
    }
  }
  authLoading.set(false);

  if (supabase) {
    supabase.auth.onAuthStateChange((_e: AuthChangeEvent, session: Session | null) => {
      if (session?.user) {
        user.set(session.user);
        localStorage.setItem('cs_admin_user', JSON.stringify(session.user));
      } else {
        user.set(null);
        localStorage.removeItem('cs_admin_user');
      }
    });
  }
}

export async function signIn(email: string, password: string) {
  if (!isSupabaseConfigured()) throw new Error('Supabase belum dikonfigurasi (.env).');

  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;

    const role = data.user?.user_metadata?.role || data.user?.app_metadata?.role;
    if (role !== 'admin' && role !== 'staff') {
      await supabase.auth.signOut();
      throw new Error('Anda tidak memiliki akses admin (Role "admin" atau "staff" tidak ditemukan pada user metadata Anda).');
    }

    if (browser) {
      localStorage.setItem('cs_admin_user', JSON.stringify(data.user));
    }
    return data;
  } catch (err: any) {
    console.warn('Supabase login failed:', err);
    
    // If Supabase did respond (wrong credentials, unverified email, etc.), surface its original error
    throw new Error(err.message || 'Gagal login ke database');
  }
}

export async function signOut(scope: 'global' | 'local' | 'others' = 'local') {
  if (isSupabaseConfigured() && supabase) {
    try {
      await supabase.auth.signOut({ scope });
    } catch (e) {
      console.warn('Supabase signOut error:', e);
    }
  }
  user.set(null);
  if (browser) {
    localStorage.removeItem('cs_admin_user');
  }
}
