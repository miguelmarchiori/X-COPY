// R — servidor (Express + SQLite). Rode com: npm start
const express = require('express');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');

const db = new Database(path.join(__dirname, 'r.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, pass TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS accounts(            -- um usuário pode ter várias contas (perfis)
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  handle TEXT UNIQUE NOT NULL, name TEXT NOT NULL, bio TEXT DEFAULT '', color TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS sessions(            -- cada login = um acesso; vários acessos ao mesmo tempo
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS posts(
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  body TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS likes(
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, PRIMARY KEY(account_id, post_id));
CREATE TABLE IF NOT EXISTS follows(
  follower_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  followed_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, PRIMARY KEY(follower_id, followed_id));
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, from_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  body TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_posts_acc ON posts(account_id);
CREATE INDEX IF NOT EXISTS idx_msg ON messages(from_id, to_id);
`);

const COLORS = ['#E11D48', '#7C3AED', '#2563EB', '#0F766E', '#C2410C', '#A21CAF', '#4D7C0F', '#0369A1'];
const MAX_ACCOUNTS = 5;
const HANDLE = /^[a-z0-9_]{3,15}$/;
const q = (sql) => db.prepare(sql);

const hashPass = (pw) => {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
};
const checkPass = (pw, stored) => {
  const [salt, hash] = stored.split(':');
  const a = Buffer.from(hash, 'hex'), b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const fail = (res, code, error) => res.status(code).json({ error });

function startSession(res, userId, accountId) {
  const token = crypto.randomBytes(32).toString('hex');
  q('INSERT INTO sessions(token,user_id,account_id) VALUES(?,?,?)').run(token, userId, accountId);
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`);
}
function auth(req, res, next) {
  const m = /(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie || '');
  const s = m && q('SELECT * FROM sessions WHERE token=?').get(m[1]);
  if (!s) return fail(res, 401, 'Não autenticado');
  req.s = s;
  req.me = q('SELECT * FROM accounts WHERE id=?').get(s.account_id);
  next();
}
const accountsOf = (userId) =>
  q('SELECT id,handle,name,color FROM accounts WHERE user_id=? ORDER BY id').all(userId);

function listPosts(meId, where = '', params = []) {
  return q(`SELECT p.id,p.body,p.created_at,a.handle,a.name,a.color,
    (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) AS likes,
    EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.account_id=?) AS liked
    FROM posts p JOIN accounts a ON a.id=p.account_id ${where} ORDER BY p.id DESC LIMIT 50`)
    .all(meId, ...params);
}
function createAccount(userId, handle, name) {
  handle = String(handle || '').toLowerCase().replace(/^@/, '');
  name = String(name || '').trim().slice(0, 40);
  if (!HANDLE.test(handle)) throw new Error('Usuário: 3 a 15 letras, números ou _');
  if (!name) throw new Error('Informe um nome');
  if (q('SELECT 1 FROM accounts WHERE handle=?').get(handle)) throw new Error('Esse @usuário já existe');
  const color = COLORS[Math.floor(Math.random() * COLORS.length)];
  return q('INSERT INTO accounts(user_id,handle,name,color) VALUES(?,?,?,?)')
    .run(userId, handle, name, color).lastInsertRowid;
}
const meInfo = (req) => ({ email: q('SELECT email FROM users WHERE id=?').get(req.s.user_id).email,
  accounts: accountsOf(req.s.user_id), active: req.me.id });

const app = express();
app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- autenticação ----------
app.post('/api/auth/register', (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase(), pw = String(req.body.password || '');
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('E-mail inválido');
    if (pw.length < 8) throw new Error('A senha precisa ter 8+ caracteres');
    if (q('SELECT 1 FROM users WHERE email=?').get(email)) throw new Error('E-mail já cadastrado');
    db.transaction(() => {
      const uid = q('INSERT INTO users(email,pass) VALUES(?,?)').run(email, hashPass(pw)).lastInsertRowid;
      startSession(res, uid, createAccount(uid, req.body.handle, req.body.name));
    })();
    res.json({ ok: true });
  } catch (e) { fail(res, 400, e.message); }
});
app.post('/api/auth/login', (req, res) => {
  const u = q('SELECT * FROM users WHERE email=?').get(String(req.body.email || '').trim().toLowerCase());
  if (!u || !checkPass(String(req.body.password || ''), u.pass)) return fail(res, 401, 'E-mail ou senha incorretos');
  startSession(res, u.id, accountsOf(u.id)[0].id);
  res.json({ ok: true });
});
app.post('/api/auth/logout', auth, (req, res) => {
  q('DELETE FROM sessions WHERE token=?').run(req.s.token);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; Max-Age=0');
  res.json({ ok: true });
});

// ---------- contas (multi-conta) ----------
app.get('/api/me', auth, (req, res) => res.json(meInfo(req)));
app.post('/api/accounts', auth, (req, res) => {
  try {
    if (accountsOf(req.s.user_id).length >= MAX_ACCOUNTS) throw new Error(`Limite de ${MAX_ACCOUNTS} contas`);
    const id = createAccount(req.s.user_id, req.body.handle, req.body.name);
    q('UPDATE sessions SET account_id=? WHERE token=?').run(id, req.s.token);
    req.me = { id };
    res.json(meInfo(req));
  } catch (e) { fail(res, 400, e.message); }
});
app.post('/api/accounts/switch', auth, (req, res) => {
  const a = q('SELECT id FROM accounts WHERE id=? AND user_id=?').get(req.body.id, req.s.user_id);
  if (!a) return fail(res, 403, 'Conta inválida');
  q('UPDATE sessions SET account_id=? WHERE token=?').run(a.id, req.s.token);
  req.me = a;
  res.json(meInfo(req));
});
app.patch('/api/accounts/me', auth, (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 40), bio = String(req.body.bio || '').trim().slice(0, 160);
  if (!name) return fail(res, 400, 'Informe um nome');
  q('UPDATE accounts SET name=?,bio=? WHERE id=?').run(name, bio, req.me.id);
  res.json({ ok: true });
});

