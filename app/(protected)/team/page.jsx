'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Shell from '@/components/Shell';
import { SECTIONS, accessSummary, allPermissions } from '@/lib/access';
import { when } from '@/lib/format';

async function team(body) {
  const response = await fetch('/api/team', body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  } : { cache: 'no-store' });
  if (response.status === 401) {
    window.location.href = '/login';
    throw new Error('Please sign in again.');
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Could not load the team.');
  return payload;
}

const STATUS = { active: 'Active', invited: 'Invited', disabled: 'Turned off' };

function Permissions({ value, onChange }) {
  const set = (id, level) => onChange({ ...value, [id]: level });
  return (
    <div className="perm">
      <div className="perm-head">
        <b>Page access</b>
        <div>
          <button className="btn tiny ghost" type="button" onClick={() => onChange(allPermissions('view'))}>View all</button>
          <button className="btn tiny ghost" type="button" onClick={() => onChange(allPermissions('edit'))}>Edit all</button>
          <button className="btn tiny ghost" type="button" onClick={() => onChange(allPermissions('none'))}>Clear</button>
        </div>
      </div>
      <table>
        <thead>
          <tr><th>Page</th><th>View</th><th>Edit</th></tr>
        </thead>
        <tbody>
          {SECTIONS.map((section) => {
            const level = value[section.id] || 'none';
            return (
              <tr key={section.id}>
                <td>
                  {section.label}
                  {section.editHint ? <small>{section.editHint}</small> : null}
                </td>
                <td>
                  <input type="checkbox" aria-label={`View ${section.label}`} checked={level !== 'none'} onChange={(event) => set(section.id, event.target.checked ? 'view' : 'none')} />
                </td>
                <td>
                  {section.edit ? (
                    <input type="checkbox" aria-label={`Edit ${section.label}`} checked={level === 'edit'} onChange={(event) => set(section.id, event.target.checked ? 'edit' : 'view')} />
                  ) : <span className="muted" title="This page is view only">—</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MemberModal({ member, onClose, onDone }) {
  const creating = !member;
  const generatedEmail = String(member?.email || '').endsWith('@users.stores.althakeel.com');
  const [email, setEmail] = useState(generatedEmail ? '' : member?.email || '');
  const [username, setUsername] = useState(member?.username || '');
  const [name, setName] = useState(member?.name || '');
  const [password, setPassword] = useState('');
  const [permissions, setPermissions] = useState(member?.permissions || { ...allPermissions('none'), orders: 'edit', inventory: 'edit' });
  const [requireEmailVerification, setRequireEmailVerification] = useState(Boolean(member?.requireEmailVerification));
  const [sendEmail, setSendEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = await team(creating
        ? { action: 'create', email, username, name, password, permissions, requireEmailVerification, sendEmail }
        : { action: 'update', email: member.email, username, name, permissions, requireEmailVerification });
      onDone(payload, creating);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return createPortal(
    <div className="send-overlay" onClick={() => { if (!busy) onClose(); }}>
      <form className="send-card team-card" role="dialog" aria-modal="true" aria-labelledby="team-title" onSubmit={save} onClick={(event) => event.stopPropagation()}>
        <p className="send-kicker">Team access</p>
        <h2 id="team-title">{creating ? 'Create a user' : `Access for ${member.name || member.username || member.email}`}</h2>
        <p className="muted">This user can sign in to the dashboard and the warehouse app with the username or email and this password. Warehouse sign-in opens the full warehouse.</p>
        <div className="team-fields">
          <label>Name<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Full name" maxLength={80} required autoFocus={creating} /></label>
          <label>Username<input value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Optional if email is set" maxLength={32} autoComplete="off" /></label>
          <label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Optional if username is set" disabled={!creating} /></label>
          {creating ? <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 6 characters" minLength={6} required autoComplete="new-password" /></label> : null}
        </div>
        <Permissions value={permissions} onChange={setPermissions} />
        <label className="team-check"><input type="checkbox" checked={requireEmailVerification} disabled={!email} onChange={(event) => setRequireEmailVerification(event.target.checked)} /> Ask this user to verify their email</label>
        {creating && email ? (
          <label className="team-check"><input type="checkbox" checked={sendEmail} onChange={(event) => setSendEmail(event.target.checked)} /> Send a welcome email</label>
        ) : null}
        {error ? <p className="error">{error}</p> : null}
        <div className="send-actions">
          <button className="btn ghost" type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : creating ? 'Create user' : 'Save access'}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

export default function TeamPage() {
  const [members, setMembers] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [modal, setModal] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    team().then((payload) => setMembers(payload.members)).catch((err) => setError(err.message));
  }, []);

  function inviteNotice(payload) {
    const email = payload.member.email;
    const text = payload.mail?.sent
      ? `Invite email sent to ${email}.`
      : payload.mail ? `${payload.mail.error} Share this link with ${email}.` : `${email} was added. Share this link with them.`;
    setNotice({ text, link: payload.link });
  }

  function createNotice(payload) {
    const member = payload.member;
    const login = member.username ? `${member.username} or ${member.email}` : member.email;
    const verify = member.requireEmailVerification ? ' They must verify the email before signing in.' : '';
    setNotice({ text: `${member.name} can sign in with ${login}.${verify}`, link: '' });
  }

  async function act(action, member, extra = {}) {
    setBusy(member.email);
    setError('');
    setNotice(null);
    try {
      const payload = await team({ action, email: member.email, ...extra });
      setMembers(payload.members);
      if (action === 'resend') inviteNotice(payload);
      else if (action === 'remove') setNotice({ text: `${member.email} was removed from the team.` });
      else setNotice({ text: extra.status === 'disabled' ? `Access for ${member.email} is turned off.` : `Access for ${member.email} is on again.` });
      setRemoving(null);
    } catch (err) {
      setError(err.message);
      setRemoving(null);
    } finally {
      setBusy('');
    }
  }

  const list = members || [];
  return (
    <Shell
      title="Team access"
      subtitle="Create dashboard and warehouse users, then choose which pages each member can view or edit."
      actions={<button className="btn" type="button" onClick={() => setModal({})}>+ Create user</button>}
    >
      {error ? <p className="error">{error}</p> : null}
      {notice ? (
        <div className="team-notice" role="status">
          <span>{notice.text}</span>
          {notice.link ? (
            <span className="team-link">
              <input readOnly value={notice.link} aria-label="Invite link" onFocus={(event) => event.target.select()} />
              <button className="btn tiny ghost" type="button" onClick={() => { navigator.clipboard?.writeText(notice.link); setNotice({ ...notice, text: 'Invite link copied.' }); }}>Copy link</button>
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="stats report-stats">
        <div className="stat blue"><span>Team members</span><b>{members ? list.length : '—'}</b></div>
        <div className="stat teal"><span>Active</span><b>{members ? list.filter((m) => m.status === 'active').length : '—'}</b></div>
        <div className="stat orange"><span>Waiting for invite</span><b>{members ? list.filter((m) => m.status === 'invited').length : '—'}</b></div>
        <div className="stat pink"><span>Turned off</span><b>{members ? list.filter((m) => m.status === 'disabled').length : '—'}</b></div>
      </div>
      <div className="table-wrap">
        {!members ? <div className="loading">{error ? 'The team could not be loaded.' : 'Loading team…'}</div> : (
          <table className="team-table">
            <thead>
              <tr><th>Member</th><th>Status</th><th>Access</th><th>Last sign in</th><th /></tr>
            </thead>
            <tbody>
              {list.map((member) => (
                <tr key={member.email}>
                  <td>
                    <div className="team-member">
                      {member.photo ? <img src={member.photo} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{(member.name || member.email)[0].toUpperCase()}</span>}
                      <div>
                        <b>{member.name || member.username || member.email}</b>
                        <small>{[member.username, member.email.endsWith('@users.stores.althakeel.com') ? '' : member.email].filter(Boolean).join(' · ')}</small>
                      </div>
                    </div>
                  </td>
                  <td><span className={`team-status ${member.superAdmin ? 'admin' : member.status}`}>{member.superAdmin ? 'Super admin' : STATUS[member.status]}</span></td>
                  <td>
                    <div className="team-access">
                      <b>{member.superAdmin ? 'Everything' : accessSummary(member.permissions)}</b>
                      {member.superAdmin ? null : (
                        <div className="team-chips">
                          {SECTIONS.filter((s) => member.permissions[s.id] !== 'none').map((s) => (
                            <span key={s.id} className={member.permissions[s.id]} title={`${s.label}: ${member.permissions[s.id]}`}>
                              {s.label} · {member.permissions[s.id] === 'edit' ? 'Edit' : 'View'}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="muted">{member.lastLoginAt ? when(member.lastLoginAt) : 'Not yet'}</td>
                  <td>
                    {member.superAdmin ? null : (
                      <div className="team-actions">
                        <button className="btn tiny" type="button" disabled={busy === member.email} onClick={() => setModal({ member })}>Edit access</button>
                        {member.status === 'invited' ? <button className="btn tiny ghost" type="button" disabled={busy === member.email} onClick={() => act('resend', member)}>Resend invite</button> : null}
                        <button className="btn tiny ghost" type="button" disabled={busy === member.email} onClick={() => act('update', member, { status: member.status === 'disabled' ? 'active' : 'disabled' })}>
                          {member.status === 'disabled' ? 'Turn on' : 'Turn off'}
                        </button>
                        <button className="btn tiny ghost" type="button" disabled={busy === member.email} onClick={() => setRemoving(member)}>Remove</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {modal ? (
        <MemberModal
          member={modal.member}
          onClose={() => setModal(null)}
          onDone={(payload, invited) => {
            setMembers(payload.members);
            setError('');
            setModal(null);
            if (invited) createNotice(payload);
            else setNotice({ text: `Access saved for ${payload.member.name || payload.member.email}.` });
          }}
        />
      ) : null}

      {removing ? createPortal(
        <div className="send-overlay" onClick={() => { if (!busy) setRemoving(null); }}>
          <div className="send-card" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
            <p className="send-kicker">Team access</p>
            <h2>Remove {removing.name || removing.email}?</h2>
            <p className="muted">They will no longer be able to open this dashboard.</p>
            <div className="send-actions">
              <button className="btn ghost" type="button" disabled={Boolean(busy)} onClick={() => setRemoving(null)}>Cancel</button>
              <button className="btn danger" type="button" disabled={Boolean(busy)} onClick={() => act('remove', removing)}>{busy ? 'Removing…' : 'Remove'}</button>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </Shell>
  );
}
