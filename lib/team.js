import { getStoreDb } from '@/lib/mongo';
import { firebaseStore, superAdminEmail } from '@/lib/firebase';
import { allPermissions, cleanPermissions } from '@/lib/access';

const cache = globalThis.__hubTeamCache || (globalThis.__hubTeamCache = new Map());
const TTL = 15 * 1000;

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function members() {
  const db = await getStoreDb(firebaseStore());
  return db.collection('hubteammembers');
}

export function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

export function isSuperAdmin(email) {
  return normalizeEmail(email) === superAdminEmail();
}

function serialize(doc) {
  const superAdmin = isSuperAdmin(doc._id);
  return {
    email: doc._id,
    name: doc.name || '',
    photo: doc.photo || '',
    superAdmin,
    status: superAdmin ? 'active' : doc.status || 'invited',
    permissions: superAdmin ? allPermissions('edit') : cleanPermissions(doc.permissions),
    invitedBy: doc.invitedBy || '',
    invitedAt: doc.invitedAt || null,
    lastLoginAt: doc.lastLoginAt || null,
  };
}

export async function getMember(email) {
  const id = normalizeEmail(email);
  if (!id) return null;
  const cached = cache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const doc = await (await members()).findOne({ _id: id });
  const value = doc ? serialize(doc) : isSuperAdmin(id) ? serialize({ _id: id }) : null;
  cache.set(id, { value, expiresAt: Date.now() + TTL });
  return value;
}

export async function listMembers() {
  const docs = await (await members()).find({}).sort({ invitedAt: -1 }).toArray();
  const admin = docs.find((doc) => isSuperAdmin(doc._id)) || { _id: superAdminEmail() };
  return [serialize(admin), ...docs.filter((doc) => !isSuperAdmin(doc._id)).map(serialize)];
}

export async function recordLogin({ email, uid, name, photo }) {
  const id = normalizeEmail(email);
  const collection = await members();
  const now = new Date();
  if (isSuperAdmin(id)) {
    await collection.updateOne({ _id: id }, {
      $set: { uid, status: 'active', lastLoginAt: now, photo, ...(name ? { name } : {}) },
      $setOnInsert: { invitedAt: now },
    }, { upsert: true });
  } else {
    const doc = await collection.findOne({ _id: id });
    if (!doc || doc.status === 'disabled') throw fail('This email has not been invited to the dashboard.', 403);
    await collection.updateOne({ _id: id, status: { $ne: 'disabled' } }, {
      $set: { uid, status: 'active', lastLoginAt: now, photo, ...(!doc.name && name ? { name } : {}) },
    });
  }
  cache.delete(id);
  return getMember(id);
}

function requireAccess(permissions) {
  const clean = cleanPermissions(permissions);
  if (!Object.values(clean).some((level) => level !== 'none')) throw fail('Give this member access to at least one page.');
  return clean;
}

export async function inviteMember({ email, name, permissions }, invitedBy) {
  const id = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id)) throw fail('Enter a valid email address.');
  if (isSuperAdmin(id)) throw fail('This email is already the super admin.');
  const doc = {
    _id: id,
    name: String(name || '').trim().slice(0, 80),
    permissions: requireAccess(permissions),
    status: 'invited',
    invitedBy,
    invitedAt: new Date(),
  };
  try {
    await (await members()).insertOne(doc);
  } catch (error) {
    if (error?.code === 11000) throw fail('This email is already on the team.', 409);
    throw error;
  }
  cache.delete(id);
  return serialize(doc);
}

async function editable(email) {
  const id = normalizeEmail(email);
  if (isSuperAdmin(id)) throw fail('The super admin cannot be changed.');
  const collection = await members();
  const doc = await collection.findOne({ _id: id });
  if (!doc) throw fail('Team member not found.', 404);
  return { id, doc, collection };
}

export async function updateMember({ email, name, permissions, status }) {
  const { id, doc, collection } = await editable(email);
  const set = { updatedAt: new Date() };
  if (name !== undefined) set.name = String(name || '').trim().slice(0, 80);
  if (permissions !== undefined) set.permissions = requireAccess(permissions);
  if (status === 'disabled') set.status = 'disabled';
  if (status === 'active') set.status = doc.lastLoginAt ? 'active' : 'invited';
  await collection.updateOne({ _id: id }, { $set: set });
  cache.delete(id);
  return serialize({ ...doc, ...set });
}

export async function removeMember(email) {
  const { id, collection } = await editable(email);
  await collection.deleteOne({ _id: id });
  cache.delete(id);
}
