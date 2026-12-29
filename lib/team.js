import { getStoreDb } from '@/lib/mongo';
import { firebaseStore, superAdminEmail } from '@/lib/firebase';
import { allPermissions, cleanPermissions } from '@/lib/access';
import { createStoreLogins, sendFirebaseVerification } from '@/lib/firebaseAccounts';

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

export function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}

export function isEmailLogin(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(value));
}

export function usernameEmail(username) {
  return `${normalizeUsername(username)}@users.stores.althakeel.com`;
}

function serialize(doc) {
  const superAdmin = isSuperAdmin(doc._id);
  return {
    email: doc._id,
    username: doc.username || '',
    name: doc.name || '',
    photo: doc.photo || '',
    superAdmin,
    status: superAdmin ? 'active' : doc.status || 'invited',
    permissions: superAdmin ? allPermissions('edit') : cleanPermissions(doc.permissions),
    requireEmailVerification: doc.requireEmailVerification === true,
    createdLogin: doc.createdLogin === true,
    invitedBy: doc.invitedBy || '',
    invitedAt: doc.invitedAt || null,
    lastLoginAt: doc.lastLoginAt || null,
  };
}

async function findMemberDoc(login) {
  const value = String(login || '').trim().toLowerCase();
  if (!value) return null;
  const collection = await members();
  if (value.includes('@')) return collection.findOne({ _id: value });
  return collection.findOne({ $or: [{ username: value }, { _id: usernameEmail(value) }] });
}

export async function getMember(email) {
  const id = normalizeEmail(email);
  if (!id) return null;
  const cached = cache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const doc = await findMemberDoc(id);
  const value = doc ? serialize(doc) : isSuperAdmin(id) ? serialize({ _id: id }) : null;
  cache.set(id, { value, expiresAt: Date.now() + TTL });
  if (doc?._id && doc._id !== id) cache.set(doc._id, { value, expiresAt: Date.now() + TTL });
  return value;
}

export async function resolveLoginEmail(login) {
  const member = await getMember(login);
  return member?.email || (isEmailLogin(login) ? normalizeEmail(login) : '');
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
    const doc = await findMemberDoc(id);
    if (!doc || doc.status === 'disabled') throw fail('This email has not been invited to the dashboard.', 403);
    await collection.updateOne({ _id: doc._id, status: { $ne: 'disabled' } }, {
      $set: { uid, status: 'active', lastLoginAt: now, photo, ...(!doc.name && name ? { name } : {}) },
    });
  }
  cache.clear();
  return getMember(id);
}

function requireAccess(permissions) {
  const clean = cleanPermissions(permissions);
  if (!Object.values(clean).some((level) => level !== 'none')) throw fail('Give this member access to at least one page.');
  return clean;
}

function requireUsername(value) {
  const username = normalizeUsername(value);
  if (!username) return '';
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    throw fail('Username must be 3 to 32 characters: letters, numbers, dot, dash, or underscore.');
  }
  return username;
}

function requirePassword(value) {
  const password = String(value || '');
  if (password.length < 6) throw fail('Use a password with at least 6 characters.');
  return password;
}

async function assertUsernameFree(username, exceptEmail = '') {
  if (!username) return;
  const taken = await (await members()).findOne({ username, _id: { $ne: exceptEmail } });
  if (taken) throw fail('This username is already on the team.', 409);
}

export async function inviteMember({ email, name, permissions }, invitedBy) {
  const id = normalizeEmail(email);
  if (!isEmailLogin(id)) throw fail('Enter a valid email address.');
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
  cache.clear();
  return serialize(doc);
}

export async function createMember({ email, username, name, password, permissions, requireEmailVerification }, createdBy) {
  const cleanUsername = requireUsername(username);
  const typedEmail = normalizeEmail(email);
  if (typedEmail && !isEmailLogin(typedEmail)) throw fail('Enter a valid email address.');
  if (!typedEmail && !cleanUsername) throw fail('Enter an email or a username.');
  const id = typedEmail || usernameEmail(cleanUsername);
  if (isSuperAdmin(id)) throw fail('This email is already the super admin.');
  const cleanName = String(name || '').trim().slice(0, 80);
  if (!cleanName) throw fail('Enter a name.');
  const cleanPassword = requirePassword(password);
  const verify = Boolean(requireEmailVerification) && Boolean(typedEmail);
  await assertUsernameFree(cleanUsername);
  const existing = await (await members()).findOne({ _id: id });
  if (existing) throw fail('This email is already on the team.', 409);

  const logins = await createStoreLogins({
    email: id,
    password: cleanPassword,
    name: cleanName,
  });
  if (verify) {
    const dashboardLogin = logins.find((login) => login.storeId === firebaseStore()) || logins[0];
    await sendFirebaseVerification(dashboardLogin.storeId, dashboardLogin.idToken).catch(() => null);
  }

  const doc = {
    _id: id,
    username: cleanUsername,
    name: cleanName,
    permissions: requireAccess(permissions),
    status: 'active',
    requireEmailVerification: verify,
    createdLogin: true,
    invitedBy: createdBy,
    invitedAt: new Date(),
  };
  try {
    await (await members()).insertOne(doc);
  } catch (error) {
    if (error?.code === 11000) throw fail('This email or username is already on the team.', 409);
    throw error;
  }
  cache.clear();
  return serialize(doc);
}

async function editable(email) {
  const id = normalizeEmail(email);
  if (isSuperAdmin(id)) throw fail('The super admin cannot be changed.');
  const collection = await members();
  const doc = await collection.findOne({ _id: id }) || await findMemberDoc(id);
  if (!doc) throw fail('Team member not found.', 404);
  if (isSuperAdmin(doc._id)) throw fail('The super admin cannot be changed.');
  return { id: doc._id, doc, collection };
}

export async function updateMember({ email, name, username, password, permissions, status, requireEmailVerification }) {
  const { id, doc, collection } = await editable(email);
  const set = { updatedAt: new Date() };
  if (name !== undefined) set.name = String(name || '').trim().slice(0, 80);
  if (username !== undefined) {
    set.username = requireUsername(username);
    await assertUsernameFree(set.username, id);
  }
  if (permissions !== undefined) set.permissions = requireAccess(permissions);
  if (requireEmailVerification !== undefined) {
    const realEmail = !String(id).endsWith('@users.stores.althakeel.com');
    set.requireEmailVerification = Boolean(requireEmailVerification) && realEmail;
  }
  if (status === 'disabled') set.status = 'disabled';
  if (status === 'active') set.status = doc.createdLogin || doc.lastLoginAt ? 'active' : 'invited';
  if (password) throw fail('Set the password when creating the user. This login cannot change an existing password from here.');
  await collection.updateOne({ _id: id }, { $set: set });
  cache.clear();
  return serialize({ ...doc, ...set });
}

export async function removeMember(email) {
  const { id, doc, collection } = await editable(email);
  await collection.deleteOne({ _id: id });
  cache.clear();
}
