import {json, preflight, serviceClient, sha256Hex} from '../_shared/http.ts';

type Submission = {
  attempt_id: string;
  student_first_name: string;
  student_last_name: string;
  submitted_answers: unknown;
};

type EmailStatusUpdate = {
  email_status: 'pending_setup' | 'sent' | 'failed';
  email_sent_at?: string | null;
  email_error?: string | null;
};

const TASK_TITLES = new Map<string, string>([
  ['select_students', '1. Dijaki in ocene'],
  ['select_products', '2. Izdelki in cene'],
  ['create_table', '3. Ustvarjanje in spreminjanje tabele']
]);

function makeEmailText(submission: Submission): string {
  const answers: Array<Record<string, unknown>> = Array.isArray(submission.submitted_answers)
    ? submission.submitted_answers as Array<Record<string, unknown>>
    : [];
  const lines = [
    'Spletno preverjanje SQL',
    'Učenec: ' + submission.student_first_name + ' ' + submission.student_last_name,
    'ID oddaje: ' + submission.attempt_id,
    ''
  ];

  for (const answer of answers) {
    const taskId = typeof answer.taskId === 'string' ? answer.taskId : '';
    const title = TASK_TITLES.get(taskId) || taskId || 'Naloga';
    lines.push(title);
    if (taskId === 'create_table' && Array.isArray(answer.books)) {
      lines.push('Dodeljene knjige:');
      for (const book of answer.books.slice(0, 3)) {
        const name = typeof book?.title === 'string' ? book.title.slice(0, 150) : 'Neznan naslov';
        const author = typeof book?.author === 'string' ? book.author.slice(0, 100) : 'Neznan avtor';
        const year = Number.isInteger(book?.year) ? String(book.year) : 'neznano leto';
        lines.push('- ' + name + ' — ' + author + ' (' + year + ')');
      }
    }
    lines.push(typeof answer.sql === 'string' && answer.sql ? answer.sql : '(prazen odgovor)');
    lines.push('');
  }
  return lines.join('\n');
}

async function updateEmailStatus(
  admin: ReturnType<typeof serviceClient>,
  attemptId: string,
  values: EmailStatusUpdate
): Promise<boolean> {
  const {error} = await admin.from('sql_test_attempts').update(values).eq('id', attemptId);
  if (error) console.error('Could not update SQL test email status:', error.message);
  return !error;
}

Deno.serve(async req => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return json(req, {error:'Method not allowed.'}, 405);

  try {
    const body = await req.json().catch(() => ({}));
    const token = String(body?.attemptToken || '');
    const answers = body?.answers;
    if (!/^[a-f0-9]{64}$/.test(token) || !Array.isArray(answers) || answers.length !== 3) {
      return json(req, {error:'Podatki za oddajo niso popolni.'}, 400);
    }

    const seen = new Set();
    for (const answer of answers) {
      const id = String(answer?.taskId || '');
      if (!TASK_TITLES.has(id) || seen.has(id) || typeof answer?.sql !== 'string' || answer.sql.length > 10000) {
        return json(req, {error:'Odgovori niso v pričakovani obliki.'}, 400);
      }
      seen.add(id);
    }
    if (seen.size !== TASK_TITLES.size) return json(req, {error:'Manjka vsaj en odgovor.'}, 400);

    const admin = serviceClient();
    const {data, error} = await admin.rpc('submit_sql_test_attempt', {
      p_attempt_token_hash: await sha256Hex(token),
      p_answers: answers
    });
    if (error || !data?.length) {
      return json(req, {error:'Poskus je potekel ali je bil že oddan z drugimi odgovori.'}, 409);
    }

    const submission = data[0];
    const {data: savedStatus, error: statusError} = await admin
      .from('sql_test_attempts')
      .select('email_status')
      .eq('id', submission.attempt_id)
      .maybeSingle();
    if (statusError) console.error('Could not read SQL test email status:', statusError.message);
    if (savedStatus?.email_status === 'sent') {
      return json(req, {submitted:true, emailSent:true, emailSetupNeeded:false}, 200);
    }

    const apiKey = Deno.env.get('RESEND_API_KEY')?.trim();
    const recipient = Deno.env.get('SQL_TEST_EMAIL_TO')?.trim();
    const sender = Deno.env.get('SQL_TEST_EMAIL_FROM')?.trim();
    if (!apiKey || !recipient || !sender) {
      await updateEmailStatus(admin, submission.attempt_id, {
        email_status:'pending_setup',
        email_error:'Resend secrets are not configured.'
      });
      return json(req, {submitted:true, emailSent:false, emailSetupNeeded:true}, 200);
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) || sender.length > 200) {
      await updateEmailStatus(admin, submission.attempt_id, {
        email_status:'failed',
        email_error:'The configured recipient or sender address is invalid.'
      });
      return json(req, {submitted:true, emailSent:false, emailSetupNeeded:false}, 200);
    }

    try {
      const response = await fetch('https://api.resend.com/emails', {
        method:'POST',
        headers:{
          'Authorization':'Bearer ' + apiKey,
          'Content-Type':'application/json',
          'Idempotency-Key':'sql-test-submission/' + submission.attempt_id
        },
        body:JSON.stringify({
          from:sender,
          to:[recipient],
          subject:'Spletno preverjanje SQL — ' + submission.student_first_name + ' ' + submission.student_last_name,
          text:makeEmailText(submission)
        }),
        signal:AbortSignal.timeout(10000)
      });

      if (!response.ok) {
        await response.text().catch(() => '');
        throw new Error('Resend returned HTTP ' + response.status + '.');
      }

      await updateEmailStatus(admin, submission.attempt_id, {
        email_status:'sent',
        email_sent_at:new Date().toISOString(),
        email_error:null
      });
      return json(req, {submitted:true, emailSent:true, emailSetupNeeded:false}, 200);
    } catch (emailError) {
      const message = emailError instanceof Error ? emailError.message : 'Email provider request failed.';
      console.error('SQL test email delivery failed:', message);
      await updateEmailStatus(admin, submission.attempt_id, {
        email_status:'failed',
        email_error:message.slice(0, 300)
      });
      return json(req, {submitted:true, emailSent:false, emailSetupNeeded:false}, 200);
    }
  } catch (error) {
    console.error('submit-sql-test failed', error);
    return json(req, {error:'Odgovorov trenutno ni mogoče oddati.'}, 500);
  }
});
