'use client';
import { useEffect, useState } from 'react';
import Home from '@/components/home';
import Icon from '@/components/icons';
import Login from '@/components/login';
import { supabase } from '@/lib/supabase';

export default function Page() {
  const [userId, setUserId] = useState<string | null>(); // undefined = not known yet, null = signed out

  const [created, setCreated] = useState(false); // just signed up: say so once

  // Fires once with the stored session, then on every sign-in and sign-out.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user.id ?? null);
      if (!session) setCreated(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (userId === undefined) return null; // no flash of the sign-in form for signed-in users
  // Keyed by user: nothing from one account (documents, chat) survives into another.
  if (!userId) return <Login onCreated={() => setCreated(true)} />;
  return (
    <>
      <Home key={userId} userId={userId} />
      {created && (
        <p role="status" className="fixed bottom-24 right-6 z-10 flex items-center gap-3 rounded-lg border bg-white p-4 shadow-lg">
          <Icon name="check" className="size-5 text-action" />
          Your account has been created. You&apos;re signed in.
          <button type="button" aria-label="Dismiss" onClick={() => setCreated(false)}>
            <Icon name="close" className="size-4" />
          </button>
        </p>
      )}
    </>
  );
}
