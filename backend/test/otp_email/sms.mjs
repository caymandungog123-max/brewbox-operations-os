// otp function, text codes through Semaphore: run build.mjs first (see README.txt), then node backend/test/otp_email/sms.mjs
let handler; globalThis.Deno = { serve: (h) => { handler = h; }, env: { get: () => "" } };
let sent = [], mode = 'pending';
globalThis.fetch = async (url, o) => {
  const f = o.body; const rec = { url, sender: f.get('sendername'), number: f.get('number'), message: f.get('message'), code: f.get('code') }; sent.push(rec);
  if (mode === 'pending' && rec.sender) return new Response(JSON.stringify([{ senderName: 'The senderName supplied is not valid' }]), { status: 500 });
  if (mode === 'down') return new Response('{"message":"server error"}', { status: 500 });
  return new Response(JSON.stringify([{ message_id: 1, code: rec.code, status: 'Pending' }]), { status: 200 });
};
await import('/tmp/otptest/otp.mjs'); const state = globalThis.__state;
state.ps = { semaphore_api_key: 'k'.repeat(32), semaphore_sender: 'THEBREWBOX' };
state.issued = { id: '33333333-3333-3333-3333-333333333333', code: '482913', target: '09171234567', name: 'Juan' };
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
const call = async (b) => { const r = await handler(new Request('http://x/otp', { method: 'POST', body: JSON.stringify(b) })); return { s: r.status, j: await r.json() }; };
let r = await call({ action: 'otp_send', channel: 'sms', purpose: 'signin', phone: '0917 123 4567' });
ok(r.s === 200 && r.j.sent_to === '0917•••4567', 'sender name pending: code still sent ' + JSON.stringify(r.j));
ok(sent.length === 2 && sent[0].sender === 'THEBREWBOX' && sent[1].sender === null, 'tried THEBREWBOX first, then Semaphore default sender (once)');
ok(sent[1].url === 'https://api.semaphore.co/api/v4/otp' && sent[1].code === '482913' && /\{otp\}/.test(sent[1].message), 'Semaphore OTP route with the code');
sent = []; mode = 'approved'; r = await call({ action: 'otp_send', channel: 'sms', purpose: 'signin', phone: '09171234567' });
ok(r.s === 200 && sent.length === 1 && sent[0].sender === 'THEBREWBOX', 'sender approved: one text from THEBREWBOX');
sent = []; mode = 'down'; r = await call({ action: 'otp_send', channel: 'sms', purpose: 'signin', phone: '09171234567' });
ok(r.s === 502 && sent.length === 1, 'other Semaphore error: no second text, customer told to try again');
r = await call({ action: 'otp_send', channel: 'sms', purpose: 'signin', phone: '12345' });
ok(r.s === 422, 'bad mobile refused before any text');
console.log(fails ? fails + ' FAILED' : 'ALL PASS');
