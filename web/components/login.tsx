'use client';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Logo } from './icons';

export default function Login({ onCreated }: { onCreated: () => void }) {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(undefined);
    setBusy(true);
    const { data, error } =
      mode === 'in'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
    setBusy(false);
    if (error) return setMessage({ text: error.message, error: true });
    if (mode === 'in') return;
    if (data.session) return onCreated(); // already signed in with the new details
    setMode('in');
    setMessage({ text: 'Your account has been created. Sign in to continue.', error: false });
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-6xl items-center gap-12 px-6 py-10 lg:grid-cols-[1.2fr_1fr]">
      <section>
        <div className="mb-6">
          <Logo />
        </div>
        <h1 className="max-w-xl text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
          Ask your documents. Check every answer.
        </h1>
        <p className="mt-4 max-w-lg text-lg text-muted">
          Upload contracts, policies or manuals and ask in plain words. Every answer shows the passage it came from. If your
          documents don&apos;t say, you&apos;re told that instead.
        </p>
        <figure className="mt-8 max-w-lg rounded-lg border bg-white p-5">
          <p className="font-semibold">Can I return it after three weeks?</p>
          <p className="mt-2">Yes. Returns are accepted for 30 days if you have the original receipt.</p>
          <blockquote className="quote mt-4 border-t pt-4">
            <mark>Returns are accepted within 30 days of delivery with the original receipt.</mark>
          </blockquote>
          <figcaption className="mt-2 text-sm text-muted">Example answer, citing warranty.pdf, page 2</figcaption>
        </figure>
      </section>

      <form onSubmit={submit} className="w-full max-w-sm space-y-4 justify-self-center lg:justify-self-end">
        <h2 className="text-2xl font-bold">{mode === 'in' ? 'Sign in' : 'Create your account'}</h2>
        <label className="block space-y-1">
          <span className="font-semibold">Email</span>
          <input className="field" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className="font-semibold">Password</span>
          <input
            className="field"
            type="password"
            autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
            minLength={8}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {message && (
          <p role="alert" className={message.error ? 'text-danger' : 'text-action'}>
            {message.text}
          </p>
        )}
        <button className="btn w-full" disabled={busy}>
          {busy ? 'Just a moment…' : mode === 'in' ? 'Sign in' : 'Create account'}
        </button>
        <button
          type="button"
          className="text-action underline underline-offset-4"
          onClick={() => {
            setMode(mode === 'in' ? 'up' : 'in');
            setMessage(undefined);
          }}
        >
          {mode === 'in' ? 'New here? Create an account' : 'Already have an account? Sign in'}
        </button>
      </form>
    </main>
  );
}
