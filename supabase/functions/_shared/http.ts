export function allowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  const allowed = (Deno.env.get('SQL_TEST_ALLOWED_ORIGINS') || '')
    .split(',').map(x => x.trim()).filter(Boolean);
  return allowed.includes(origin);
}

export function corsHeaders(origin: string | null): HeadersInit {
  return {
    'Access-Control-Allow-Origin': origin && allowedOrigin(origin) ? origin : 'null',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin'
  };
}

export function preflight(req: Request): Response | null {
  const origin = req.headers.get('origin');
  if (req.method === 'OPTIONS') return new Response('ok', {headers: corsHeaders(origin)});
  if (!allowedOrigin(origin)) return json(req, {error:'Izvor strani ni dovoljen.'}, 403);
  return null;
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {...corsHeaders(req.headers.get('origin')), 'Content-Type':'application/json; charset=utf-8'}
  });
}

export function serviceClient() {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('Supabase service configuration is missing.');
  return createClient(url, key, {auth:{persistSession:false,autoRefreshToken:false}});
}

import {createClient} from 'npm:@supabase/supabase-js@2';

export async function sha256Hex(value: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), byte=>byte.toString(16).padStart(2,'0')).join('');
}

export function randomHex(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return Array.from(bytes, byte=>byte.toString(16).padStart(2,'0')).join('');
}
