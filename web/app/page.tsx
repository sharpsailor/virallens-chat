'use client';
import { useEffect, useState } from 'react';
import Home from '@/components/home';
import Login from '@/components/login';
import { supabase } from '@/lib/supabase';

export default function Page() {
  const [userId, setUserId] = useState<string | null>(); // undefined = not known yet, null = signed out

  // Fires once with the stored session, then on every sign-in and sign-out.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setUserId(session?.user.id ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  if (userId === undefined) return null; // no flash of the sign-in form for signed-in users
  // Keyed by user: nothing from one account (documents, chat) survives into another.
  return userId ? <Home key={userId} userId={userId} /> : <Login />;
}
