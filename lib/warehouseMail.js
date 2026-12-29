import nodemailer from 'nodemailer';
import { getStoreEnv } from '@/lib/env';
import { STORES } from '@/lib/stores';

function storeMail(storeId) {
  const host = getStoreEnv(storeId, 'SMTP_HOST') || 'smtp.hostinger.com';
  const port = Number(getStoreEnv(storeId, 'SMTP_PORT')) || 465;
  const user = getStoreEnv(storeId, 'SMTP_USER');
  const pass = getStoreEnv(storeId, 'SMTP_PASS');
  const from = getStoreEnv(storeId, 'EMAIL_FROM_TRANSACTIONAL') || getStoreEnv(storeId, 'EMAIL_FROM') || user;
  if (!host || !user || !pass || !from) return null;
  return { host, port, user, pass, from, secure: getStoreEnv(storeId, 'SMTP_SECURE') !== 'false' };
}

export function customerEmail(order = {}) {
  return String(
    order.guestEmail
    || order.shippingAddress?.email
    || (typeof order.userId === 'object' ? order.userId?.email : '')
    || '',
  ).trim();
}

export async function sendPackedWaitingEmail(storeId, order) {
  const to = customerEmail(order);
  if (!to) return { sent: false, error: 'No customer email on this order', recipient: '' };
  const smtp = storeMail(storeId);
  if (!smtp) return { sent: false, error: 'Store email is not configured', recipient: to };

  const storeName = STORES[storeId]?.name || 'Store';
  const orderNo = order.shortOrderNumber || String(order._id);
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: { user: smtp.user, pass: smtp.pass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  try {
    await transport.sendMail({
      from: { name: storeName, address: smtp.from.includes('@') ? smtp.from.replace(/^.*<([^>]+)>.*$/, '$1') : smtp.from },
      to,
      subject: `${storeName} order ${orderNo} is packed and waiting for pickup`,
      text: `Your ${storeName} order ${orderNo} is packed and waiting for courier pickup.`,
      html: `<p>Your ${storeName} order <strong>${orderNo}</strong> is packed and waiting for courier pickup.</p>`,
    });
    return { sent: true, error: null, recipient: to };
  } catch (error) {
    return { sent: false, error: error?.message || 'Email failed', recipient: to };
  } finally {
    transport.close();
  }
}
