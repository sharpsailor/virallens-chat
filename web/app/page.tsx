'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  async function submit(mode: 'in' | 'up') {
    setError('');
    const { error } =
      mode === 'in'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
    if (error) return setError(error.message);
    router.push('/docs');
  }

  return (
    <main className="mt-24 space-y-3">
      <h1 className="text-2xl font-semibold">Chat with your documents</h1>
      <input className="w-full rounded border p-2" placeholder="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <input className="w-full rounded border p-2" type="password" placeholder="password (8+ chars)" value={password} onChange={(e) => setPassword(e.target.value)} />
      <div className="flex gap-2">
        <button className="rounded bg-slate-900 px-4 py-2 text-white" onClick={() => submit('in')}>Sign in</button>
        <button className="rounded border px-4 py-2" onClick={() => submit('up')}>Sign up</button>
      </div>
      {error && <p className="text-red-600">{error}</p>}
    </main>
  );
}