// ---------- posts ----------
app.get('/api/posts', auth, (req, res) => {
  if (req.query.tab === 'following')
    return res.json(listPosts(req.me.id,
      'WHERE p.account_id IN (SELECT followed_id FROM follows WHERE follower_id=?) OR p.account_id=?',
      [req.me.id, req.me.id]));
  res.json(listPosts(req.me.id));
});
app.post('/api/posts', auth, (req, res) => {
  const body = String(req.body.body || '').trim();
  if (!body || body.length > 280) return fail(res, 400, 'O post deve ter de 1 a 280 caracteres');
  const id = q('INSERT INTO posts(account_id,body) VALUES(?,?)').run(req.me.id, body).lastInsertRowid;
  res.json(listPosts(req.me.id, 'WHERE p.id=?', [id])[0]);
});
app.post('/api/posts/:id/like', auth, (req, res) => {
  const id = +req.params.id;
  if (!q('SELECT 1 FROM posts WHERE id=?').get(id)) return fail(res, 404, 'Post não encontrado');
  const had = q('DELETE FROM likes WHERE account_id=? AND post_id=?').run(req.me.id, id).changes;
  if (!had) q('INSERT INTO likes VALUES(?,?)').run(req.me.id, id);
  res.json({ liked: !had, likes: q('SELECT COUNT(*) n FROM likes WHERE post_id=?').get(id).n });
});

