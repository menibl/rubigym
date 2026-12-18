import {bookingDemo, type Request} from './bookings';
import { createInterface } from 'node:readline';
import { createServer } from 'node:http';
import { plans, profiles, people, type Basket, sandbox, summary } from './demo';

const demo = sandbox();
const server = createServer((req, res) => {
  const reject = () => res.writeHead(403).end();
  try {
    const { id, quote, step, status } = demo.status();
    if (req.headers.host !== host || req.url !== '/' + id || status === 'PREVIEW') return reject();
    const origin = 'http://' + host;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; form-action 'self'");
    if (req.method === 'POST') {
      if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') return reject();
      let body = '';
      req.on('data', chunk => { if (body.length < 20) body += chunk; });
      req.on('end', () => {
        try {
          if (body !== 'step=' + step) return reject();
          demo.complete(id, step);
          res.writeHead(303, { Location: '/' + id }).end();
        } catch { reject(); }
      });
      return;
    }
    if (req.method !== 'GET') return reject();
    const next = quote.steps[step];
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html lang="he" dir="rtl"><meta name="viewport" content="width=device-width"><h1>BALY · הדמיה בלבד</h1>' +
      '<p>ללא חיוב וללא הפעלת מנוי</p>' + summary(quote).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('\n','<br>') +
      (next ? '<form method="post"><button name="step" value="' + step + '">אישור דמה · ' +
        (next.description ? next.description.replaceAll('&','&amp;').replaceAll('<','&lt;') + ' · ' : '') + (next.recurring ? 'חודשי × 12' : 'חד־פעמי') + ' ₪' + next.amount + '</button></form>' : '<p>ההדמיה הסתיימה. אפשר לחזור לסוכן.</p>'));
  } catch { reject(); }
});

await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw Error('local only');
const host = '127.0.0.1:' + address.port;
const ids = { type: 'array', items: { type: 'string', enum: plans.map(p => p.id) }, uniqueItems:true, minItems:1 };
const calendar = bookingDemo();
const tools = [
  ['get_calendar','Eligible slots only. Defaults to demo. For DUO pass two family IDs payer first. For MOVE pass from and original memberIds. Offer only if requested kind is unavailable and offer exists.',{
    memberIds:{type:'array',uniqueItems:true,minItems:1,maxItems:3,items:{type:'string',enum:profiles.map(p=>p.id)}},
    from:{type:'string'}
  }],
  ['preview_booking','Preview only. DUO payer first. MOVE requires targetId. Present message before asking confirmation.',{
    action:{type:'string',enum:['BOOK','MOVE','CANCEL']},
    memberIds:{type:'array',uniqueItems:true,minItems:1,maxItems:3,items:{type:'string',enum:profiles.map(p=>p.id)}},
    slotId:{type:'string'},targetId:{type:'string'}
  }],
  ['confirm_booking','Confirm a preview only after explicit user approval',{id:{type:'string'},confirmed:{type:'boolean'}}],
  ['get_plans', 'List fictional catalog only', {}],
  ['calculate_checkout', 'Use ids alone for single purchases OR members for quantities or family. Optional DEMO10.', {
    ids, separate:{ type:'boolean' },
    members:{ type:'array', minItems:1, maxItems:people.length, items:{
      type:'object', required:['memberId','ids'], additionalProperties:false,
      properties:{ memberId:{type:'string',enum:profiles.map(p=>p.id)}, ids,
        quantities:{type:'object',additionalProperties:{type:'integer',minimum:1,maximum:50}} }
    }},
    code: { type: 'string' }
  }],
  ['prepare_checkout', 'Only after explicit user confirmation. Show link to human, never follow it.', {
    id: { type: 'string' }, confirmed: { type: 'boolean' }
  }],
  ['resume_payment', 'Return the same pending local demo link', {}],
  ['get_payment_status', 'Read simulation status only', {}]
] as const;
const definitions = tools.map(([name, description, properties]) => ({ name, description,
  inputSchema: { type: 'object', properties, additionalProperties: false,
    required: name === 'calculate_checkout' || name === 'get_calendar' ? [] : Object.keys(properties).filter(k=>k!=="targetId") } }));

function call(name: string, args: Record<string, unknown>) {
  const tool = definitions.find(t => t.name === name);
  if (!tool || Object.keys(args).some(k => !Object.hasOwn(tool.inputSchema.properties, k))) throw Error('Invalid tool input');
  if (name === 'get_calendar') return {...calendar.view(),...calendar.options(args.memberIds as string[],args.from as string)};
  if (name === 'preview_booking') return calendar.preview(args as Request);
  if (name === 'confirm_booking') return calendar.confirm(args.id as string,args.confirmed as boolean);
  if (name === 'get_plans') return { demo: true, plans, people, profiles, alreadyPaid: { partner: ['OPEN_GYM'] } };
  if (name === 'calculate_checkout') {
    if (('ids' in args) === ('members' in args) || !Array.isArray(args.members ?? args.ids) ||
        ('members' in args && (!Array.isArray(args.members) || args.members.some(r => !r || typeof r !== 'object'))) ||
        ('ids' in args && (!Array.isArray(args.ids) || args.ids.some(id => typeof id !== 'string'))))
      throw Error('Supply either ids or members');
    return demo.preview((args.members ?? args.ids) as Basket[] | string[], args.code as string, args.separate as boolean);
  }
  const state = name === 'prepare_checkout' ? demo.prepare(args.id as string, args.confirmed === true) : demo.status();
  if (name === 'get_payment_status' || state.status !== 'DEMO_PENDING') return state;
  return { ...state, demoUrl: 'http://' + host + '/' + state.id };
}

// Minimal local MCP stdio subset. No remote listener for RPC.
let ready = false;
let initialized = false;
for await (const line of createInterface({ input: process.stdin })) {
  let id = null;
  try {
    const request = JSON.parse(line);
    id = request.id;
    const { method, params } = request;
    if (id === undefined) {
      if (initialized && method === 'notifications/initialized') ready = true;
      continue;
    }
    const send = (result: unknown) => console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
    if (method === 'initialize') {
      initialized = true;
      send({ protocolVersion: '2025-06-18', capabilities: { tools: {} },
        serverInfo: { name: 'baly-connect-demo', version: '0.1.0' } });
    } else if (method === 'ping') send({});
    else if (ready && method === 'tools/list') send({ tools: definitions });
    else if (ready && method === 'tools/call') {
      try { send({ content: [{ type: 'text', text: JSON.stringify(call(params.name, params.arguments ?? {})) }] }); }
      catch (e) { send({ isError: true, content: [{ type: 'text', text: (e as Error).message }] }); }
    } else console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unavailable' } }));
  } catch { console.log(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32700, message: 'Invalid request' } })); }
}
server.close();
