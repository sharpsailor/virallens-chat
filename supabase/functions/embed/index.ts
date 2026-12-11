// Embeds text with Supabase's built-in gte-small (384 dims). JWT is verified by the platform
// (default verify_jwt = true), so only signed-in users can call it.
// @ts-nocheck - runs on Deno / Supabase edge runtime
const session = new Supabase.ai.Session('gte-small');

Deno.serve(async (req) => {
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
