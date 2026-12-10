export const config = { runtime: 'edge' };
export default async function handler(req) {
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Method Not Allowed' }), { status: 405 });
  const { query, threshold = 0.7 } = await req.json();
  return new Response(JSON.stringify({ query, threshold, engine: 'vercel-edge-embeddings-v1', results: [] }), {
    status: 200, headers: { 'content-type': 'application/json' }
  });
}
