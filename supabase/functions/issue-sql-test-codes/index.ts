import {json, preflight, serviceClient, sha256Hex} from '../_shared/http.ts';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, b=>CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

Deno.serve(async req => {
  const pre = preflight(req); if(pre) return pre;
  if(req.method !== 'POST') return json(req,{error:'Method not allowed.'},405);
  try{
    const authHeader = req.headers.get('authorization') || '';
    const jwt = authHeader.replace(/^Bearer\s+/i,'');
    if(!jwt) return json(req,{error:'Učiteljska prijava je potrebna.'},401);
    const admin = serviceClient();
    const {data:{user},error:userError} = await admin.auth.getUser(jwt);
    if(userError || !user) return json(req,{error:'Učiteljska seja ni veljavna.'},401);
    const {data:teacher,error:teacherError} = await admin.from('teacher_profiles').select('user_id').eq('user_id',user.id).maybeSingle();
    if(teacherError || !teacher) return json(req,{error:'Ta račun nima učiteljskih pravic.'},403);

    const body = await req.json().catch(()=>({}));
    const count = Number(body?.count);
    if(!Number.isInteger(count) || count < 1 || count > 40) return json(req,{error:'Število kod mora biti med 1 in 40.'},400);
    const codes:string[] = [];
    const rows = [];
    const expiresAt = new Date(Date.now()+60*60*1000).toISOString();
    for(let i=0;i<count;i++){
      const code=makeCode(); codes.push(code);
      rows.push({code_hash:await sha256Hex(code),created_by:user.id,expires_at:expiresAt});
    }
    const {error:insertError} = await admin.from('sql_test_codes').insert(rows);
    if(insertError) throw insertError;
    return json(req,{codes,expiresAt},201);
  }catch(error){
    console.error('issue-sql-test-codes failed',error);
    return json(req,{error:'Kod ni bilo mogoče ustvariti. Preveri nastavitev Supabase.'},500);
  }
});