// ---------- busca, perfis, seguir ----------
app.get('/api/search', auth, (req, res) => {
  const t = String(req.query.q || '').trim().replace(/^@/, '');
  if (!t) return res.json({ accounts: [], posts: [] });
  const like = `%${t.replace(/[%_]/g, '')}%`;
  res.json({
    accounts: q('SELECT handle,name,color,bio FROM accounts WHERE handle LIKE ? OR name LIKE ? LIMIT 20').all(like, like),
    posts: listPosts(req.me.id, 'WHERE p.body LIKE ?', [like]),
  });
});
app.get('/api/suggestions', auth, (req, res) => res.json(
  q(`SELECT handle,name,color FROM accounts WHERE id!=? AND user_id!=?
     AND id NOT IN (SELECT followed_id FROM follows WHERE follower_id=?) ORDER BY RANDOM() LIMIT 4`)
    .all(req.me.id, req.s.user_id, req.me.id)));
app.get('/api/profile/:handle', auth, (req, res) => {
  const a = q('SELECT * FROM accounts WHERE handle=?').get(req.params.handle.toLowerCase());
  if (!a) return fail(res, 404, 'Perfil não encontrado');
  const n = (sql) => q(sql).get(a.id).n;
  res.json({
    account: {
      handle: a.handle, name: a.name, bio: a.bio, color: a.color, created_at: a.created_at,
      followers: n('SELECT COUNT(*) n FROM follows WHERE followed_id=?'),
      following: n('SELECT COUNT(*) n FROM follows WHERE follower_id=?'),
      is_me: a.id === req.me.id,
      is_following: !!q('SELECT 1 FROM follows WHERE follower_id=? AND followed_id=?').get(req.me.id, a.id),
    },
    posts: listPosts(req.me.id, 'WHERE p.account_id=?', [a.id]),
  });
});
app.post('/api/follow/:handle', auth, (req, res) => {
  const a = q('SELECT id FROM accounts WHERE handle=?').get(req.params.handle.toLowerCase());
  if (!a || a.id === req.me.id) return fail(res, 400, 'Não é possível seguir esta conta');
  const had = q('DELETE FROM follows WHERE follower_id=? AND followed_id=?').run(req.me.id, a.id).changes;
  if (!had) q('INSERT INTO follows VALUES(?,?)').run(req.me.id, a.id);
  res.json({ following: !had });
});

// ---------- mensagens diretas ----------
app.get('/api/dm', auth, (req, res) => {
  const me = req.me.id;
  res.json(q(`SELECT a.handle,a.name,a.color,m.body,m.created_at FROM messages m
    JOIN accounts a ON a.id=(CASE WHEN m.from_id=@me THEN m.to_id ELSE m.from_id END)
    WHERE m.id IN (SELECT MAX(id) FROM messages WHERE from_id=@me OR to_id=@me
      GROUP BY CASE WHEN from_id=@me THEN to_id ELSE from_id END) ORDER BY m.id DESC`).all({ me }));
});
app.get('/api/dm/:handle', auth, (req, res) => {
  const o = q('SELECT id,handle,name,color FROM accounts WHERE handle=?').get(req.params.handle.toLowerCase());
  if (!o) return fail(res, 404, 'Perfil não encontrado');
  const me = req.me.id;
  res.json({
    with: o,
    messages: q(`SELECT (from_id=?) AS mine, body, created_at FROM messages
      WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY id LIMIT 200`).all(me, me, o.id, o.id, me),
  });
});
app.post('/api/dm/:handle', auth, (req, res) => {
  const o = q('SELECT id FROM accounts WHERE handle=?').get(req.params.handle.toLowerCase());
  const body = String(req.body.body || '').trim();
  if (!o || o.id === req.me.id) return fail(res, 400, 'Destinatário inválido');
  if (!body || body.length > 1000) return fail(res, 400, 'Mensagem inválida');
  q('INSERT INTO messages(from_id,to_id,body) VALUES(?,?,?)').run(req.me.id, o.id, body);
  res.json({ ok: true });
});

app.listen(process.env.PORT || 3000, () => console.log('R rodando em http://localhost:' + (process.env.PORT || 3000)));
