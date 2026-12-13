import {json, preflight, randomHex, serviceClient, sha256Hex} from '../_shared/http.ts';

const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} '\-]{0,49}$/u;

Deno.serve(async req => {
  const pre=preflight(req); if(pre) return pre;
  if(req.method!=='POST') return json(req,{error:'Method not allowed.'},405);
  try{
    const body=await req.json().catch(()=>({}));
    const firstName=String(body?.firstName||'').trim().replace(/\s+/g,' ');
    const lastName=String(body?.lastName||'').trim().replace(/\s+/g,' ');
    const code=String(body?.code||'').trim().toUpperCase();
    if(!NAME_PATTERN.test(firstName) || !NAME_PATTERN.test(lastName)) return json(req,{error:'Vnesi veljavno ime in priimek.'},400);
    if(!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) return json(req,{error:'Koda ni veljavna, je potekla ali je bila že uporabljena.'},401);
    const attemptToken=randomHex(32);
    const admin=serviceClient();
    const {data,error}=await admin.rpc('consume_sql_test_code',{
      p_code_hash:await sha256Hex(code),
      p_first_name:firstName,
      p_last_name:lastName,
      p_attempt_token_hash:await sha256Hex(attemptToken)
    });
    if(error || !data?.length){
      return json(req,{error:'Koda ni veljavna, je potekla ali je bila že uporabljena.'},401);
    }
    return json(req,{attemptToken,expiresAt:data[0].attempt_expires_at},200);
  }catch(error){
    console.error('start-sql-test failed',error);
    return json(req,{error:'Preverjanja trenutno ni mogoče začeti.'},500);
  }
});
