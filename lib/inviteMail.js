import nodemailer from 'nodemailer';
import { getStoreEnv, getStoreEnvCandidates } from '@/lib/env';
import { firebaseStore } from '@/lib/firebase';
import { getStoreDb } from '@/lib/mongo';

const SENDER = 'HAM Store Hub';
const STORE_DOMAINS = { store1920: 'store1920.com', hamody: 'hamody.com' };

const escape = (value) => String(value || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function dashboardUrl(request) {
  const configured = String(process.env.DASHBOARD_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || new URL(request.url).host;
  const proto = request.headers.get('x-forwarded-proto') || new URL(request.url).protocol.replace(':', '');
  return `${proto}://${host}`;
}

export function inviteLink(request, email) {
  return `${dashboardUrl(request)}/login?invite=${encodeURIComponent(email)}`;
}

function address(value) {
  const raw = String(value || '').trim();
  const email = (raw.match(/<\s*([^>\s]+)\s*>/)?.[1] || raw).trim();
  return email.includes('@') ? email : '';
}

function smtpProvider(id, { host, port, secure, user, pass, from }) {
  if (!host || !user || !pass) return null;
  return {
    id,
    key: `smtp:${host}:${user}:${pass}`,
    async send(message) {
      const transport = nodemailer.createTransport({
        host,
        port,
        secure,
        auth: { user, pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      });
      try {
        await transport.sendMail({ ...message, from: { name: SENDER, address: address(from) || user } });
      } finally {
        transport.close();
      }
    },
  };
}

function resendProvider(id, apiKey, senders) {
  if (!apiKey) return null;
  return {
    id,
    key: `resend:${apiKey}`,
    async send(message) {
      let failure = 'No sender address.';
      for (const from of [...new Set(senders.map(address).filter(Boolean))]) {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...message, from: `${SENDER} <${from}>`, to: [message.to] }),
          signal: AbortSignal.timeout(15000),
        });
        if (response.ok) return;
        const body = await response.json().catch(() => ({}));
        failure = body.message || `HTTP ${response.status}`;
        if (response.status === 401 || response.status === 429) break;
      }
      throw new Error(failure);
    },
  };
}

function mailjetProvider(id, apiKey, secret, from) {
  const sender = address(from);
  if (!apiKey || !secret || !sender) return null;
  return {
    id,
    key: `mailjet:${apiKey}`,
    async send(message) {
      const response = await fetch('https://api.mailjet.com/v3.1/send', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${apiKey}:${secret}`).toString('base64')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          Messages: [{
            From: { Email: sender, Name: SENDER },
            To: [{ Email: message.to }],
            Subject: message.subject,
            TextPart: message.text,
            HTMLPart: message.html,
          }],
        }),
        signal: AbortSignal.timeout(15000),
      });
      const body = await response.json().catch(() => ({}));
      const result = body.Messages?.[0];
      if (!response.ok || result?.Status !== 'success') {
        throw new Error(result?.Errors?.[0]?.ErrorMessage || body.ErrorMessage || `HTTP ${response.status}`);
      }
    },
  };
}

function storeProviders(store) {
  const env = (key) => getStoreEnv(store, key);
  const host = env('SMTP_HOST') || 'smtp.hostinger.com';
  const port = Number(env('SMTP_PORT')) || 465;
  const secure = env('SMTP_SECURE') !== 'false';
  const from = env('EMAIL_FROM_TRANSACTIONAL') || env('EMAIL_FROM') || env('SMTP_USER');
  const promoFrom = env('EMAIL_FROM_MARKETING') || env('SMTP_PROMO_USER');
  const resendKeys = [...new Set([
    ...getStoreEnvCandidates(store, 'RESEND_API_KEY'),
    ...getStoreEnvCandidates(store, 'EMAIL_API_KEY'),
  ])];
  const domain = STORE_DOMAINS[store];
  const fromDomain = (address(from).split('@')[1] || '').toLowerCase();
  const onStoreDomain = fromDomain === domain || fromDomain.endsWith(`.${domain}`);
  const resendSenders = [env('RESEND_FROM'), onStoreDomain ? from : `noreply@${domain}`, `noreply@${domain}`, from];
  return [
    smtpProvider(`${store} SMTP`, { host, port, secure, user: env('SMTP_USER'), pass: env('SMTP_PASS'), from }),
    ...resendKeys.map((key) => resendProvider(`${store} Resend`, key, resendSenders)),
    mailjetProvider(`${store} Mailjet`, env('MAILJET_API_KEY'), env('MAILJET_SECRET_KEY'), from),
    smtpProvider(`${store} promo SMTP`, { host, port, secure, user: env('SMTP_PROMO_USER'), pass: env('SMTP_PROMO_PASS'), from: promoFrom }),
  ].filter(Boolean);
}

async function savedStoreSmtp(store) {
  try {
    const db = await getStoreDb(store);
    const docs = await db.collection('stores').find({ smtpSettings: { $exists: true } }, { projection: { smtpSettings: 1 } }).limit(5).toArray();
    return docs.map((doc) => {
      const section = doc.smtpSettings?.transactional || doc.smtpSettings || {};
      const port = Number(section.port) || 465;
      return smtpProvider(`${store} saved SMTP`, {
        host: String(section.host || '').trim(),
        port,
        secure: typeof section.secure === 'boolean' ? section.secure : port === 465,
        user: String(section.user || '').trim(),
        pass: String(section.pass || '').trim(),
        from: section.fromEmail || section.user,
      });
    }).filter(Boolean);
  } catch {
    return [];
  }
}

async function deliver(message) {
  const first = firebaseStore();
  const stores = [first, first === 'hamody' ? 'store1920' : 'hamody'];
  const providers = stores.flatMap(storeProviders);
  const preferred = globalThis.__hubMailProvider;
  providers.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred));

  const tried = new Set();
  const attempt = async (list) => {
    for (const provider of list) {
      if (tried.has(provider.key)) continue;
      tried.add(provider.key);
      try {
        await provider.send(message);
        globalThis.__hubMailProvider = provider.id;
        return true;
      } catch (error) {
        console.error(`Invite email failed via ${provider.id}:`, error?.message);
      }
    }
    return false;
  };

  if (await attempt(providers)) return true;
  for (const store of stores) {
    if (await attempt(await savedStoreSmtp(store))) return true;
  }
  return false;
}

export async function sendInvite(member, link, invitedBy) {
  const hello = member.name ? `Hi ${member.name},` : 'Hi,';
  const sent = await deliver({
    to: member.email,
    subject: 'You are invited to HAM Store Hub',
    text: `${hello}\n\n${invitedBy} invited you to HAM Store Hub.\n\nOpen this link and sign in with ${member.email}:\n${link}\n`,
    html: `<div style="font-family:Arial,sans-serif;color:#111827;max-width:520px">
      <h2>You're invited to HAM Store Hub</h2>
      <p>${escape(hello)}</p>
      <p>${escape(invitedBy)} invited you to the Store1920 and Hamody dashboard.</p>
      <p><a href="${escape(link)}" style="display:inline-block;padding:10px 18px;background:#1e3a8a;color:#fff;border-radius:7px;text-decoration:none">Open dashboard</a></p>
      <p style="color:#6b7280">Sign in with ${escape(member.email)} using Google or an email and password.</p>
    </div>`,
  });
  return sent ? { sent: true } : { sent: false, error: 'The invite email could not be sent.' };
}
