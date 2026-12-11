// Embeds text with Supabase's built-in gte-small (384 dims).
// The platform verifies the JWT signature (verify_jwt = true), but the public anon key is also a
// valid JWT, so we additionally require a signed-in user (role=authenticated, with a sub).
// @ts-nocheck - runs on Deno / Supabase edge runtime
const session = new Supabase.ai.Session('gte-small');

function claims(req: Request) {
  try {
    const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    return JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return {};
  }
}

// ponytail: no per-user rate limit; add one (e.g. counter table) if abuse shows up.
Deno.serve(async (req) => {
  const c = claims(req);
  if (c.role !== 'authenticated' || !c.sub) return Response.json({ error: 'sign in required' }, { status: 401 });

  const { inputs } = await req.json();
  if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > 32) {
    return Response.json({ error: 'inputs must be 1-32 strings' }, { status: 400 });
  }
  const embeddings = await Promise.all(
    inputs.map(async (t: string) =>
      Array.from(await session.run(String(t).slice(0, 8000), { mean_pool: true, normalize: true })),
    ),
  );
  return Response.json({ embeddings });
});
