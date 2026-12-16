const express=require('express');
const {Pool}=require('pg');
const crypto=require('crypto');
const path=require('path');
if(!process.env.DATABASE_URL) console.error('DATABASE_URL ausente');
const databaseUrl=process.env.DATABASE_URL?new URL(process.env.DATABASE_URL):null;
if(databaseUrl&&['require','prefer','verify-ca'].includes(databaseUrl.searchParams.get('sslmode'))) databaseUrl.searchParams.set('sslmode','verify-full');
const pool=new Pool({connectionString:databaseUrl?.toString(),max:3,idleTimeoutMillis:10000,connectionTimeoutMillis:5000});
const app=express();app.disable('x-powered-by');const COLORS=['#E11D48','#7C3AED','#2563EB','#0F766E','#C2410C','#A21CAF','#4D7C0F','#0369A1'],MAX=5,HANDLE=/^[a-z0-9_]{3,15}$/;
const q=(s,p=[])=>pool.query(s,p), fail=(r,c,e)=>r.status(c).json({error:e});
const hash=p=>{const s=crypto.randomBytes(16).toString('hex');return s+':'+crypto.scryptSync(p,s,64).toString('hex')};
const check=(p,v)=>{try{const [s,h]=v.split(':');const a=Buffer.from(h,'hex'),b=crypto.scryptSync(p,s,64);return a.length===b.length&&crypto.timingSafeEqual(a,b)}catch{return false}};

const TOTP_ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buffer){
  let bits=0,value=0,out='';
  for(const byte of buffer){value=(value<<8)|byte;bits+=8;while(bits>=5){out+=TOTP_ALPHABET[(value>>>(bits-5))&31];bits-=5;}value&=(1<<bits)-1;}
  if(bits)out+=TOTP_ALPHABET[(value<<(5-bits))&31];
  return out;
}
function base32Decode(input){
  let bits=0,value=0,out=[];
  for(const char of String(input||'').toUpperCase().replace(/=+$/,'')){
    const index=TOTP_ALPHABET.indexOf(char);if(index<0)throw Error('Segredo TOTP inválido');
    value=(value<<5)|index;bits+=5;
    if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;value&=(1<<bits)-1;}
  }
  return Buffer.from(out);
}
function totpAt(secret,time){
  const key=base32Decode(secret),counter=Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time/30000)));
  const digest=crypto.createHmac('sha1',key).update(counter).digest(),offset=digest[digest.length-1]&15;
  const binary=((digest[offset]&127)<<24)|(digest[offset+1]<<16)|(digest[offset+2]<<8)|digest[offset+3];
  return String(binary%1000000).padStart(6,'0');
}
function totpEncryptionKey(){
  const configured=String(process.env.R_TOTP_ENCRYPTION_KEY||'').trim();
  if(!configured)return null;
  return crypto.createHash('sha256').update(configured).digest();
}
function encryptTotpSecret(secret){
  if(String(secret||'').startsWith('enc:v1:'))return secret;
  const key=totpEncryptionKey();
  if(!key)throw Error('R_TOTP_ENCRYPTION_KEY não configurada');
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const encrypted=Buffer.concat([cipher.update(String(secret),'utf8'),cipher.final()]);
  return 'enc:v1:'+iv.toString('hex')+':'+cipher.getAuthTag().toString('hex')+':'+encrypted.toString('hex');
}
function decryptTotpSecret(value){
  const stored=String(value||'');
  if(!stored.startsWith('enc:v1:'))return stored; // compatibilidade temporária com segredos legados
  const key=totpEncryptionKey();
  if(!key)throw Error('Configure R_TOTP_ENCRYPTION_KEY para validar a autenticação 2FA');
  const parts=stored.split(':');
  if(parts.length!==5)throw Error('Segredo TOTP armazenado inválido');
  const iv=Buffer.from(parts[2],'hex'),tag=Buffer.from(parts[3],'hex'),data=Buffer.from(parts[4],'hex');
  const decipher=crypto.createDecipheriv('aes-256-gcm',key,iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data),decipher.final()]).toString('utf8');
}
function verifyTotp(secret,code){
  try{
    const actual=decryptTotpSecret(secret);
    const value=String(code||'').replace(/\s/g,'');
    if(!/^\d{6}$/.test(value))return false;
    const input=Buffer.from(value);
    for(const window of [-1,0,1]){
      const expected=Buffer.from(totpAt(actual,Date.now()+window*30000));
      if(crypto.timingSafeEqual(input,expected))return true;
    }
    return false;
  }catch{return false}
}

const init=(async()=>{const client=await pool.connect();try{await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(78451239)');const ddl=[
'CREATE TABLE IF NOT EXISTS users(id BIGSERIAL PRIMARY KEY,email TEXT UNIQUE NOT NULL,pass TEXT NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW())',
'CREATE TABLE IF NOT EXISTS password_resets(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,token_hash TEXT NOT NULL UNIQUE,expires_at TIMESTAMPTZ NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),used_at TIMESTAMPTZ)',
'CREATE INDEX IF NOT EXISTS idx_password_resets_user_created ON password_resets(user_id,created_at DESC)',
'ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT',
'ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_pending_secret TEXT',
'ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT false',
'CREATE TABLE IF NOT EXISTS accounts(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,handle TEXT UNIQUE NOT NULL,name TEXT NOT NULL,bio TEXT DEFAULT \'\',color TEXT NOT NULL,avatar_url TEXT,banner_url TEXT,created_at TIMESTAMPTZ DEFAULT NOW())',
'ALTER TABLE accounts ADD COLUMN IF NOT EXISTS avatar_url TEXT',
'ALTER TABLE accounts ADD COLUMN IF NOT EXISTS banner_url TEXT',
'CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW())',
'CREATE TABLE IF NOT EXISTS posts(id BIGSERIAL PRIMARY KEY,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,body TEXT NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW())',
'ALTER TABLE posts ADD COLUMN IF NOT EXISTS image_url TEXT',
'CREATE TABLE IF NOT EXISTS likes(account_id BIGINT REFERENCES accounts(id) ON DELETE CASCADE,post_id BIGINT REFERENCES posts(id) ON DELETE CASCADE,PRIMARY KEY(account_id,post_id))',
'CREATE TABLE IF NOT EXISTS comments(id BIGSERIAL PRIMARY KEY,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,body TEXT NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW())',
'ALTER TABLE comments ADD COLUMN IF NOT EXISTS parent_comment_id BIGINT REFERENCES comments(id) ON DELETE CASCADE',
'CREATE TABLE IF NOT EXISTS comment_likes(comment_id BIGINT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(comment_id,account_id))',
'CREATE TABLE IF NOT EXISTS comment_reposts(comment_id BIGINT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(comment_id,account_id))',
'CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(post_id,parent_comment_id,id)',
'CREATE INDEX IF NOT EXISTS idx_comment_likes_comment ON comment_likes(comment_id)',
'CREATE INDEX IF NOT EXISTS idx_comment_reposts_comment ON comment_reposts(comment_id)',
'CREATE TABLE IF NOT EXISTS reposts(account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(account_id,post_id))',
'CREATE TABLE IF NOT EXISTS bookmarks(account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(account_id,post_id))',
`CREATE TABLE IF NOT EXISTS notifications(id BIGSERIAL PRIMARY KEY,recipient_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,actor_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,type TEXT NOT NULL CHECK(type IN ('like','repost','comment','follow','mention')),post_id BIGINT REFERENCES posts(id) ON DELETE CASCADE,comment_id BIGINT REFERENCES comments(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW(),read_at TIMESTAMPTZ)`,
'ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check',`ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK(type IN ('like','repost','comment','follow','mention'))`,
'CREATE TABLE IF NOT EXISTS follows(follower_id BIGINT REFERENCES accounts(id) ON DELETE CASCADE,followed_id BIGINT REFERENCES accounts(id) ON DELETE CASCADE,PRIMARY KEY(follower_id,followed_id))',
'CREATE TABLE IF NOT EXISTS messages(id BIGSERIAL PRIMARY KEY,from_id BIGINT REFERENCES accounts(id) ON DELETE CASCADE,to_id BIGINT REFERENCES accounts(id) ON DELETE CASCADE,body TEXT NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW())',
'CREATE INDEX IF NOT EXISTS idx_posts_acc ON posts(account_id)','CREATE INDEX IF NOT EXISTS idx_posts_account_id_desc ON posts(account_id,id DESC)','CREATE INDEX IF NOT EXISTS idx_posts_created_id ON posts(created_at DESC,id DESC)','CREATE INDEX IF NOT EXISTS idx_likes_post ON likes(post_id)','CREATE INDEX IF NOT EXISTS idx_likes_post_account ON likes(post_id,account_id)','CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id,id)','CREATE INDEX IF NOT EXISTS idx_reposts_post ON reposts(post_id)','CREATE INDEX IF NOT EXISTS idx_reposts_created ON reposts(created_at DESC,post_id DESC,account_id DESC)','CREATE INDEX IF NOT EXISTS idx_reposts_post_account ON reposts(post_id,account_id)','CREATE INDEX IF NOT EXISTS idx_bookmarks_post ON bookmarks(post_id)','CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id,id DESC)','CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(recipient_id) WHERE read_at IS NULL','CREATE INDEX IF NOT EXISTS idx_follows_followed ON follows(followed_id)','CREATE INDEX IF NOT EXISTS idx_messages_to ON messages(to_id,id DESC)','CREATE TABLE IF NOT EXISTS polls(id BIGSERIAL PRIMARY KEY,post_id BIGINT NOT NULL UNIQUE REFERENCES posts(id) ON DELETE CASCADE,expires_at TIMESTAMPTZ,created_at TIMESTAMPTZ DEFAULT NOW())','CREATE TABLE IF NOT EXISTS poll_options(id BIGSERIAL PRIMARY KEY,poll_id BIGINT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,label TEXT NOT NULL,position INT NOT NULL,UNIQUE(poll_id,position))','CREATE TABLE IF NOT EXISTS poll_votes(poll_id BIGINT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,option_id BIGINT NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(poll_id,account_id))','CREATE TABLE IF NOT EXISTS drafts(id BIGSERIAL PRIMARY KEY,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,body TEXT NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW(),updated_at TIMESTAMPTZ DEFAULT NOW())','CREATE TABLE IF NOT EXISTS scheduled_posts(id BIGSERIAL PRIMARY KEY,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,body TEXT NOT NULL,image_url TEXT,publish_at TIMESTAMPTZ NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW())','CREATE INDEX IF NOT EXISTS idx_scheduled_due ON scheduled_posts(publish_at,id)','CREATE TABLE IF NOT EXISTS pinned_posts(account_id BIGINT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW())','CREATE TABLE IF NOT EXISTS account_relations(account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,target_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN (\'block\',\'mute\')),created_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(account_id,target_id,kind),CHECK(account_id<>target_id))','CREATE INDEX IF NOT EXISTS idx_relations_target ON account_relations(target_id,kind)','CREATE TABLE IF NOT EXISTS user_lists(id BIGSERIAL PRIMARY KEY,owner_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,name TEXT NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW())','CREATE TABLE IF NOT EXISTS list_members(list_id BIGINT NOT NULL REFERENCES user_lists(id) ON DELETE CASCADE,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(list_id,account_id))','CREATE TABLE IF NOT EXISTS reports(id BIGSERIAL PRIMARY KEY,reporter_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,target_kind TEXT NOT NULL,target_id BIGINT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL DEFAULT \'open\',created_at TIMESTAMPTZ DEFAULT NOW(),UNIQUE(reporter_id,target_kind,target_id,reason))','CREATE TABLE IF NOT EXISTS account_settings(account_id BIGINT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,is_private BOOLEAN NOT NULL DEFAULT false,theme TEXT NOT NULL DEFAULT \'dark\',font TEXT NOT NULL DEFAULT \'default\',show_sensitive BOOLEAN NOT NULL DEFAULT false)','ALTER TABLE accounts ADD COLUMN IF NOT EXISTS location TEXT',"ALTER TABLE posts ADD COLUMN IF NOT EXISTS image_urls TEXT[] NOT NULL DEFAULT '{}'",'ALTER TABLE posts ADD COLUMN IF NOT EXISTS location TEXT','ALTER TABLE posts ADD COLUMN IF NOT EXISTS is_sensitive BOOLEAN NOT NULL DEFAULT false','ALTER TABLE posts ADD COLUMN IF NOT EXISTS video_url TEXT','ALTER TABLE accounts ADD COLUMN IF NOT EXISTS website TEXT','ALTER TABLE accounts ADD COLUMN IF NOT EXISTS birth_date DATE','ALTER TABLE accounts ADD COLUMN IF NOT EXISTS profile_theme TEXT','ALTER TABLE accounts ADD COLUMN IF NOT EXISTS verified BOOLEAN NOT NULL DEFAULT false','CREATE TABLE IF NOT EXISTS profile_history(id BIGSERIAL PRIMARY KEY,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,field TEXT NOT NULL,old_value TEXT,new_value TEXT,created_at TIMESTAMPTZ DEFAULT NOW())','CREATE INDEX IF NOT EXISTS idx_profile_history_account ON profile_history(account_id,created_at DESC)','CREATE TABLE IF NOT EXISTS follow_requests(id BIGSERIAL PRIMARY KEY,requester_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,target_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,status TEXT NOT NULL DEFAULT \'pending\' CHECK(status IN (\'pending\',\'accepted\',\'rejected\')),created_at TIMESTAMPTZ DEFAULT NOW(),updated_at TIMESTAMPTZ DEFAULT NOW(),UNIQUE(requester_id,target_id),CHECK(requester_id<>target_id))','CREATE INDEX IF NOT EXISTS idx_follow_requests_target ON follow_requests(target_id,status,created_at DESC)','ALTER TABLE messages ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ','ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ','ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_id BIGINT REFERENCES messages(id) ON DELETE SET NULL','ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachment_url TEXT','ALTER TABLE messages ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()','CREATE INDEX IF NOT EXISTS idx_messages_from_to_updated ON messages(from_id,to_id,updated_at,id)','CREATE INDEX IF NOT EXISTS idx_messages_to_from_updated ON messages(to_id,from_id,updated_at,id)','ALTER TABLE accounts ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ','CREATE TABLE IF NOT EXISTS message_reactions(message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,emoji TEXT NOT NULL CHECK(emoji IN (\'👍\',\'❤️\',\'😂\',\'😮\',\'😢\',\'🔥\')),created_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(message_id,account_id))','CREATE TABLE IF NOT EXISTS muted_conversations(account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,other_account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(account_id,other_account_id),CHECK(account_id<>other_account_id))','CREATE TABLE IF NOT EXISTS group_conversations(id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,owner_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW())','CREATE TABLE IF NOT EXISTS communities(id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,slug TEXT NOT NULL UNIQUE,description TEXT NOT NULL DEFAULT \'\',owner_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW())','CREATE TABLE IF NOT EXISTS community_members(community_id BIGINT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,role TEXT NOT NULL DEFAULT \'member\' CHECK(role IN (\'owner\',\'member\')),joined_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(community_id,account_id))','CREATE TABLE IF NOT EXISTS community_posts(community_id BIGINT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,post_id BIGINT NOT NULL UNIQUE REFERENCES posts(id) ON DELETE CASCADE,created_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(community_id,post_id))','CREATE TABLE IF NOT EXISTS group_members(group_id BIGINT NOT NULL REFERENCES group_conversations(id) ON DELETE CASCADE,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,role TEXT NOT NULL DEFAULT \'member\' CHECK(role IN (\'owner\',\'member\')),joined_at TIMESTAMPTZ DEFAULT NOW(),last_read_at TIMESTAMPTZ,PRIMARY KEY(group_id,account_id))','CREATE TABLE IF NOT EXISTS group_messages(id BIGSERIAL PRIMARY KEY,group_id BIGINT NOT NULL REFERENCES group_conversations(id) ON DELETE CASCADE,sender_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,body TEXT NOT NULL DEFAULT \'\',attachment_url TEXT,created_at TIMESTAMPTZ DEFAULT NOW(),deleted_at TIMESTAMPTZ,reply_to_id BIGINT REFERENCES group_messages(id) ON DELETE SET NULL)','ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()','CREATE INDEX IF NOT EXISTS idx_group_members_account_group ON group_members(account_id,group_id)','CREATE INDEX IF NOT EXISTS idx_group_messages_unread ON group_messages(group_id,created_at)','CREATE INDEX IF NOT EXISTS idx_group_messages_updated ON group_messages(group_id,updated_at,id)','CREATE TABLE IF NOT EXISTS group_message_reactions(message_id BIGINT NOT NULL REFERENCES group_messages(id) ON DELETE CASCADE,account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,emoji TEXT NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW(),PRIMARY KEY(message_id,account_id))','CREATE INDEX IF NOT EXISTS idx_group_messages_page ON group_messages(group_id,id DESC)','CREATE INDEX IF NOT EXISTS idx_msg ON messages(from_id,to_id)','CREATE INDEX IF NOT EXISTS idx_messages_from_to_id_desc ON messages(from_id,to_id,id DESC)','CREATE INDEX IF NOT EXISTS idx_messages_to_from_id_desc ON messages(to_id,from_id,id DESC)','CREATE INDEX IF NOT EXISTS idx_messages_unread_to_from ON messages(to_id,from_id,id) WHERE read_at IS NULL'
];await client.query(ddl.join(';'));
if(process.env.R_TOTP_ENCRYPTION_KEY){
  const legacy=await client.query("SELECT id,totp_secret,totp_pending_secret FROM users WHERE (totp_secret IS NOT NULL AND totp_secret NOT LIKE 'enc:v1:%') OR (totp_pending_secret IS NOT NULL AND totp_pending_secret NOT LIKE 'enc:v1:%')");
  for(const row of legacy.rows){
    await client.query('UPDATE users SET totp_secret=$1,totp_pending_secret=$2 WHERE id=$3',[row.totp_secret?encryptTotpSecret(row.totp_secret):null,row.totp_pending_secret?encryptTotpSecret(row.totp_pending_secret):null,row.id]);
  }
}
const legacySessions=await client.query("SELECT token FROM sessions WHERE token !~ '^sha256:[0-9a-f]{64}$'");
for(const row of legacySessions.rows){
  const digest='sha256:'+crypto.createHash('sha256').update(row.token).digest('hex');
  await client.query('UPDATE sessions SET token=$1 WHERE token=$2',[digest,row.token]);
}
await client.query('COMMIT');
}catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}})();
app.use((req,res,next)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-src https://www.youtube.com https://player.vimeo.com; frame-ancestors 'none'");
  next();
});
app.use(express.json({limit:'6mb'}));
app.use((req,res,next)=>{
  if(!['POST','PUT','PATCH','DELETE'].includes(req.method))return next();
  if(req.headers['sec-fetch-site']==='cross-site')return fail(res,403,'Solicitação entre sites bloqueada');
  const origin=req.headers.origin;
  if(!origin)return next();
  try{
    const originHost=new URL(origin).host;
    const allowed=[req.headers.host,req.headers['x-forwarded-host']].filter(Boolean);
    if(!allowed.includes(originHost))return fail(res,403,'Origem da solicitação não permitida');
    next();
  }catch{return fail(res,403,'Origem da solicitação inválida');}
});
app.use(async(req,res,next)=>{try{await init;next()}catch(e){console.error(e);fail(res,503,'Banco de dados indisponível')}});
app.use(express.static(path.join(__dirname,'public'),{maxAge:'5m',etag:true}));
const accounts=async uid=>(await q('SELECT id,handle,name,color,avatar_url,banner_url FROM accounts WHERE user_id=$1 ORDER BY id',[uid])).rows;
async function makeAccount(uid,h,n,client=pool){h=String(h||'').toLowerCase().replace(/^@/,'');n=String(n||'').trim().slice(0,40);if(!HANDLE.test(h))throw Error('Usuário: 3 a 15 letras, números ou _');if(!n)throw Error('Informe um nome');if((await client.query('SELECT 1 FROM accounts WHERE handle=$1',[h])).rowCount)throw Error('Esse @usuário já existe');return (await client.query('INSERT INTO accounts(user_id,handle,name,color) VALUES($1,$2,$3,$4) RETURNING id',[uid,h,n,COLORS[Math.floor(Math.random()*COLORS.length)]])).rows[0].id}
const hashSessionToken=token=>'sha256:'+crypto.createHash('sha256').update(String(token)).digest('hex');
async function auth(req,res,next){
  try{
    const m=/(?:^|; )sid=([a-f0-9]{64})/.exec(req.headers.cookie||'');
    if(!m)return fail(res,401,'Não autenticado');
    const raw=m[1],hashed=hashSessionToken(raw);
    const row=(await q("SELECT s.token,s.user_id,s.account_id,s.created_at AS session_created_at,a.* FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token IN ($1,$2) AND s.created_at>NOW()-INTERVAL '30 days'",[hashed,raw])).rows[0];
    if(!row)return fail(res,401,'Não autenticado');
    if(row.token===raw){
      await q('UPDATE sessions SET token=$1 WHERE token=$2',[hashed,raw]);
      row.token=hashed;
    }
    const {token,user_id,account_id,session_created_at,...account}=row;
    req.s={token,user_id,account_id,created_at:session_created_at};
    req.me=account;
    next();
  }catch(e){next(e)}
}
async function posts(me,where='',params=[]){return (await q('SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,p.created_at,a.handle,a.name,a.color,a.avatar_url,(SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) likes,EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.account_id=$1) liked,(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) comments,(SELECT COUNT(*) FROM reposts r WHERE r.post_id=p.id) reposts,EXISTS(SELECT 1 FROM reposts r WHERE r.post_id=p.id AND r.account_id=$1) reposted FROM posts p JOIN accounts a ON a.id=p.account_id '+where+' ORDER BY p.id DESC LIMIT 50',[me,...params])).rows}
async function profilePosts(accountId,viewerId){return (await q(`WITH page AS (SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,p.created_at,p.account_id FROM posts p WHERE p.account_id=$1 ORDER BY p.id DESC LIMIT 24),lc AS (SELECT l.post_id,COUNT(*)::bigint likes,BOOL_OR(l.account_id=$2) liked FROM likes l JOIN page p ON p.id=l.post_id GROUP BY l.post_id),cc AS (SELECT c.post_id,COUNT(*)::bigint comments FROM comments c JOIN page p ON p.id=c.post_id GROUP BY c.post_id),rc AS (SELECT r.post_id,COUNT(*)::bigint reposts,BOOL_OR(r.account_id=$2) reposted FROM reposts r JOIN page p ON p.id=r.post_id GROUP BY r.post_id) SELECT p.id,p.body,p.has_poll,p.has_image,p.created_at,a.handle,a.name,a.color,a.avatar_url,COALESCE(l.likes,0) likes,COALESCE(l.liked,false) liked,COALESCE(c.comments,0) comments,COALESCE(r.reposts,0) reposts,COALESCE(r.reposted,false) reposted FROM page p JOIN accounts a ON a.id=p.account_id LEFT JOIN lc l ON l.post_id=p.id LEFT JOIN cc c ON c.post_id=p.id LEFT JOIN rc r ON r.post_id=p.id ORDER BY p.id DESC`,[accountId,viewerId])).rows}
async function notify(recipientId,actorId,type,postId=null,commentId=null){if(!recipientId||String(recipientId)===String(actorId))return;await q('INSERT INTO notifications(recipient_id,actor_id,type,post_id,comment_id) VALUES($1,$2,$3,$4,$5)',[recipientId,actorId,type,postId,commentId])}
async function notifyMentions(body,actorId,postId,commentId=null,skipId=null){
  const handles=[...new Set([...String(body||'').matchAll(/(^|[^A-Za-z0-9_])@([a-z0-9_]{3,15})(?![a-z0-9_])/gi)].map(match=>match[2].toLowerCase()))];
  if(!handles.length)return;
  await q(`INSERT INTO notifications(recipient_id,actor_id,type,post_id,comment_id)
    SELECT a.id,$2,'mention',$3,$4 FROM accounts a
    WHERE a.handle=ANY($1::text[]) AND a.id<>$2 AND ($5::bigint IS NULL OR a.id<>$5)`,[handles,actorId,postId,commentId,skipId]);
}
async function profilePostsByHandle(handle,viewerId){
  return (await q(`
    WITH owner AS (SELECT a.id FROM accounts a WHERE a.handle=$1 AND (a.id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=a.id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=a.id))),
    page AS (SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,p.created_at,p.account_id FROM posts p JOIN owner o ON o.id=p.account_id ORDER BY p.id DESC LIMIT 24),
    lc AS (SELECT l.post_id,COUNT(*)::bigint likes,BOOL_OR(l.account_id=$2) liked FROM likes l JOIN page p ON p.id=l.post_id GROUP BY l.post_id),
    cc AS (SELECT c.post_id,COUNT(*)::bigint comments FROM comments c JOIN page p ON p.id=c.post_id GROUP BY c.post_id),
    rc AS (SELECT r.post_id,COUNT(*)::bigint reposts,BOOL_OR(r.account_id=$2) reposted FROM reposts r JOIN page p ON p.id=r.post_id GROUP BY r.post_id)
    SELECT p.id,p.body,p.has_poll,p.has_image,p.created_at,a.handle,a.name,a.color,a.avatar_url,
      COALESCE(l.likes,0) likes,COALESCE(l.liked,false) liked,
      COALESCE(c.comments,0) comments,COALESCE(r.reposts,0) reposts,COALESCE(r.reposted,false) reposted
    FROM page p JOIN accounts a ON a.id=p.account_id
    LEFT JOIN lc l ON l.post_id=p.id LEFT JOIN cc c ON c.post_id=p.id LEFT JOIN rc r ON r.post_id=p.id
    ORDER BY p.id DESC
  `,[handle,viewerId])).rows;
}
async function info(req){const [u,a]=await Promise.all([q('SELECT email FROM users WHERE id=$1',[req.s.user_id]),accounts(req.s.user_id)]);if(!u.rows[0])throw Error('Conta de acesso não encontrada');const adminEmail=String(process.env.R_ADMIN_EMAIL||'').trim().toLowerCase();return {email:u.rows[0].email,isAdmin:!!adminEmail&&u.rows[0].email.toLowerCase()===adminEmail,accounts:a,active:req.me.id}}
async function session(res,uid,aid){const t=crypto.randomBytes(32).toString('hex');await q('INSERT INTO sessions(token,user_id,account_id) VALUES($1,$2,$3)',[hashSessionToken(t),uid,aid]);res.setHeader('Set-Cookie','sid='+t+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000'+(process.env.NODE_ENV==='production'?'; Secure':''))}
app.post('/api/auth/register',async(req,res)=>{const c=await pool.connect();try{const email=String(req.body.email||'').trim().toLowerCase(),pw=String(req.body.password||'');if(!/^\S+@\S+\.\S+$/.test(email))throw Error('E-mail inválido');if(pw.length<8||pw.length>128)throw Error('A senha precisa ter entre 8 e 128 caracteres');await c.query('BEGIN');if((await c.query('SELECT 1 FROM users WHERE email=$1',[email])).rowCount)throw Error('E-mail já cadastrado');const uid=(await c.query('INSERT INTO users(email,pass) VALUES($1,$2) RETURNING id',[email,hash(pw)])).rows[0].id;const aid=await makeAccount(uid,req.body.handle,req.body.name,c);const t=crypto.randomBytes(32).toString('hex');await c.query('INSERT INTO sessions(token,user_id,account_id) VALUES($1,$2,$3)',[hashSessionToken(t),uid,aid]);await c.query('COMMIT');res.setHeader('Set-Cookie','sid='+t+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000'+(process.env.NODE_ENV==='production'?'; Secure':''));res.json({ok:true})}catch(e){await c.query('ROLLBACK').catch(()=>{});fail(res,400,e.message)}finally{c.release()}});
app.post('/api/auth/login',async(req,res)=>{
  try{
    const u=(await q('SELECT * FROM users WHERE email=$1',[String(req.body.email||'').trim().toLowerCase()])).rows[0];
    if(!u||!check(String(req.body.password||''),u.pass))return fail(res,401,'E-mail ou senha incorretos');
    if(u.totp_enabled&&!String(req.body.totp_code||'').trim())return res.json({requires_2fa:true});
    if(u.totp_enabled&&!verifyTotp(u.totp_secret,req.body.totp_code))return fail(res,401,'Código de autenticação inválido');
    const a=await accounts(u.id);if(!a.length)return fail(res,401,'Login sem perfil');
    await session(res,u.id,a[0].id);res.json({ok:true});
  }catch(e){console.error('Falha no login:',e);fail(res,500,'Não foi possível entrar. Tente novamente.')}
});
app.post('/api/auth/forgot-password',async(req,res)=>{
  res.set('Cache-Control','no-store');
  const email=String(req.body.email||'').trim().toLowerCase();
  if(!/^\S+@\S+\.\S+$/.test(email))return fail(res,400,'Informe um e-mail válido');
  const generic={ok:true,message:'Se houver uma conta com esse e-mail, enviaremos um link para redefinir a senha.'};
  try{
    const user=(await q('SELECT id FROM users WHERE email=$1',[email])).rows[0];
    if(!user)return res.json(generic);
    const recent=await q("SELECT 1 FROM password_resets WHERE user_id=$1 AND created_at>NOW()-INTERVAL '2 minutes' LIMIT 1",[user.id]);
    if(recent.rowCount)return res.json(generic);
    const token=crypto.randomBytes(32).toString('hex');
    const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
    await q("DELETE FROM password_resets WHERE user_id=$1 OR expires_at<NOW() OR used_at IS NOT NULL",[user.id]);
    await q("INSERT INTO password_resets(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 minutes')",[user.id,tokenHash]);
    const apiKey=String(process.env.RESEND_API_KEY||'');
    const from=String(process.env.R_EMAIL_FROM||'');
    const appUrlRaw=String(process.env.R_APP_URL||'');
    const appUrl=appUrlRaw.endsWith('/')?appUrlRaw.slice(0,-1):appUrlRaw;
    if(!apiKey||!from||!appUrl){
      await q('DELETE FROM password_resets WHERE token_hash=$1',[tokenHash]);
      console.error('Redefinição de senha: configure RESEND_API_KEY, R_EMAIL_FROM e R_APP_URL.');
      return fail(res,503,'O envio de e-mails ainda não está configurado. Tente novamente mais tarde.');
    }
    const link=appUrl+'/?reset='+token;
    const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({from,to:[email],subject:'Redefinição de senha do R',html:'<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#17202a"><h2>Redefinir senha</h2><p>Recebemos uma solicitação para redefinir a senha da sua conta no R.</p><p><a href="'+link+'" style="display:inline-block;background:#1d9bf0;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">Criar nova senha</a></p><p>O link expira em 30 minutos e só pode ser usado uma vez. Se você não solicitou isso, ignore este e-mail.</p></div>'})});
    if(!response.ok){
      const detail=await response.text().catch(()=> '');
      console.error('Falha no provedor de e-mail:',response.status,detail.slice(0,500));
      await q('DELETE FROM password_resets WHERE token_hash=$1',[tokenHash]);
      return fail(res,502,'Não foi possível enviar o e-mail agora. Tente novamente mais tarde.');
    }
    res.json(generic);
  }catch(error){console.error('Falha na solicitação de redefinição:',error);fail(res,500,'Não foi possível processar a solicitação.')}
});
app.post('/api/admin/password-reset',auth,async(req,res)=>{
  res.set('Cache-Control','no-store');
  try{
    const adminEmail=String(process.env.R_ADMIN_EMAIL||'').trim().toLowerCase();
    if(!adminEmail)return fail(res,503,'A redefinição administrativa ainda não foi configurada.');
    const admin=(await q('SELECT email FROM users WHERE id=$1',[req.s.user_id])).rows[0];
    if(!admin||admin.email.toLowerCase()!==adminEmail)return fail(res,403,'Acesso restrito ao administrador.');
    const email=String(req.body.email||'').trim().toLowerCase();
    if(!/^\S+@\S+\.\S+$/.test(email))return fail(res,400,'Informe um e-mail válido.');
    const target=(await q('SELECT id FROM users WHERE email=$1',[email])).rows[0];
    if(!target)return fail(res,404,'Não existe uma conta com esse e-mail.');
    if(target.id===req.s.user_id)return fail(res,400,'Use a opção Alterar senha para sua própria conta.');
    const token=crypto.randomBytes(32).toString('hex');
    const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
    await q("DELETE FROM password_resets WHERE user_id=$1 OR expires_at<NOW() OR used_at IS NOT NULL",[target.id]);
    await q("INSERT INTO password_resets(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 minutes')",[target.id,tokenHash]);
    const base=String(process.env.R_APP_URL||'').trim().replace(/\/$/,'');
    if(!base){await q('DELETE FROM password_resets WHERE token_hash=$1',[tokenHash]);return fail(res,503,'R_APP_URL não está configurada.');}
    res.json({ok:true,email,resetUrl:base+'/?reset='+token,expiresInMinutes:30});
  }catch(error){console.error('Falha na redefinição administrativa:',error);fail(res,500,'Não foi possível gerar o link.');}
});
app.post('/api/auth/reset-password',async(req,res)=>{
  res.set('Cache-Control','no-store');
  const token=String(req.body.token||''),password=String(req.body.newPassword||'');
  if(!/^[a-f0-9]{64}$/.test(token))return fail(res,400,'Link inválido ou expirado. Solicite outro e-mail.');
  if(password.length<8||password.length>128)return fail(res,400,'A nova senha precisa ter entre 8 e 128 caracteres.');
  const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const reset=(await client.query("SELECT id,user_id FROM password_resets WHERE token_hash=$1 AND used_at IS NULL AND expires_at>NOW() FOR UPDATE",[tokenHash])).rows[0];
    if(!reset){await client.query('ROLLBACK');return fail(res,400,'Link inválido ou expirado. Solicite outro e-mail.');}
    await client.query('UPDATE users SET pass=$1 WHERE id=$2',[hash(password),reset.user_id]);
    await client.query('DELETE FROM sessions WHERE user_id=$1',[reset.user_id]);
    await client.query('UPDATE password_resets SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL',[reset.user_id]);
    await client.query('COMMIT');
    res.json({ok:true,message:'Senha redefinida. Entre com sua nova senha.'});
  }catch(error){await client.query('ROLLBACK').catch(()=>{});console.error('Falha ao redefinir senha:',error);fail(res,500,'Não foi possível redefinir a senha.');}
  finally{client.release();}
});
app.get('/api/auth/2fa/status',auth,async(req,res)=>{
  const user=(await q('SELECT totp_enabled FROM users WHERE id=$1',[req.s.user_id])).rows[0];
  res.set('Cache-Control','private, no-store');res.json({enabled:!!user?.totp_enabled});
});
app.post('/api/auth/2fa/setup',auth,async(req,res)=>{
  if(!totpEncryptionKey())return fail(res,503,'A equipe precisa configurar R_TOTP_ENCRYPTION_KEY antes de ativar o 2FA.');
  const user=(await q('SELECT email,totp_enabled FROM users WHERE id=$1',[req.s.user_id])).rows[0];
  if(!user)return fail(res,404,'Conta não encontrada');
  if(user.totp_enabled)return fail(res,409,'A autenticação em duas etapas já está ativada');
  const secret=base32Encode(crypto.randomBytes(20));
  await q('UPDATE users SET totp_pending_secret=$1 WHERE id=$2',[encryptTotpSecret(secret),req.s.user_id]);
  const label=encodeURIComponent('R:'+user.email);
  const uri='otpauth://totp/'+label+'?secret='+secret+'&issuer=R&algorithm=SHA1&digits=6&period=30';
  res.set('Cache-Control','no-store');res.json({secret,otpauth_url:uri});
});
app.post('/api/auth/2fa/enable',auth,async(req,res)=>{
  const user=(await q('SELECT totp_pending_secret,totp_enabled FROM users WHERE id=$1',[req.s.user_id])).rows[0];
  if(!user?.totp_pending_secret||user.totp_enabled)return fail(res,400,'Inicie a configuração novamente');
  if(!verifyTotp(user.totp_pending_secret,req.body.code))return fail(res,400,'Código inválido. Confira o aplicativo autenticador.');
  await q('UPDATE users SET totp_secret=totp_pending_secret,totp_pending_secret=NULL,totp_enabled=true WHERE id=$1',[req.s.user_id]);
  res.json({ok:true,enabled:true});
});
app.post('/api/auth/2fa/disable',auth,async(req,res)=>{
  const user=(await q('SELECT pass,totp_secret,totp_enabled FROM users WHERE id=$1',[req.s.user_id])).rows[0];
  if(!user?.totp_enabled)return fail(res,400,'A autenticação em duas etapas não está ativada');
  if(!check(String(req.body.password||''),user.pass))return fail(res,401,'Senha incorreta');
  if(!verifyTotp(user.totp_secret,req.body.code))return fail(res,401,'Código de autenticação inválido');
  await q('UPDATE users SET totp_secret=NULL,totp_pending_secret=NULL,totp_enabled=false WHERE id=$1',[req.s.user_id]);
  res.json({ok:true,enabled:false});
});
app.patch('/api/auth/password',auth,async(req,res)=>{const current=String(req.body.currentPassword||''),next=String(req.body.newPassword||''),confirm=String(req.body.confirmPassword||'');if(next.length<8||next.length>128)return fail(res,400,'A nova senha precisa ter entre 8 e 128 caracteres');if(next!==confirm)return fail(res,400,'A confirmação da nova senha não confere');const user=(await q('SELECT pass FROM users WHERE id=$1',[req.s.user_id])).rows[0];if(!user||!check(current,user.pass))return fail(res,401,'A senha atual está incorreta');if(current===next)return fail(res,400,'Escolha uma senha diferente da atual');await q('UPDATE users SET pass=$1 WHERE id=$2',[hash(next),req.s.user_id]);await q('DELETE FROM sessions WHERE user_id=$1 AND token<>$2',[req.s.user_id,req.s.token]);res.json({ok:true})});
app.post('/api/auth/logout',auth,async(req,res)=>{await q('DELETE FROM sessions WHERE token=$1',[req.s.token]);res.setHeader('Set-Cookie','sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'+(process.env.NODE_ENV==='production'?'; Secure':''));res.json({ok:true})});
app.post('/api/account/delete',auth,async(req,res)=>{
  const password=String(req.body.password||'');
  if(!password||password.length>128)return fail(res,400,'Confirme sua senha para excluir a conta');
  const user=(await q('SELECT pass,totp_secret,totp_enabled FROM users WHERE id=$1',[req.s.user_id])).rows[0];
  if(!user||!check(password,user.pass))return fail(res,401,'Senha incorreta');
  if(user.totp_enabled&&!verifyTotp(user.totp_secret,req.body.totp_code))return fail(res,401,'Código de autenticação inválido');
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const removed=await client.query('DELETE FROM users WHERE id=$1 RETURNING id',[req.s.user_id]);
    if(!removed.rowCount){await client.query('ROLLBACK');return fail(res,404,'Conta não encontrada');}
    await client.query('COMMIT');
    res.setHeader('Set-Cookie','sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'+(process.env.NODE_ENV==='production'?'; Secure':''));
    res.set('Cache-Control','no-store');
    res.json({ok:true,message:'Conta e dados associados excluídos.'});
  }catch(e){
    await client.query('ROLLBACK').catch(()=>{});
    console.error('Falha ao excluir conta:',e);
    fail(res,500,'Não foi possível excluir a conta. Tente novamente.');
  }finally{client.release();}
});
app.get('/api/health',async(req,res)=>{await q('SELECT 1');res.json({ok:true,database:'connected'})});
app.get('/api/me',auth,async(req,res)=>res.json(await info(req)));
app.post('/api/accounts',auth,async(req,res)=>{try{if((await accounts(req.s.user_id)).length>=MAX)throw Error('Limite de 5 contas');const id=await makeAccount(req.s.user_id,req.body.handle,req.body.name);await q('UPDATE sessions SET account_id=$1 WHERE token=$2',[id,req.s.token]);req.me.id=id;res.json(await info(req))}catch(e){fail(res,400,e.message)}});
app.post('/api/accounts/switch',auth,async(req,res)=>{const a=(await q('SELECT id FROM accounts WHERE id=$1 AND user_id=$2',[req.body.id,req.s.user_id])).rows[0];if(!a)return fail(res,403,'Conta inválida');await q('UPDATE sessions SET account_id=$1 WHERE token=$2',[a.id,req.s.token]);req.me.id=a.id;res.json(await info(req))});
app.patch('/api/accounts/me',auth,async(req,res)=>{
  const current=(await q('SELECT name,bio,location,website,birth_date,profile_theme FROM accounts WHERE id=$1',[req.me.id])).rows[0];
  if(!current)return fail(res,404,'Conta não encontrada');
  const n=String(req.body.name??current.name).trim().slice(0,40),b=String(req.body.bio??current.bio??'').trim().slice(0,160);
  const location=String(req.body.location??current.location??'').trim().slice(0,60);
  let website=String(req.body.website??current.website??'').trim().slice(0,200);
  const birthDate=String(req.body.birth_date??current.birth_date??'').trim();
  const profileTheme=String(req.body.profile_theme??current.profile_theme??'').trim();
  if(!n)return fail(res,400,'Informe um nome');
  if(website){
    if(!/^https?:\/\//i.test(website))website='https://'+website;
    try{const parsed=new URL(website);if(!['http:','https:'].includes(parsed.protocol)||!parsed.hostname.includes('.'))throw Error();website=parsed.toString();}
    catch{return fail(res,400,'Informe um link válido (ex.: https://exemplo.com)');}
  }else website=null;
  let normalizedBirth=null;
  if(birthDate){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(birthDate))return fail(res,400,'Data de nascimento inválida');
    const date=new Date(birthDate+'T00:00:00Z');
    if(Number.isNaN(date.getTime())||date.toISOString().slice(0,10)!==birthDate||date.getTime()>Date.now())return fail(res,400,'Data de nascimento inválida');
    normalizedBirth=birthDate;
  }
  if(profileTheme&&!/^#[0-9a-fA-F]{6}$/.test(profileTheme))return fail(res,400,'A cor do perfil deve ser hexadecimal (#RRGGBB)');
  const next={name:n,bio:b,location:location||null,website,birth_date:normalizedBirth,profile_theme:profileTheme||null};
  const columns=['name','bio','location','website','profile_theme'];
  for(const field of columns){
    const oldValue=current[field]===null||current[field]===undefined?'':String(current[field]).slice(0,500);
    const newValue=next[field]===null||next[field]===undefined?'':String(next[field]).slice(0,500);
    if(oldValue!==newValue)await q('INSERT INTO profile_history(account_id,field,old_value,new_value) VALUES($1,$2,$3,$4)',[req.me.id,field,oldValue,newValue]);
  }
  await q('UPDATE accounts SET name=$1,bio=$2,location=$3,website=$4,birth_date=$5,profile_theme=$6 WHERE id=$7',[n,b,next.location,next.website,next.birth_date,next.profile_theme,req.me.id]);
  res.json({ok:true});
});
app.patch('/api/accounts/me/media',auth,async(req,res)=>{
  const fields=['avatar','banner'];
  const updates=[];
  const values=[];
  for(const field of fields){
    if(req.body[field]===undefined) continue;
    const value=req.body[field];
    if(value!==null && (typeof value!=='string' || value.length>2800000 || !/^data:image\/(webp|jpeg|png|gif);base64,[A-Za-z0-9+/]+=*$/.test(value))){
      return fail(res,400,'Imagem inválida ou muito grande');
    }
    values.push(value);
    updates.push((field==='avatar'?'avatar_url':'banner_url')+'=$'+values.length);
  }
  if(!updates.length) return fail(res,400,'Nenhuma imagem enviada');
  values.push(req.me.id);
  await q('UPDATE accounts SET '+updates.join(',')+' WHERE id=$'+values.length,values);
  res.json({ok:true});
});
async function feed(me,following=false,before=null,beforeId=null,beforeReposterId=null,limit=24){
  const rows=(await q(`
    WITH posts_page AS (
      SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,p.created_at,p.account_id AS original_account_id,
        0::bigint AS reposter_id,NULL::text AS reposted_by,NULL::text AS reposted_by_name,
        (p.id::text||'-post') AS feed_key
      FROM posts p
      WHERE ($2::boolean=false OR p.account_id=$1
        OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=p.account_id))
        AND (NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR p.account_id=$1 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=p.account_id))
        AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$1 AND ar.target_id=p.account_id AND ar.kind IN ('block','mute'))
        AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=p.account_id AND ar.target_id=$1 AND ar.kind='block')
        AND ($3::timestamptz IS NULL OR (p.created_at,p.id,0::bigint)<($3::timestamptz,$4::bigint,$5::bigint))
      ORDER BY p.created_at DESC,p.id DESC
      LIMIT $6
    ),
    reposts_page AS (
      SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,r.created_at,p.account_id AS original_account_id,
        r.account_id AS reposter_id,ra.handle AS reposted_by,ra.name AS reposted_by_name,
        (p.id::text||'-repost-'||r.account_id::text) AS feed_key
      FROM reposts r
      JOIN posts p ON p.id=r.post_id
      JOIN accounts ra ON ra.id=r.account_id
      WHERE ($2::boolean=false OR p.account_id=$1
        OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=p.account_id)
        OR r.account_id=$1
        OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=r.account_id))
        AND (NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR p.account_id=$1 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=p.account_id))
        AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$1 AND ar.target_id IN (p.account_id,r.account_id) AND ar.kind IN ('block','mute'))
        AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id IN (p.account_id,r.account_id) AND ar.target_id=$1 AND ar.kind='block')
        AND ($3::timestamptz IS NULL OR (r.created_at,p.id,r.account_id)<($3::timestamptz,$4::bigint,$5::bigint))
      ORDER BY r.created_at DESC,p.id DESC,r.account_id DESC
      LIMIT $6
    ),
    page AS (
      SELECT * FROM posts_page
      UNION ALL
      SELECT * FROM reposts_page
      ORDER BY created_at DESC,id DESC,reposter_id DESC
      LIMIT $6
    ),
    target_posts AS (SELECT DISTINCT id FROM page),
    like_counts AS (
      SELECT l.post_id,COUNT(*)::bigint AS likes,BOOL_OR(l.account_id=$1) AS liked
      FROM likes l JOIN target_posts t ON t.id=l.post_id GROUP BY l.post_id
    ),
    comment_counts AS (
      SELECT c.post_id,COUNT(*)::bigint AS comments
      FROM comments c JOIN target_posts t ON t.id=c.post_id GROUP BY c.post_id
    ),
    repost_counts AS (
      SELECT r.post_id,COUNT(*)::bigint AS reposts,BOOL_OR(r.account_id=$1) AS reposted
      FROM reposts r JOIN target_posts t ON t.id=r.post_id GROUP BY r.post_id
    )
    SELECT f.id,f.body,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=f.id) AS has_poll,f.has_image,f.created_at,a.handle,a.name,a.color,a.avatar_url,
      f.original_account_id,f.reposter_id,f.reposted_by,f.reposted_by_name,f.feed_key,
      COALESCE(l.likes,0) AS likes,COALESCE(l.liked,false) AS liked,
      COALESCE(c.comments,0) AS comments,COALESCE(r.reposts,0) AS reposts,
      COALESCE(r.reposted,false) AS reposted
    FROM page f
    JOIN accounts a ON a.id=f.original_account_id
    LEFT JOIN like_counts l ON l.post_id=f.id
    LEFT JOIN comment_counts c ON c.post_id=f.id
    LEFT JOIN repost_counts r ON r.post_id=f.id
    ORDER BY f.created_at DESC,f.id DESC,f.reposter_id DESC
  `,[me,following,before,beforeId,beforeReposterId,limit+1])).rows;
  const hasMore=rows.length>limit;
  const items=rows.slice(0,limit);
  const last=items[items.length-1];
  return {items,nextCursor:hasMore&&last?{before:new Date(last.created_at).toISOString(),id:last.id,reposterId:last.reposter_id}:null};
}
app.get('/api/posts',auth,async(req,res)=>{const rawLimit=Number(req.query.limit)||24,limit=Math.min(40,Math.max(1,rawLimit));const before=req.query.before?new Date(req.query.before):null;const cursorId=String(req.query.beforeId||'');const validCursor=before&&!Number.isNaN(before.getTime())&&/^\d+$/.test(cursorId);const cursor=validCursor?before:null;const beforeId=validCursor?cursorId:null;const beforeReposterId=validCursor&&/^\d+$/.test(String(req.query.beforeReposterId||''))?String(req.query.beforeReposterId):null;res.set('Cache-Control','private, no-store');res.json(await feed(req.me.id,req.query.tab==='following',cursor,beforeId,beforeReposterId,limit))});
app.post('/api/posts',auth,async(req,res)=>{
  const b=String(req.body.body||'').trim(),legacyImage=String(req.body.image||'');
  const images=Array.isArray(req.body.images)?req.body.images:[];
  const location=String(req.body.location||'').trim().slice(0,80),sensitive=req.body.is_sensitive===true;
  let videoUrl=null;
  if(req.body.video_url){
    try{
      const input=new URL(String(req.body.video_url).trim());
      const host=input.hostname.toLowerCase().replace(/^www\./,'');
      const youtubeId=host==='youtu.be'?input.pathname.split('/').filter(Boolean)[0]:host==='youtube.com'||host==='m.youtube.com'?input.searchParams.get('v')||input.pathname.match(/^\/(?:embed|shorts)\/([A-Za-z0-9_-]{11})/)?.[1]:null;
      if(youtubeId&&/^[A-Za-z0-9_-]{11}$/.test(youtubeId)&&(host==='youtu.be'||host==='youtube.com'||host==='m.youtube.com'))videoUrl='https://www.youtube.com/embed/'+youtubeId;
      else if(host==='vimeo.com'&&/^\d{5,12}$/.test(input.pathname.split('/').filter(Boolean)[0]||''))videoUrl='https://player.vimeo.com/video/'+input.pathname.split('/').filter(Boolean)[0];
      else if(host==='player.vimeo.com'&&/^\/video\/\d{5,12}$/.test(input.pathname))videoUrl='https://player.vimeo.com'+input.pathname;
      else return fail(res,400,'Use um link de vídeo válido do YouTube ou Vimeo');
    }catch{return fail(res,400,'Link de vídeo inválido');}
  }
  if(b.length>280)return fail(res,400,'O post deve ter no máximo 280 caracteres');
  if(images.length>4||images.some(image=>typeof image!=='string'||image.length>950000||!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(image)))return fail(res,400,'Use até 4 imagens, cada uma com tamanho otimizado');
  if(legacyImage&&(legacyImage.length>2800000||!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(legacyImage)))return fail(res,400,'Imagem inválida ou muito grande');
  if(!b&&!legacyImage&&!images.length&&!videoUrl)return fail(res,400,'Escreva algo ou escolha uma mídia');
  if(legacyImage&&images.length)return fail(res,400,'Envie imagens por um único método');
  const image=legacyImage||null;
  const id=(await q('INSERT INTO posts(account_id,body,image_url,image_urls,location,is_sensitive,video_url) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',[req.me.id,b,image,images,location||null,sensitive,videoUrl])).rows[0].id;
  await notifyMentions(b,req.me.id,id);
  res.json((await posts(req.me.id,'WHERE p.id=$2',[id]))[0]);
});
app.get('/api/posts/:id/image',auth,async(req,res)=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return fail(res,404,'Imagem não encontrada');const row=(await q('SELECT p.image_url FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];if(!row?.image_url)return fail(res,404,'Imagem não encontrada');const match=/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(row.image_url);if(!match)return fail(res,415,'Formato de imagem inválido');res.set('Content-Type',match[1]);res.set('Cache-Control','private, max-age=300');res.set('X-Content-Type-Options','nosniff');res.send(Buffer.from(match[2],'base64'))});
app.get('/api/posts/:id/images/:index',auth,async(req,res)=>{
  const id=Number(req.params.id),index=Number(req.params.index);
  if(!Number.isSafeInteger(id)||id<1||!Number.isInteger(index)||index<0||index>3)return fail(res,404,'Imagem não encontrada');
  const row=(await q('SELECT p.image_url,p.image_urls FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];
  if(!row)return fail(res,404,'Imagem não encontrada');
  const data=Array.isArray(row.image_urls)&&row.image_urls.length?row.image_urls[index]:(index===0?row.image_url:null);
  if(!data)return fail(res,404,'Imagem não encontrada');
  const match=/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(data);
  if(!match)return fail(res,415,'Formato de imagem inválido');
  res.set('Content-Type',match[1]);res.set('Cache-Control','private, max-age=300');res.set('X-Content-Type-Options','nosniff');res.send(Buffer.from(match[2],'base64'));
});
app.post('/api/posts/:id/like',auth,async(req,res)=>{const id=Number(req.params.id),p=(await q('SELECT account_id FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];if(!p)return fail(res,404,'Post não encontrado');const d=await q('DELETE FROM likes WHERE account_id=$1 AND post_id=$2',[req.me.id,id]);if(!d.rowCount){await q('INSERT INTO likes(account_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.me.id,id]);await notify(p.account_id,req.me.id,'like',id)}res.json({liked:!d.rowCount,likes:Number((await q('SELECT COUNT(*) n FROM likes WHERE post_id=$1',[id])).rows[0].n)})});
app.post('/api/posts/:id/repost',auth,async(req,res)=>{const id=Number(req.params.id),p=(await q('SELECT account_id FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];if(!p)return fail(res,404,'Post não encontrado');const d=await q('DELETE FROM reposts WHERE account_id=$1 AND post_id=$2',[req.me.id,id]);if(!d.rowCount){await q('INSERT INTO reposts(account_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.me.id,id]);await notify(p.account_id,req.me.id,'repost',id)}res.json({reposted:!d.rowCount,reposts:Number((await q('SELECT COUNT(*) n FROM reposts WHERE post_id=$1',[id])).rows[0].n)})});
app.patch('/api/posts/:id',auth,async(req,res)=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return fail(res,404,'Publicação não encontrada');const current=(await q('SELECT account_id,body,image_url,location,is_sensitive,video_url FROM posts WHERE id=$1',[id])).rows[0];if(!current)return fail(res,404,'Publicação não encontrada');if(String(current.account_id)!==String(req.me.id))return fail(res,403,'Você só pode editar suas próprias publicações');const body=req.body.body===undefined?current.body:String(req.body.body||'').trim();const image=req.body.image===undefined?current.image_url:req.body.image;if(body.length>280)return fail(res,400,'O post deve ter no máximo 280 caracteres');if(image!==null&&(typeof image!=='string'||image.length>2800000||!/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(image)))return fail(res,400,'Imagem inválida ou muito grande');if(!body&&!image)return fail(res,400,'A publicação precisa ter texto ou imagem');const location=req.body.location===undefined?current.location:String(req.body.location||'').trim().slice(0,80)||null;const sensitive=req.body.is_sensitive===undefined?current.is_sensitive:req.body.is_sensitive===true;
  let videoUrl=current.video_url;
  if(req.body.video_url!==undefined){
    videoUrl=null;
    if(req.body.video_url){
      try{const input=new URL(String(req.body.video_url).trim()),host=input.hostname.toLowerCase().replace(/^www\./,''),id=host==='youtu.be'?input.pathname.split('/').filter(Boolean)[0]:host==='youtube.com'||host==='m.youtube.com'?input.searchParams.get('v')||input.pathname.match(/^\/(?:embed|shorts)\/([A-Za-z0-9_-]{11})/)?.[1]:null;
        if(id&&/^[A-Za-z0-9_-]{11}$/.test(id)&&(host==='youtu.be'||host==='youtube.com'||host==='m.youtube.com'))videoUrl='https://www.youtube.com/embed/'+id;
        else if(host==='vimeo.com'&&/^\d{5,12}$/.test(input.pathname.split('/').filter(Boolean)[0]||''))videoUrl='https://player.vimeo.com/video/'+input.pathname.split('/').filter(Boolean)[0];
        else if(host==='player.vimeo.com'&&/^\/video\/\d{5,12}$/.test(input.pathname))videoUrl='https://player.vimeo.com'+input.pathname;
        else return fail(res,400,'Use um link de vídeo válido do YouTube ou Vimeo');
      }catch{return fail(res,400,'Link de vídeo inválido');}
    }
  }
  await q('UPDATE posts SET body=$1,image_url=$2,location=$3,is_sensitive=$4,video_url=$5 WHERE id=$6',[body,image,location,sensitive,videoUrl,id]);res.json({ok:true,id,body,has_image:!!image,location,is_sensitive:sensitive,video_url:videoUrl})});
app.delete('/api/posts/:id',auth,async(req,res)=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return fail(res,404,'Publicação não encontrada');const result=await q('DELETE FROM posts WHERE id=$1 AND account_id=$2',[id,req.me.id]);if(!result.rowCount){const exists=(await q('SELECT 1 FROM posts WHERE id=$1',[id])).rowCount;return fail(res,exists?403:404,exists?'Você só pode excluir suas próprias publicações':'Publicação não encontrada')}res.json({ok:true,id})});
app.post('/api/posts/:id/bookmark',auth,async(req,res)=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1||!(await q('SELECT 1 FROM posts WHERE id=$1',[id])).rowCount)return fail(res,404,'Post não encontrado');const d=await q('DELETE FROM bookmarks WHERE account_id=$1 AND post_id=$2',[req.me.id,id]);if(!d.rowCount)await q('INSERT INTO bookmarks(account_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.me.id,id]);res.json({bookmarked:!d.rowCount,bookmarks:Number((await q('SELECT COUNT(*) n FROM bookmarks WHERE post_id=$1',[id])).rows[0].n)})});
app.get('/api/posts/:id',auth,async(req,res)=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return fail(res,404,'Post não encontrado');const row=(await q('SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,p.created_at,a.handle,a.name,a.color,a.avatar_url,(SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) likes,EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.account_id=$2) liked,(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) comments,(SELECT COUNT(*) FROM reposts r WHERE r.post_id=p.id) reposts,EXISTS(SELECT 1 FROM reposts r WHERE r.post_id=p.id AND r.account_id=$2) reposted,(SELECT COUNT(*) FROM bookmarks b WHERE b.post_id=p.id) bookmarks,EXISTS(SELECT 1 FROM bookmarks b WHERE b.post_id=p.id AND b.account_id=$2) bookmarked,(p.account_id=$2) is_mine FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];if(!row)return fail(res,404,'Post não encontrado');res.json(row)});
app.get('/api/posts/:id/comments',auth,async(req,res)=>{
  const id=Number(req.params.id);
  if(!(await q('SELECT 1 FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rowCount)return fail(res,404,'Post não encontrado');
  const order=req.query.sort==='recent'?'DESC':'ASC';
  const rows=await q(`SELECT c.id,c.parent_comment_id,c.body,c.created_at,a.id AS account_id,a.handle,a.name,a.color,a.avatar_url,
    (SELECT COUNT(*)::int FROM comment_likes cl WHERE cl.comment_id=c.id) AS likes,
    EXISTS(SELECT 1 FROM comment_likes cl WHERE cl.comment_id=c.id AND cl.account_id=$2) AS liked,
    (SELECT COUNT(*)::int FROM comment_reposts cr WHERE cr.comment_id=c.id) AS reposts,
    EXISTS(SELECT 1 FROM comment_reposts cr WHERE cr.comment_id=c.id AND cr.account_id=$2) AS reposted
    FROM comments c JOIN accounts a ON a.id=c.account_id
    WHERE c.post_id=$1
    ORDER BY CASE WHEN c.parent_comment_id IS NULL THEN 0 ELSE 1 END,c.id ${order}
    LIMIT 150`,[id,req.me.id]);
  res.set('Cache-Control','private, no-store');
  res.json(rows.rows);
});
app.post('/api/posts/:id/comments',auth,async(req,res)=>{
  const id=Number(req.params.id),body=String(req.body.body||'').trim(),parentRaw=String(req.body.parentCommentId||'').trim();
  if(!Number.isSafeInteger(id)||id<1)return fail(res,404,'Post não encontrado');
  if(!body||body.length>280)return fail(res,400,'O comentário deve ter de 1 a 280 caracteres');
  if(parentRaw&&!/^\d+$/.test(parentRaw))return fail(res,400,'Comentário de resposta inválido');
  const p=(await q('SELECT account_id FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];
  if(!p)return fail(res,404,'Post não encontrado');
  let parent=null;
  if(parentRaw){
    parent=(await q('SELECT id,account_id FROM comments WHERE id=$1 AND post_id=$2 AND parent_comment_id IS NULL',[parentRaw,id])).rows[0];
    if(!parent)return fail(res,404,'Comentário não encontrado para responder');
  }
  const row=(await q('INSERT INTO comments(account_id,post_id,body,parent_comment_id) VALUES($1,$2,$3,$4) RETURNING id,body,created_at,parent_comment_id',[req.me.id,id,body,parent?.id||null])).rows[0];
  await notify(parent?.account_id||p.account_id,req.me.id,'comment',id,row.id);
  await notifyMentions(body,req.me.id,id,row.id,parent?.account_id||p.account_id);
  res.json({...row,account_id:req.me.id,handle:req.me.handle,name:req.me.name,color:req.me.color,avatar_url:req.me.avatar_url,likes:0,liked:false,reposts:0,reposted:false});
});
app.post('/api/comments/:id/like',auth,async(req,res)=>{
  const id=String(req.params.id||'');
  if(!/^\d+$/.test(id))return fail(res,404,'Comentário não encontrado');
  const comment=(await q(`SELECT c.id,c.account_id,c.post_id FROM comments c JOIN posts p ON p.id=c.post_id
    WHERE c.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))`,[id,req.me.id])).rows[0];
  if(!comment)return fail(res,404,'Comentário não encontrado');
  const removed=await q('DELETE FROM comment_likes WHERE comment_id=$1 AND account_id=$2',[id,req.me.id]);
  const liked=!removed.rowCount;
  if(liked){
    await q('INSERT INTO comment_likes(comment_id,account_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,req.me.id]);
    await notify(comment.account_id,req.me.id,'like',comment.post_id,id);
  }
  const count=(await q('SELECT COUNT(*)::int AS count FROM comment_likes WHERE comment_id=$1',[id])).rows[0].count;
  res.json({liked,likes:count});
});
app.post('/api/comments/:id/repost',auth,async(req,res)=>{
  const id=String(req.params.id||'');
  if(!/^\d+$/.test(id))return fail(res,404,'Comentário não encontrado');
  const comment=(await q(`SELECT c.id,c.account_id,c.post_id FROM comments c JOIN posts p ON p.id=c.post_id
    WHERE c.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))`,[id,req.me.id])).rows[0];
  if(!comment)return fail(res,404,'Comentário não encontrado');
  const removed=await q('DELETE FROM comment_reposts WHERE comment_id=$1 AND account_id=$2',[id,req.me.id]);
  const reposted=!removed.rowCount;
  if(reposted){
    await q('INSERT INTO comment_reposts(comment_id,account_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,req.me.id]);
    await notify(comment.account_id,req.me.id,'repost',comment.post_id,id);
  }
  const count=(await q('SELECT COUNT(*)::int AS count FROM comment_reposts WHERE comment_id=$1',[id])).rows[0].count;
  res.json({reposted,reposts:count});
});
app.get('/api/mentions',auth,async(req,res)=>{
  const term=String(req.query.q||'').toLowerCase().replace(/^@/,'').slice(0,15).replace(/[^a-z0-9_]/g,'');
  if(!term)return res.json({accounts:[]});
  const accounts=(await q(`SELECT id,handle,name,color,avatar_url FROM accounts a
    WHERE a.id<>$3 AND (a.handle ILIKE $1 OR a.name ILIKE $2)
    ORDER BY CASE WHEN a.handle ILIKE $1 THEN 0 ELSE 1 END,a.handle LIMIT 8`,[term+'%', '%'+term+'%',req.me.id])).rows;
  res.set('Cache-Control','private, no-store');
  res.json({accounts});
});
app.get('/api/search',auth,async(req,res)=>{const t=String(req.query.q||'').trim().slice(0,80).replace(/^@/,'');if(!t)return res.json({accounts:[],posts:[]});const l='%'+t.replace(/[%_]/g,'')+'%';const [a,p]=await Promise.all([q('SELECT handle,name,color,bio,avatar_url FROM accounts WHERE (handle ILIKE $1 OR name ILIKE $1) AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$2 AND ar.target_id=accounts.id AND ar.kind IN (\'block\',\'mute\')) LIMIT 20',[l,req.me.id]),posts(req.me.id,'WHERE p.body ILIKE $2 AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$1 AND ar.target_id=p.account_id AND ar.kind IN (\'block\',\'mute\'))',[l])]);res.json({accounts:a.rows,posts:p})});
app.get('/api/suggestions',auth,async(req,res)=>res.json((await q('SELECT handle,name,color,avatar_url FROM accounts WHERE id!=$1 AND user_id!=$2 AND id NOT IN (SELECT followed_id FROM follows WHERE follower_id=$1) AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$1 AND ar.target_id=accounts.id AND ar.kind IN (\'block\',\'mute\')) ORDER BY id DESC LIMIT 4',[req.me.id,req.s.user_id])).rows));
app.get('/api/profile/:handle',auth,async(req,res)=>{const handle=String(req.params.handle||'').toLowerCase();const [a,p]=await Promise.all([q('SELECT a.id,a.handle,a.name,a.bio,a.location,a.website,a.birth_date,a.profile_theme,a.verified,a.color,a.avatar_url,a.banner_url,a.created_at,(SELECT COUNT(*) FROM follows f WHERE f.followed_id=a.id) followers,(SELECT COUNT(*) FROM follows f WHERE f.follower_id=a.id) following,EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=a.id) is_following,EXISTS(SELECT 1 FROM follow_requests fr WHERE fr.requester_id=$2 AND fr.target_id=a.id AND fr.status=\'pending\') has_requested,COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=a.id),false) is_private,(a.id=$2) is_me FROM accounts a WHERE a.handle=$1',[handle,req.me.id]),profilePostsByHandle(handle,req.me.id)]);if(!a.rows[0])return fail(res,404,'Perfil não encontrado');const account=a.rows[0];if(!account.is_me)delete account.birth_date;account.followers=Number(account.followers);account.following=Number(account.following);res.set('Cache-Control','private, no-store');res.json({account,posts:p})});
app.get('/api/profile/:handle/:kind',auth,async(req,res)=>{
  const handle=String(req.params.handle||'').toLowerCase();
  const kind=req.params.kind;
  if(kind!=='followers'&&kind!=='following')return fail(res,404,'Lista não encontrada');
  const limit=Math.min(100,Math.max(1,Number(req.query.limit)||50));
  const offset=Math.max(0,Math.min(1000000,Number(req.query.offset)||0));
  const target=(await q('SELECT id FROM accounts WHERE handle=$1',[handle])).rows[0];
  if(!target)return fail(res,404,'Perfil não encontrado');
  const [rows,total]=await Promise.all([
    kind==='followers'
      ? q(`SELECT a.id,a.handle,a.name,a.color,a.avatar_url,
          EXISTS(SELECT 1 FROM follows mine WHERE mine.follower_id=$2 AND mine.followed_id=a.id) AS is_following,
          (a.id=$2) AS is_me
        FROM follows f JOIN accounts a ON a.id=f.follower_id
        WHERE f.followed_id=$1 ORDER BY a.id DESC LIMIT $3 OFFSET $4`,[target.id,req.me.id,limit,offset])
      : q(`SELECT a.id,a.handle,a.name,a.color,a.avatar_url,
          EXISTS(SELECT 1 FROM follows mine WHERE mine.follower_id=$2 AND mine.followed_id=a.id) AS is_following,
          (a.id=$2) AS is_me
        FROM follows f JOIN accounts a ON a.id=f.followed_id
        WHERE f.follower_id=$1 ORDER BY a.id DESC LIMIT $3 OFFSET $4`,[target.id,req.me.id,limit,offset]),
    q(kind==='followers'?'SELECT COUNT(*)::int AS count FROM follows WHERE followed_id=$1':'SELECT COUNT(*)::int AS count FROM follows WHERE follower_id=$1',[target.id])
  ]);
  res.set('Cache-Control','private, no-store');
  res.json({items:rows.rows,total:total.rows[0].count,kind});
});
app.post('/api/follow/:handle',auth,async(req,res)=>{
  const a=(await q('SELECT id,COALESCE((SELECT is_private FROM account_settings WHERE account_id=accounts.id),false) is_private FROM accounts WHERE handle=$1',[req.params.handle.toLowerCase()])).rows[0];
  if(!a||String(a.id)===String(req.me.id))return fail(res,400,'Não é possível seguir esta conta');
  const existing=(await q('SELECT 1 FROM follows WHERE follower_id=$1 AND followed_id=$2',[req.me.id,a.id])).rowCount;
  if(existing){
    await q('DELETE FROM follows WHERE follower_id=$1 AND followed_id=$2',[req.me.id,a.id]);
    res.json({following:false,requested:false});return;
  }
  if(a.is_private){
    const pending=(await q("SELECT id FROM follow_requests WHERE requester_id=$1 AND target_id=$2 AND status='pending'",[req.me.id,a.id])).rows[0];
    if(pending){
      await q('DELETE FROM follow_requests WHERE id=$1',[pending.id]);
      res.json({following:false,requested:false});return;
    }
    await q("INSERT INTO follow_requests(requester_id,target_id,status) VALUES($1,$2,'pending') ON CONFLICT(requester_id,target_id) DO UPDATE SET status='pending',updated_at=NOW()",[req.me.id,a.id]);
    res.json({following:false,requested:true});return;
  }
  await q('INSERT INTO follows(follower_id,followed_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.me.id,a.id]);
  await q('DELETE FROM follow_requests WHERE requester_id=$1 AND target_id=$2',[req.me.id,a.id]);
  await notify(a.id,req.me.id,'follow');
  res.json({following:true,requested:false});
});
app.get('/api/dm',auth,async(req,res)=>{
  const id=req.me.id;
  const rows=await q("WITH presence AS (UPDATE accounts SET last_seen_at=NOW() WHERE id=$1 AND (last_seen_at IS NULL OR last_seen_at<NOW()-INTERVAL '30 seconds') RETURNING id), conversations AS (SELECT DISTINCT CASE WHEN from_id=$1 THEN to_id ELSE from_id END AS other_id FROM messages WHERE from_id=$1 OR to_id=$1) SELECT a.handle,a.name,a.color,a.avatar_url,latest.body,latest.created_at,latest.read_at,(a.last_seen_at>NOW()-INTERVAL '90 seconds') AS is_online,COALESCE(unread.unread_count,0)::int AS unread_count FROM conversations c JOIN accounts a ON a.id=c.other_id JOIN LATERAL (SELECT candidate.id,candidate.body,candidate.created_at,candidate.read_at FROM ((SELECT id,body,created_at,read_at FROM messages WHERE from_id=$1 AND to_id=a.id ORDER BY id DESC LIMIT 1) UNION ALL (SELECT id,body,created_at,read_at FROM messages WHERE from_id=a.id AND to_id=$1 ORDER BY id DESC LIMIT 1)) candidate ORDER BY candidate.id DESC LIMIT 1) latest ON true LEFT JOIN LATERAL (SELECT COUNT(*)::int AS unread_count FROM messages unread WHERE unread.from_id=a.id AND unread.to_id=$1 AND unread.read_at IS NULL) unread ON true WHERE NOT EXISTS(SELECT 1 FROM muted_conversations mc WHERE mc.account_id=$1 AND mc.other_account_id=a.id) ORDER BY latest.id DESC LIMIT 100",[id]);
  res.set('Cache-Control','private, no-store');
  res.json(rows.rows);
});
app.get('/api/dm/unread',auth,async(req,res)=>{
  const row=(await q("SELECT ((SELECT COUNT(*) FROM messages WHERE to_id=$1 AND read_at IS NULL AND deleted_at IS NULL)+(SELECT COUNT(*) FROM group_messages m JOIN group_members gm ON gm.group_id=m.group_id WHERE gm.account_id=$1 AND m.sender_id<>$1 AND m.deleted_at IS NULL AND m.created_at>COALESCE(gm.last_read_at,'1970-01-01'::timestamptz)))::int AS count",[req.me.id])).rows[0];
  res.set('Cache-Control','private, no-store');
  res.json({count:Number(row?.count||0)});
});
app.get('/api/dm/:handle',auth,async(req,res)=>{
  const handle=String(req.params.handle||'').toLowerCase();
  const account=(await q("WITH peer AS (SELECT id,handle,name,color,avatar_url,last_seen_at FROM accounts WHERE handle=$1), presence AS (UPDATE accounts SET last_seen_at=NOW() WHERE id=$2 AND (last_seen_at IS NULL OR last_seen_at<NOW()-INTERVAL '30 seconds') RETURNING id), marked_read AS (UPDATE messages m SET read_at=NOW() FROM peer p WHERE m.from_id=p.id AND m.to_id=$2 AND m.read_at IS NULL RETURNING m.id) SELECT p.id,p.handle,p.name,p.color,p.avatar_url,(p.last_seen_at>NOW()-INTERVAL '90 seconds') AS is_online,COALESCE((SELECT MAX(id) FROM messages WHERE from_id=$2 AND to_id=p.id AND read_at IS NOT NULL),0)::text AS read_up_to_id,COALESCE((SELECT floor(extract(epoch FROM updated_at)*1000000)::bigint::text FROM messages WHERE (from_id=$2 AND to_id=p.id) OR (from_id=p.id AND to_id=$2) ORDER BY updated_at DESC,id DESC LIMIT 1),'0') AS change_at,COALESCE((SELECT id::text FROM messages WHERE (from_id=$2 AND to_id=p.id) OR (from_id=p.id AND to_id=$2) ORDER BY updated_at DESC,id DESC LIMIT 1),'0') AS change_id FROM peer p",[handle,req.me.id])).rows[0];
  if(!account)return fail(res,404,'Perfil não encontrado');
  if(String(account.id)===String(req.me.id))return fail(res,400,'Conversa inválida');

  const rawLimit=Number(req.query.limit)||50,limit=Math.min(100,Math.max(1,rawLimit));
  const since=String(req.query.since||''),before=String(req.query.before||''),changesSince=String(req.query.changesSince||''),changesSinceId=String(req.query.changesSinceId||'0');
  const hasSince=/^\d+$/.test(since),hasBefore=/^\d+$/.test(before);
  const hasChangeCursor=/^\d+$/.test(changesSince)&&/^\d+$/.test(changesSinceId);
  const columns="SELECT m.id,(m.from_id=$1) AS mine,m.body,(m.attachment_url IS NOT NULL) AS has_attachment,m.created_at,m.read_at,m.deleted_at,m.reply_to_id,parent.body AS reply_to_body,COALESCE(reactions.items,'[]'::json) AS reactions FROM messages m LEFT JOIN messages parent ON parent.id=m.reply_to_id LEFT JOIN LATERAL (SELECT json_agg(json_build_object('emoji',mr.emoji,'account_id',mr.account_id) ORDER BY mr.created_at) AS items FROM message_reactions mr WHERE mr.message_id=m.id) reactions ON true WHERE ((m.from_id=$1 AND m.to_id=$2) OR (m.from_id=$2 AND m.to_id=$1))";
  let rows=[],updates=[],latestId='0',changeAt=String(account.change_at||changesSince||'0'),changeId=String(account.change_id||changesSinceId||'0'),hasMore=false;
  if(hasSince){
    const delta=await q("WITH fresh AS (SELECT id,true AS is_new FROM messages WHERE ((from_id=$1 AND to_id=$2) OR (from_id=$2 AND to_id=$1)) AND id>$3 ORDER BY id ASC LIMIT 100), changed AS (SELECT id,false AS is_new FROM messages WHERE ((from_id=$1 AND to_id=$2) OR (from_id=$2 AND to_id=$1)) AND id<=$3 AND (updated_at,id)>(TIMESTAMPTZ 'epoch'+($4::bigint*INTERVAL '1 microsecond'),$5::bigint) ORDER BY updated_at,id LIMIT 100), picked AS (SELECT id,is_new FROM fresh UNION ALL SELECT id,is_new FROM changed) SELECT m.id,(m.from_id=$1) AS mine,m.body,(m.attachment_url IS NOT NULL) AS has_attachment,m.created_at,m.read_at,m.deleted_at,m.reply_to_id,parent.body AS reply_to_body,COALESCE(reactions.items,'[]'::json) AS reactions,picked.is_new,floor(extract(epoch FROM m.updated_at)*1000000)::bigint::text AS change_at FROM picked JOIN messages m ON m.id=picked.id LEFT JOIN messages parent ON parent.id=m.reply_to_id LEFT JOIN LATERAL (SELECT json_agg(json_build_object('emoji',mr.emoji,'account_id',mr.account_id) ORDER BY mr.created_at) AS items FROM message_reactions mr WHERE mr.message_id=m.id) reactions ON true ORDER BY m.id ASC",[req.me.id,account.id,since,hasChangeCursor?changesSince:account.change_at,hasChangeCursor?changesSinceId:account.change_id]);
    rows=delta.rows.filter(row=>row.is_new);
    updates=delta.rows.filter(row=>!row.is_new).sort((a,b)=>a.change_at.localeCompare(b.change_at)||Number(a.id)-Number(b.id));
    if(updates.length){changeAt=updates[updates.length-1].change_at;changeId=String(updates[updates.length-1].id);}
    latestId=rows.length?String(rows[rows.length-1].id):since;
  }else{
    const result=hasBefore
      ? await q(columns+" AND m.id<$3 ORDER BY m.id DESC LIMIT $4",[req.me.id,account.id,before,limit+1])
      : await q(columns+" ORDER BY m.id DESC LIMIT $3",[req.me.id,account.id,limit+1]);
    rows=result.rows;
    hasMore=rows.length>limit;
    if(hasMore)rows=rows.slice(0,limit);
    rows.reverse();
    latestId=rows.length?String(rows[rows.length-1].id):'0';
  }
  res.set('Cache-Control','private, no-store');
  res.json({with:account,messages:rows,updates,latest_id:latestId,change_at:changeAt,change_id:changeId,read_up_to_id:String(account.read_up_to_id||0),oldest_id:rows[0]?.id||null,has_more:hasMore});
});
app.post('/api/dm/:handle',auth,async(req,res)=>{
  const handle=String(req.params.handle||'').toLowerCase();
  const body=String(req.body.body||'').trim(),attachment=String(req.body.attachment||''),replyId=String(req.body.replyToId||'').trim();
  if(!/^[a-z0-9_]{3,15}$/.test(handle))return fail(res,400,'Destinatário inválido');
  if(body.length>1000||(!body&&!attachment))return fail(res,400,'Mensagem inválida');
  if(attachment&&(attachment.length>950000||!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(attachment)))return fail(res,400,'Imagem inválida ou muito grande');
  if(replyId&&!/^\d+$/.test(replyId))return fail(res,400,'Resposta inválida');
  const result=await q("WITH peer AS (SELECT id FROM accounts WHERE handle=$1 AND id<>$2), reply AS (SELECT m.id FROM messages m JOIN peer p ON (m.from_id=$2 AND m.to_id=p.id) OR (m.from_id=p.id AND m.to_id=$2) WHERE m.id=$5::bigint), sent AS (INSERT INTO messages(from_id,to_id,body,attachment_url,reply_to_id) SELECT $2,p.id,$3,$4,r.id FROM peer p LEFT JOIN reply r ON true WHERE $5::bigint IS NULL OR r.id IS NOT NULL RETURNING id,created_at), presence AS (UPDATE accounts SET last_seen_at=NOW() WHERE id=$2 AND (last_seen_at IS NULL OR last_seen_at<NOW()-INTERVAL '30 seconds') RETURNING id) SELECT sent.id,sent.created_at FROM sent",[handle,req.me.id,body,attachment||null,replyId||null]);
  if(!result.rowCount)return fail(res,404,replyId?'Destinatário ou mensagem respondida não encontrada':'Destinatário não encontrado');
  res.json({ok:true,...result.rows[0]});
});
app.delete('/api/dm/:handle/:messageId',auth,async(req,res)=>{
  const id=String(req.params.messageId||''),handle=String(req.params.handle||'').toLowerCase();
  if(!/^\d+$/.test(id)||!/^[a-z0-9_]{3,15}$/.test(handle))return fail(res,404,'Mensagem não encontrada');
  const result=await q("UPDATE messages m SET body='',attachment_url=NULL,deleted_at=NOW(),updated_at=NOW() FROM accounts peer WHERE m.id=$1 AND m.from_id=$2 AND m.to_id=peer.id AND peer.handle=$3 AND m.deleted_at IS NULL RETURNING m.id",[id,req.me.id,handle]);
  if(!result.rowCount)return fail(res,404,'Mensagem não encontrada');
  res.json({ok:true});
});
app.post('/api/dm/:handle/:messageId/reaction',auth,async(req,res)=>{
  const handle=String(req.params.handle||'').toLowerCase(),id=String(req.params.messageId||''),emoji=String(req.body.emoji||'');
  if(!/^[a-z0-9_]{3,15}$/.test(handle)||!/^\d+$/.test(id))return fail(res,404,'Mensagem não encontrada');
  if(!['👍','❤️','😂','😮','😢','🔥'].includes(emoji))return fail(res,400,'Reação inválida');
  const result=await q("WITH peer AS (SELECT id FROM accounts WHERE handle=$1), allowed AS (SELECT m.id FROM messages m JOIN peer p ON ((m.from_id=$2 AND m.to_id=p.id) OR (m.from_id=p.id AND m.to_id=$2)) WHERE m.id=$3), current AS (SELECT emoji FROM message_reactions WHERE message_id=$3 AND account_id=$2), removed AS (DELETE FROM message_reactions r USING allowed a WHERE r.message_id=a.id AND r.account_id=$2 AND r.emoji=$4 RETURNING r.message_id), added AS (INSERT INTO message_reactions(message_id,account_id,emoji) SELECT a.id,$2,$4 FROM allowed a WHERE NOT EXISTS(SELECT 1 FROM current WHERE emoji=$4) ON CONFLICT(message_id,account_id) DO UPDATE SET emoji=EXCLUDED.emoji,created_at=NOW() RETURNING message_id), touched AS (UPDATE messages m SET updated_at=NOW() FROM allowed a WHERE m.id=a.id RETURNING m.id) SELECT EXISTS(SELECT 1 FROM allowed) AS allowed",[handle,req.me.id,id,emoji]);
  if(!result.rows[0]?.allowed)return fail(res,404,'Mensagem não encontrada');
  res.json({ok:true});
});
app.get('/api/dm/:handle/:messageId/image',auth,async(req,res)=>{
  const handle=String(req.params.handle||'').toLowerCase(),messageId=String(req.params.messageId||'');
  if(!/^\d+$/.test(messageId))return fail(res,404,'Imagem não encontrada');
  const result=await q('SELECT m.attachment_url FROM messages m JOIN accounts peer ON peer.id=CASE WHEN m.from_id=$2 THEN m.to_id ELSE m.from_id END WHERE m.id=$1 AND ((m.from_id=$2 AND peer.handle=$3) OR (m.to_id=$2 AND peer.handle=$3)) AND m.deleted_at IS NULL',[messageId,req.me.id,handle]);
  const data=result.rows[0]?.attachment_url;
  if(!data)return fail(res,404,'Imagem não encontrada');
  const match=/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(data);
  if(!match)return fail(res,415,'Formato de imagem inválido');
  res.set('Content-Type',match[1]);res.set('Cache-Control','private, max-age=300');res.set('X-Content-Type-Options','nosniff');
  res.send(Buffer.from(match[2],'base64'));
});
app.get('/api/notifications/unread',auth,async(req,res)=>{const row=(await q('SELECT COUNT(*)::int AS count FROM notifications WHERE recipient_id=$1 AND read_at IS NULL',[req.me.id])).rows[0];res.set('Cache-Control','private, no-store');res.json({count:row.count})});
app.get('/api/notifications',auth,async(req,res)=>{const limit=Math.min(60,Math.max(1,Number(req.query.limit)||40));const [items,unread]=await Promise.all([q('SELECT n.id,n.type,n.post_id,n.comment_id,n.created_at,n.read_at,a.handle,a.name,a.color,a.avatar_url,p.body AS post_body,c.body AS comment_body FROM notifications n JOIN accounts a ON a.id=n.actor_id LEFT JOIN posts p ON p.id=n.post_id LEFT JOIN comments c ON c.id=n.comment_id WHERE n.recipient_id=$1 ORDER BY n.id DESC LIMIT $2',[req.me.id,limit]),q('SELECT COUNT(*)::int AS count FROM notifications WHERE recipient_id=$1 AND read_at IS NULL',[req.me.id])]);res.set('Cache-Control','private, no-store');res.json({items:items.rows,unread:unread.rows[0].count})});
app.post('/api/notifications/read',auth,async(req,res)=>{const result=await q('UPDATE notifications SET read_at=NOW() WHERE recipient_id=$1 AND read_at IS NULL',[req.me.id]);res.json({ok:true,updated:result.rowCount})});
app.get('/api/groups',auth,async(req,res)=>{
  const rows=await q("SELECT g.id,g.name,g.created_at,gm.role,(SELECT COUNT(*)::int FROM group_members all_members WHERE all_members.group_id=g.id) member_count,(SELECT COUNT(*)::int FROM group_messages unread WHERE unread.group_id=g.id AND unread.sender_id<>$1 AND unread.created_at>COALESCE(gm.last_read_at,'1970-01-01'::timestamptz)) unread_count,last.body last_body,last.created_at last_message_at FROM group_members gm JOIN group_conversations g ON g.id=gm.group_id LEFT JOIN LATERAL (SELECT body,created_at FROM group_messages WHERE group_id=g.id ORDER BY id DESC LIMIT 1) last ON true WHERE gm.account_id=$1 ORDER BY COALESCE(last.created_at,g.created_at) DESC LIMIT 100",[req.me.id]);
  res.set('Cache-Control','private, no-store');res.json({items:rows.rows});
});
app.post('/api/groups',auth,async(req,res)=>{
  const name=String(req.body.name||'').trim().slice(0,60),handles=Array.isArray(req.body.handles)?[...new Set(req.body.handles.map(x=>String(x||'').trim().replace(/^@/,'').toLowerCase()).filter(x=>/^[a-z0-9_]{3,15}$/.test(x)))]:[];
  if(!name)return fail(res,400,'Informe um nome para o grupo');
  if(handles.length<1||handles.length>20)return fail(res,400,'Adicione de 1 a 20 participantes');
  if(handles.includes(req.me.handle))return fail(res,400,'Não inclua sua própria conta como participante');
  const targets=await q('SELECT id FROM accounts WHERE handle=ANY($1::text[])',[handles]);
  if(targets.rowCount!==handles.length)return fail(res,404,'Um ou mais usuários não foram encontrados');
  const result=await q('INSERT INTO group_conversations(name,owner_id) VALUES($1,$2) RETURNING id,name,created_at',[name,req.me.id]);
  const group=result.rows[0],ids=[req.me.id,...targets.rows.map(x=>x.id)];
  await q("INSERT INTO group_members(group_id,account_id,role) SELECT $1,x.id,CASE WHEN x.id=$2 THEN 'owner' ELSE 'member' END FROM UNNEST($3::bigint[]) AS x(id) ON CONFLICT DO NOTHING",[group.id,req.me.id,ids]);
  res.json({...group,member_count:ids.length});
});
app.get('/api/groups/:id',auth,async(req,res)=>{
  const id=/^\d+$/.test(String(req.params.id||''))?req.params.id:null;
  if(!id)return fail(res,404,'Grupo não encontrado');
  const group=(await q("WITH member AS (SELECT g.id,g.name,g.created_at,gm.role,COALESCE((SELECT floor(extract(epoch FROM updated_at)*1000000)::bigint::text FROM group_messages WHERE group_id=g.id ORDER BY updated_at DESC,id DESC LIMIT 1),'0') AS change_at,COALESCE((SELECT id::text FROM group_messages WHERE group_id=g.id ORDER BY updated_at DESC,id DESC LIMIT 1),'0') AS change_id FROM group_conversations g JOIN group_members gm ON gm.group_id=g.id WHERE g.id=$1 AND gm.account_id=$2), mark_read AS (UPDATE group_members gm SET last_read_at=NOW() FROM member m WHERE gm.group_id=m.id AND gm.account_id=$2 AND (gm.last_read_at IS NULL OR gm.last_read_at<NOW()-INTERVAL '15 seconds') RETURNING gm.group_id), presence AS (UPDATE accounts SET last_seen_at=NOW() WHERE id=$2 AND (last_seen_at IS NULL OR last_seen_at<NOW()-INTERVAL '30 seconds') RETURNING id) SELECT * FROM member",[id,req.me.id])).rows[0];
  if(!group)return fail(res,404,'Grupo não encontrado');

  const rawLimit=Number(req.query.limit)||50,limit=Math.min(100,Math.max(1,rawLimit));
  const since=String(req.query.since||''),before=String(req.query.before||''),changesSince=String(req.query.changesSince||''),changesSinceId=String(req.query.changesSinceId||'0');
  const hasSince=/^\d+$/.test(since),hasBefore=/^\d+$/.test(before);
  const hasChangeCursor=/^\d+$/.test(changesSince)&&/^\d+$/.test(changesSinceId);
  const membersQuery=hasSince?Promise.resolve({rows:[]}):q("SELECT a.id,a.handle,a.name,a.color,a.avatar_url,gm.role FROM group_members gm JOIN accounts a ON a.id=gm.account_id WHERE gm.group_id=$1 ORDER BY CASE WHEN gm.role='owner' THEN 0 ELSE 1 END,a.name",[id]);
  const columns="SELECT m.id,m.body,(m.attachment_url IS NOT NULL) AS has_attachment,m.created_at,m.deleted_at,m.sender_id,a.handle,a.name,a.color,a.avatar_url,(m.sender_id=$2) AS mine,parent.body AS reply_to_body,COALESCE(reactions.items,'[]'::json) AS reactions FROM group_messages m JOIN accounts a ON a.id=m.sender_id LEFT JOIN group_messages parent ON parent.id=m.reply_to_id LEFT JOIN LATERAL (SELECT json_agg(json_build_object('emoji',gmr.emoji,'account_id',gmr.account_id)) AS items FROM group_message_reactions gmr WHERE gmr.message_id=m.id) reactions ON true WHERE m.group_id=$1";
  let rows=[],updates=[],latestId='0',changeAt=String(group.change_at||changesSince||'0'),changeId=String(group.change_id||changesSinceId||'0'),hasMore=false;
  const [members,messages]=await Promise.all([
    membersQuery,
    hasSince
      ? q("WITH fresh AS (SELECT id,true AS is_new FROM group_messages WHERE group_id=$1 AND id>$3 ORDER BY id ASC LIMIT 100), changed AS (SELECT id,false AS is_new FROM group_messages WHERE group_id=$1 AND id<=$3 AND (updated_at,id)>(TIMESTAMPTZ 'epoch'+($4::bigint*INTERVAL '1 microsecond'),$5::bigint) ORDER BY updated_at,id LIMIT 100), picked AS (SELECT id,is_new FROM fresh UNION ALL SELECT id,is_new FROM changed) SELECT m.id,m.body,(m.attachment_url IS NOT NULL) AS has_attachment,m.created_at,m.deleted_at,m.sender_id,a.handle,a.name,a.color,a.avatar_url,(m.sender_id=$2) AS mine,parent.body AS reply_to_body,COALESCE(reactions.items,'[]'::json) AS reactions,picked.is_new,floor(extract(epoch FROM m.updated_at)*1000000)::bigint::text AS change_at FROM picked JOIN group_messages m ON m.id=picked.id JOIN accounts a ON a.id=m.sender_id LEFT JOIN group_messages parent ON parent.id=m.reply_to_id LEFT JOIN LATERAL (SELECT json_agg(json_build_object('emoji',gmr.emoji,'account_id',gmr.account_id)) AS items FROM group_message_reactions gmr WHERE gmr.message_id=m.id) reactions ON true ORDER BY m.id ASC",[id,req.me.id,since,hasChangeCursor?changesSince:group.change_at,hasChangeCursor?changesSinceId:group.change_id])
      : q(hasBefore?columns+' AND m.id<$3 ORDER BY m.id DESC LIMIT $4':columns+' ORDER BY m.id DESC LIMIT $3',hasBefore?[id,req.me.id,before,limit+1]:[id,req.me.id,limit+1])
  ]);
  if(hasSince){
    rows=messages.rows.filter(row=>row.is_new);
    updates=messages.rows.filter(row=>!row.is_new).sort((a,b)=>a.change_at.localeCompare(b.change_at)||Number(a.id)-Number(b.id));
    if(updates.length){changeAt=updates[updates.length-1].change_at;changeId=String(updates[updates.length-1].id);}
    latestId=rows.length?String(rows[rows.length-1].id):since;
  }else{
    rows=messages.rows;
    hasMore=rows.length>limit;
    if(hasMore)rows=rows.slice(0,limit);
    rows.reverse();
    latestId=rows.length?String(rows[rows.length-1].id):'0';
  }
  res.set('Cache-Control','private, no-store');
  res.json({group,members:members.rows,messages:rows,updates,latest_id:latestId,change_at:changeAt,change_id:changeId,oldest_id:rows[0]?.id||null,has_more:hasMore});
});
app.post('/api/groups/:id/messages',auth,async(req,res)=>{
  const id=String(req.params.id||''),body=String(req.body.body||'').trim(),attachment=String(req.body.attachment||'');
  if(!/^\d+$/.test(id))return fail(res,404,'Grupo não encontrado');
  if(!body&&!attachment||body.length>1000)return fail(res,400,'Mensagem inválida');
  if(attachment&&(attachment.length>950000||!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(attachment)))return fail(res,400,'Imagem inválida ou muito grande');
  const result=await q('WITH membership AS (SELECT group_id FROM group_members WHERE group_id=$1 AND account_id=$2), sent AS (INSERT INTO group_messages(group_id,sender_id,body,attachment_url) SELECT group_id,$2,$3,$4 FROM membership RETURNING id,created_at) SELECT sent.id,sent.created_at FROM sent',[id,req.me.id,body,attachment||null]);
  if(!result.rowCount)return fail(res,403,'Você não participa deste grupo');
  res.json({ok:true,...result.rows[0]});
});
app.delete('/api/groups/:id/messages/:messageId',auth,async(req,res)=>{
  const id=String(req.params.id||''),messageId=String(req.params.messageId||'');
  if(!/^\d+$/.test(id)||! /^\d+$/.test(messageId))return fail(res,404,'Mensagem não encontrada');
  const result=await q('UPDATE group_messages m SET body=\'\',attachment_url=NULL,deleted_at=NOW(),updated_at=NOW() WHERE m.id=$1 AND m.group_id=$2 AND m.sender_id=$3 AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=m.group_id AND gm.account_id=$3) AND m.deleted_at IS NULL RETURNING m.id',[messageId,id,req.me.id]);
  if(!result.rowCount)return fail(res,404,'Mensagem não encontrada');
  res.json({ok:true});
});
app.post('/api/groups/:id/messages/:messageId/reaction',auth,async(req,res)=>{
  const id=String(req.params.id||''),messageId=String(req.params.messageId||''),emoji=String(req.body.emoji||'');
  if(!/^\d+$/.test(id)||! /^\d+$/.test(messageId))return fail(res,404,'Mensagem não encontrada');
  if(!['👍','❤️','😂','😮','😢','🔥'].includes(emoji))return fail(res,400,'Reação inválida');
  const result=await q("WITH allowed AS (SELECT m.id FROM group_messages m JOIN group_members gm ON gm.group_id=m.group_id WHERE m.id=$1 AND m.group_id=$2 AND gm.account_id=$3), current AS (SELECT emoji FROM group_message_reactions WHERE message_id=$1 AND account_id=$3), removed AS (DELETE FROM group_message_reactions r USING allowed a WHERE r.message_id=a.id AND r.account_id=$3 AND r.emoji=$4 RETURNING r.message_id), added AS (INSERT INTO group_message_reactions(message_id,account_id,emoji) SELECT a.id,$3,$4 FROM allowed a WHERE NOT EXISTS(SELECT 1 FROM current WHERE emoji=$4) ON CONFLICT(message_id,account_id) DO UPDATE SET emoji=EXCLUDED.emoji,created_at=NOW() RETURNING message_id), touched AS (UPDATE group_messages m SET updated_at=NOW() FROM allowed a WHERE m.id=a.id RETURNING m.id) SELECT EXISTS(SELECT 1 FROM allowed) AS allowed",[messageId,id,req.me.id,emoji]);
  if(!result.rows[0]?.allowed)return fail(res,404,'Mensagem não encontrada');
  res.json({ok:true});
});
app.get('/api/groups/:id/messages/:messageId/image',auth,async(req,res)=>{
  const groupId=String(req.params.id||''),messageId=String(req.params.messageId||'');
  if(!/^\d+$/.test(groupId)||!/^\d+$/.test(messageId))return fail(res,404,'Imagem não encontrada');
  const result=await q('SELECT m.attachment_url FROM group_messages m JOIN group_members gm ON gm.group_id=m.group_id WHERE m.group_id=$1 AND m.id=$2 AND gm.account_id=$3 AND m.deleted_at IS NULL',[groupId,messageId,req.me.id]);
  const data=result.rows[0]?.attachment_url;
  if(!data)return fail(res,404,'Imagem não encontrada');
  const match=/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(data);
  if(!match)return fail(res,415,'Formato de imagem inválido');
  res.set('Content-Type',match[1]);res.set('Cache-Control','private, max-age=300');res.set('X-Content-Type-Options','nosniff');
  res.send(Buffer.from(match[2],'base64'));
});

require('./features')(app,auth,q,fail,posts);
app.use('/api',(req,res)=>fail(res,404,'Rota não encontrada'));
app.use((e,req,res,next)=>{console.error(e);res.status(500).json({error:'Erro interno do servidor'})});
app.get(/.*/,(req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
module.exports=app;
if(require.main===module)app.listen(process.env.PORT||3000,()=>console.log('R online'));
");
for(const row of legacySessions.rows){
  const digest='sha256:'+crypto.createHash('sha256').update(row.token).digest('hex');
  await client.query('UPDATE sessions SET token=$1 WHERE token=$2',[digest,row.token]);
}
await client.query('COMMIT')}catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}})();
app.use((req,res,next)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-src https://www.youtube.com https://player.vimeo.com; frame-ancestors 'none'");
  next();
});
app.use(express.json({limit:'6mb'}));
app.use((req,res,next)=>{
  if(!['POST','PUT','PATCH','DELETE'].includes(req.method))return next();
  const origin=req.headers.origin;
  if(!origin)return next();
  try{
    const originHost=new URL(origin).host;
    const allowed=[req.headers.host,req.headers['x-forwarded-host']].filter(Boolean);
    if(!allowed.includes(originHost))return fail(res,403,'Origem da solicitação não permitida');
    if(req.headers['sec-fetch-site']==='cross-site')return fail(res,403,'Solicitação entre sites bloqueada');
    next();
  }catch{return fail(res,403,'Origem da solicitação inválida');}
});
app.use(async(req,res,next)=>{try{await init;next()}catch(e){console.error(e);fail(res,503,'Banco de dados indisponível')}});
app.use(express.static(path.join(__dirname,'public'),{maxAge:'5m',etag:true}));
const accounts=async uid=>(await q('SELECT id,handle,name,color,avatar_url,banner_url FROM accounts WHERE user_id=$1 ORDER BY id',[uid])).rows;
async function makeAccount(uid,h,n,client=pool){h=String(h||'').toLowerCase().replace(/^@/,'');n=String(n||'').trim().slice(0,40);if(!HANDLE.test(h))throw Error('Usuário: 3 a 15 letras, números ou _');if(!n)throw Error('Informe um nome');if((await client.query('SELECT 1 FROM accounts WHERE handle=$1',[h])).rowCount)throw Error('Esse @usuário já existe');return (await client.query('INSERT INTO accounts(user_id,handle,name,color) VALUES($1,$2,$3,$4) RETURNING id',[uid,h,n,COLORS[Math.floor(Math.random()*COLORS.length)]])).rows[0].id}
const hashSessionToken=token=>'sha256:'+crypto.createHash('sha256').update(String(token)).digest('hex');
async function auth(req,res,next){
  try{
    const m=/(?:^|; )sid=([a-f0-9]{64})/.exec(req.headers.cookie||'');
    if(!m)return fail(res,401,'Não autenticado');
    const raw=m[1],hashed=hashSessionToken(raw);
    const row=(await q("SELECT s.token,s.user_id,s.account_id,s.created_at AS session_created_at,a.* FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token IN ($1,$2) AND s.created_at>NOW()-INTERVAL '30 days'",[hashed,raw])).rows[0];
    if(!row)return fail(res,401,'Não autenticado');
    if(row.token===raw){
      await q('UPDATE sessions SET token=$1 WHERE token=$2',[hashed,raw]);
      row.token=hashed;
    }
    const {token,user_id,account_id,session_created_at,...account}=row;
    req.s={token,user_id,account_id,created_at:session_created_at};
    req.me=account;
    next();
  }catch(e){next(e)}
}
async function posts(me,where='',params=[]){return (await q('SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,p.created_at,a.handle,a.name,a.color,a.avatar_url,(SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) likes,EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.account_id=$1) liked,(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) comments,(SELECT COUNT(*) FROM reposts r WHERE r.post_id=p.id) reposts,EXISTS(SELECT 1 FROM reposts r WHERE r.post_id=p.id AND r.account_id=$1) reposted FROM posts p JOIN accounts a ON a.id=p.account_id '+where+' ORDER BY p.id DESC LIMIT 50',[me,...params])).rows}
async function profilePosts(accountId,viewerId){return (await q(`WITH page AS (SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,p.created_at,p.account_id FROM posts p WHERE p.account_id=$1 ORDER BY p.id DESC LIMIT 24),lc AS (SELECT l.post_id,COUNT(*)::bigint likes,BOOL_OR(l.account_id=$2) liked FROM likes l JOIN page p ON p.id=l.post_id GROUP BY l.post_id),cc AS (SELECT c.post_id,COUNT(*)::bigint comments FROM comments c JOIN page p ON p.id=c.post_id GROUP BY c.post_id),rc AS (SELECT r.post_id,COUNT(*)::bigint reposts,BOOL_OR(r.account_id=$2) reposted FROM reposts r JOIN page p ON p.id=r.post_id GROUP BY r.post_id) SELECT p.id,p.body,p.has_poll,p.has_image,p.created_at,a.handle,a.name,a.color,a.avatar_url,COALESCE(l.likes,0) likes,COALESCE(l.liked,false) liked,COALESCE(c.comments,0) comments,COALESCE(r.reposts,0) reposts,COALESCE(r.reposted,false) reposted FROM page p JOIN accounts a ON a.id=p.account_id LEFT JOIN lc l ON l.post_id=p.id LEFT JOIN cc c ON c.post_id=p.id LEFT JOIN rc r ON r.post_id=p.id ORDER BY p.id DESC`,[accountId,viewerId])).rows}
async function notify(recipientId,actorId,type,postId=null,commentId=null){if(!recipientId||String(recipientId)===String(actorId))return;await q('INSERT INTO notifications(recipient_id,actor_id,type,post_id,comment_id) VALUES($1,$2,$3,$4,$5)',[recipientId,actorId,type,postId,commentId])}
async function notifyMentions(body,actorId,postId,commentId=null,skipId=null){
  const handles=[...new Set([...String(body||'').matchAll(/(^|[^A-Za-z0-9_])@([a-z0-9_]{3,15})(?![a-z0-9_])/gi)].map(match=>match[2].toLowerCase()))];
  if(!handles.length)return;
  await q(`INSERT INTO notifications(recipient_id,actor_id,type,post_id,comment_id)
    SELECT a.id,$2,'mention',$3,$4 FROM accounts a
    WHERE a.handle=ANY($1::text[]) AND a.id<>$2 AND ($5::bigint IS NULL OR a.id<>$5)`,[handles,actorId,postId,commentId,skipId]);
}
async function profilePostsByHandle(handle,viewerId){
  return (await q(`
    WITH owner AS (SELECT a.id FROM accounts a WHERE a.handle=$1 AND (a.id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=a.id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=a.id))),
    page AS (SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,p.created_at,p.account_id FROM posts p JOIN owner o ON o.id=p.account_id ORDER BY p.id DESC LIMIT 24),
    lc AS (SELECT l.post_id,COUNT(*)::bigint likes,BOOL_OR(l.account_id=$2) liked FROM likes l JOIN page p ON p.id=l.post_id GROUP BY l.post_id),
    cc AS (SELECT c.post_id,COUNT(*)::bigint comments FROM comments c JOIN page p ON p.id=c.post_id GROUP BY c.post_id),
    rc AS (SELECT r.post_id,COUNT(*)::bigint reposts,BOOL_OR(r.account_id=$2) reposted FROM reposts r JOIN page p ON p.id=r.post_id GROUP BY r.post_id)
    SELECT p.id,p.body,p.has_poll,p.has_image,p.created_at,a.handle,a.name,a.color,a.avatar_url,
      COALESCE(l.likes,0) likes,COALESCE(l.liked,false) liked,
      COALESCE(c.comments,0) comments,COALESCE(r.reposts,0) reposts,COALESCE(r.reposted,false) reposted
    FROM page p JOIN accounts a ON a.id=p.account_id
    LEFT JOIN lc l ON l.post_id=p.id LEFT JOIN cc c ON c.post_id=p.id LEFT JOIN rc r ON r.post_id=p.id
    ORDER BY p.id DESC
  `,[handle,viewerId])).rows;
}
async function info(req){const [u,a]=await Promise.all([q('SELECT email FROM users WHERE id=$1',[req.s.user_id]),accounts(req.s.user_id)]);if(!u.rows[0])throw Error('Conta de acesso não encontrada');const adminEmail=String(process.env.R_ADMIN_EMAIL||'').trim().toLowerCase();return {email:u.rows[0].email,isAdmin:!!adminEmail&&u.rows[0].email.toLowerCase()===adminEmail,accounts:a,active:req.me.id}}
async function session(res,uid,aid){const t=crypto.randomBytes(32).toString('hex');await q('INSERT INTO sessions(token,user_id,account_id) VALUES($1,$2,$3)',[hashSessionToken(t),uid,aid]);res.setHeader('Set-Cookie','sid='+t+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000'+(process.env.NODE_ENV==='production'?'; Secure':''))}
app.post('/api/auth/register',async(req,res)=>{const c=await pool.connect();try{const email=String(req.body.email||'').trim().toLowerCase(),pw=String(req.body.password||'');if(!/^\S+@\S+\.\S+$/.test(email))throw Error('E-mail inválido');if(pw.length<8||pw.length>128)throw Error('A senha precisa ter entre 8 e 128 caracteres');await c.query('BEGIN');if((await c.query('SELECT 1 FROM users WHERE email=$1',[email])).rowCount)throw Error('E-mail já cadastrado');const uid=(await c.query('INSERT INTO users(email,pass) VALUES($1,$2) RETURNING id',[email,hash(pw)])).rows[0].id;const aid=await makeAccount(uid,req.body.handle,req.body.name,c);const t=crypto.randomBytes(32).toString('hex');await c.query('INSERT INTO sessions(token,user_id,account_id) VALUES($1,$2,$3)',[t,uid,aid]);await c.query('COMMIT');res.setHeader('Set-Cookie','sid='+t+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000'+(process.env.NODE_ENV==='production'?'; Secure':''));res.json({ok:true})}catch(e){await c.query('ROLLBACK').catch(()=>{});fail(res,400,e.message)}finally{c.release()}});
app.post('/api/auth/login',async(req,res)=>{
  try{
    const u=(await q('SELECT * FROM users WHERE email=$1',[String(req.body.email||'').trim().toLowerCase()])).rows[0];
    if(!u||!check(String(req.body.password||''),u.pass))return fail(res,401,'E-mail ou senha incorretos');
    if(u.totp_enabled&&!String(req.body.totp_code||'').trim())return res.json({requires_2fa:true});
    if(u.totp_enabled&&!verifyTotp(u.totp_secret,req.body.totp_code))return fail(res,401,'Código de autenticação inválido');
    const a=await accounts(u.id);if(!a.length)return fail(res,401,'Login sem perfil');
    await session(res,u.id,a[0].id);res.json({ok:true});
  }catch(e){console.error('Falha no login:',e);fail(res,500,'Não foi possível entrar. Tente novamente.')}
});
app.post('/api/auth/forgot-password',async(req,res)=>{
  res.set('Cache-Control','no-store');
  const email=String(req.body.email||'').trim().toLowerCase();
  if(!/^\S+@\S+\.\S+$/.test(email))return fail(res,400,'Informe um e-mail válido');
  const generic={ok:true,message:'Se houver uma conta com esse e-mail, enviaremos um link para redefinir a senha.'};
  try{
    const user=(await q('SELECT id FROM users WHERE email=$1',[email])).rows[0];
    if(!user)return res.json(generic);
    const recent=await q("SELECT 1 FROM password_resets WHERE user_id=$1 AND created_at>NOW()-INTERVAL '2 minutes' LIMIT 1",[user.id]);
    if(recent.rowCount)return res.json(generic);
    const token=crypto.randomBytes(32).toString('hex');
    const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
    await q("DELETE FROM password_resets WHERE user_id=$1 OR expires_at<NOW() OR used_at IS NOT NULL",[user.id]);
    await q("INSERT INTO password_resets(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 minutes')",[user.id,tokenHash]);
    const apiKey=String(process.env.RESEND_API_KEY||'');
    const from=String(process.env.R_EMAIL_FROM||'');
    const appUrlRaw=String(process.env.R_APP_URL||'');
    const appUrl=appUrlRaw.endsWith('/')?appUrlRaw.slice(0,-1):appUrlRaw;
    if(!apiKey||!from||!appUrl){
      await q('DELETE FROM password_resets WHERE token_hash=$1',[tokenHash]);
      console.error('Redefinição de senha: configure RESEND_API_KEY, R_EMAIL_FROM e R_APP_URL.');
      return fail(res,503,'O envio de e-mails ainda não está configurado. Tente novamente mais tarde.');
    }
    const link=appUrl+'/?reset='+token;
    const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({from,to:[email],subject:'Redefinição de senha do R',html:'<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#17202a"><h2>Redefinir senha</h2><p>Recebemos uma solicitação para redefinir a senha da sua conta no R.</p><p><a href="'+link+'" style="display:inline-block;background:#1d9bf0;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">Criar nova senha</a></p><p>O link expira em 30 minutos e só pode ser usado uma vez. Se você não solicitou isso, ignore este e-mail.</p></div>'})});
    if(!response.ok){
      const detail=await response.text().catch(()=> '');
      console.error('Falha no provedor de e-mail:',response.status,detail.slice(0,500));
      await q('DELETE FROM password_resets WHERE token_hash=$1',[tokenHash]);
      return fail(res,502,'Não foi possível enviar o e-mail agora. Tente novamente mais tarde.');
    }
    res.json(generic);
  }catch(error){console.error('Falha na solicitação de redefinição:',error);fail(res,500,'Não foi possível processar a solicitação.')}
});
app.post('/api/admin/password-reset',auth,async(req,res)=>{
  res.set('Cache-Control','no-store');
  try{
    const adminEmail=String(process.env.R_ADMIN_EMAIL||'').trim().toLowerCase();
    if(!adminEmail)return fail(res,503,'A redefinição administrativa ainda não foi configurada.');
    const admin=(await q('SELECT email FROM users WHERE id=$1',[req.s.user_id])).rows[0];
    if(!admin||admin.email.toLowerCase()!==adminEmail)return fail(res,403,'Acesso restrito ao administrador.');
    const email=String(req.body.email||'').trim().toLowerCase();
    if(!/^\S+@\S+\.\S+$/.test(email))return fail(res,400,'Informe um e-mail válido.');
    const target=(await q('SELECT id FROM users WHERE email=$1',[email])).rows[0];
    if(!target)return fail(res,404,'Não existe uma conta com esse e-mail.');
    if(target.id===req.s.user_id)return fail(res,400,'Use a opção Alterar senha para sua própria conta.');
    const token=crypto.randomBytes(32).toString('hex');
    const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
    await q("DELETE FROM password_resets WHERE user_id=$1 OR expires_at<NOW() OR used_at IS NOT NULL",[target.id]);
    await q("INSERT INTO password_resets(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 minutes')",[target.id,tokenHash]);
    const base=String(process.env.R_APP_URL||'').trim().replace(/\/$/,'');
    if(!base){await q('DELETE FROM password_resets WHERE token_hash=$1',[tokenHash]);return fail(res,503,'R_APP_URL não está configurada.');}
    res.json({ok:true,email,resetUrl:base+'/?reset='+token,expiresInMinutes:30});
  }catch(error){console.error('Falha na redefinição administrativa:',error);fail(res,500,'Não foi possível gerar o link.');}
});
app.post('/api/auth/reset-password',async(req,res)=>{
  res.set('Cache-Control','no-store');
  const token=String(req.body.token||''),password=String(req.body.newPassword||'');
  if(!/^[a-f0-9]{64}$/.test(token))return fail(res,400,'Link inválido ou expirado. Solicite outro e-mail.');
  if(password.length<8||password.length>128)return fail(res,400,'A nova senha precisa ter entre 8 e 128 caracteres.');
  const tokenHash=crypto.createHash('sha256').update(token).digest('hex');
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const reset=(await client.query("SELECT id,user_id FROM password_resets WHERE token_hash=$1 AND used_at IS NULL AND expires_at>NOW() FOR UPDATE",[tokenHash])).rows[0];
    if(!reset){await client.query('ROLLBACK');return fail(res,400,'Link inválido ou expirado. Solicite outro e-mail.');}
    await client.query('UPDATE users SET pass=$1 WHERE id=$2',[hash(password),reset.user_id]);
    await client.query('DELETE FROM sessions WHERE user_id=$1',[reset.user_id]);
    await client.query('UPDATE password_resets SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL',[reset.user_id]);
    await client.query('COMMIT');
    res.json({ok:true,message:'Senha redefinida. Entre com sua nova senha.'});
  }catch(error){await client.query('ROLLBACK').catch(()=>{});console.error('Falha ao redefinir senha:',error);fail(res,500,'Não foi possível redefinir a senha.');}
  finally{client.release();}
});
app.get('/api/auth/2fa/status',auth,async(req,res)=>{
  const user=(await q('SELECT totp_enabled FROM users WHERE id=$1',[req.s.user_id])).rows[0];
  res.set('Cache-Control','private, no-store');res.json({enabled:!!user?.totp_enabled});
});
app.post('/api/auth/2fa/setup',auth,async(req,res)=>{
  if(!totpEncryptionKey())return fail(res,503,'A equipe precisa configurar R_TOTP_ENCRYPTION_KEY antes de ativar o 2FA.');
  const user=(await q('SELECT email,totp_enabled FROM users WHERE id=$1',[req.s.user_id])).rows[0];
  if(!user)return fail(res,404,'Conta não encontrada');
  if(user.totp_enabled)return fail(res,409,'A autenticação em duas etapas já está ativada');
  const secret=base32Encode(crypto.randomBytes(20));
  await q('UPDATE users SET totp_pending_secret=$1 WHERE id=$2',[encryptTotpSecret(secret),req.s.user_id]);
  const label=encodeURIComponent('R:'+user.email);
  const uri='otpauth://totp/'+label+'?secret='+secret+'&issuer=R&algorithm=SHA1&digits=6&period=30';
  res.set('Cache-Control','no-store');res.json({secret,otpauth_url:uri});
});
app.post('/api/auth/2fa/enable',auth,async(req,res)=>{
  const user=(await q('SELECT totp_pending_secret,totp_enabled FROM users WHERE id=$1',[req.s.user_id])).rows[0];
  if(!user?.totp_pending_secret||user.totp_enabled)return fail(res,400,'Inicie a configuração novamente');
  if(!verifyTotp(user.totp_pending_secret,req.body.code))return fail(res,400,'Código inválido. Confira o aplicativo autenticador.');
  await q('UPDATE users SET totp_secret=totp_pending_secret,totp_pending_secret=NULL,totp_enabled=true WHERE id=$1',[req.s.user_id]);
  res.json({ok:true,enabled:true});
});
app.post('/api/auth/2fa/disable',auth,async(req,res)=>{
  const user=(await q('SELECT pass,totp_secret,totp_enabled FROM users WHERE id=$1',[req.s.user_id])).rows[0];
  if(!user?.totp_enabled)return fail(res,400,'A autenticação em duas etapas não está ativada');
  if(!check(String(req.body.password||''),user.pass))return fail(res,401,'Senha incorreta');
  if(!verifyTotp(user.totp_secret,req.body.code))return fail(res,401,'Código de autenticação inválido');
  await q('UPDATE users SET totp_secret=NULL,totp_pending_secret=NULL,totp_enabled=false WHERE id=$1',[req.s.user_id]);
  res.json({ok:true,enabled:false});
});
app.patch('/api/auth/password',auth,async(req,res)=>{const current=String(req.body.currentPassword||''),next=String(req.body.newPassword||''),confirm=String(req.body.confirmPassword||'');if(next.length<8||next.length>128)return fail(res,400,'A nova senha precisa ter entre 8 e 128 caracteres');if(next!==confirm)return fail(res,400,'A confirmação da nova senha não confere');const user=(await q('SELECT pass FROM users WHERE id=$1',[req.s.user_id])).rows[0];if(!user||!check(current,user.pass))return fail(res,401,'A senha atual está incorreta');if(current===next)return fail(res,400,'Escolha uma senha diferente da atual');await q('UPDATE users SET pass=$1 WHERE id=$2',[hash(next),req.s.user_id]);await q('DELETE FROM sessions WHERE user_id=$1 AND token<>$2',[req.s.user_id,req.s.token]);res.json({ok:true})});
app.post('/api/auth/logout',auth,async(req,res)=>{await q('DELETE FROM sessions WHERE token=$1',[req.s.token]);res.setHeader('Set-Cookie','sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'+(process.env.NODE_ENV==='production'?'; Secure':''));res.json({ok:true})});
app.post('/api/account/delete',auth,async(req,res)=>{
  const password=String(req.body.password||'');
  if(!password||password.length>128)return fail(res,400,'Confirme sua senha para excluir a conta');
  const user=(await q('SELECT pass,totp_secret,totp_enabled FROM users WHERE id=$1',[req.s.user_id])).rows[0];
  if(!user||!check(password,user.pass))return fail(res,401,'Senha incorreta');
  if(user.totp_enabled&&!verifyTotp(user.totp_secret,req.body.totp_code))return fail(res,401,'Código de autenticação inválido');
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const removed=await client.query('DELETE FROM users WHERE id=$1 RETURNING id',[req.s.user_id]);
    if(!removed.rowCount){await client.query('ROLLBACK');return fail(res,404,'Conta não encontrada');}
    await client.query('COMMIT');
    res.setHeader('Set-Cookie','sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'+(process.env.NODE_ENV==='production'?'; Secure':''));
    res.set('Cache-Control','no-store');
    res.json({ok:true,message:'Conta e dados associados excluídos.'});
  }catch(e){
    await client.query('ROLLBACK').catch(()=>{});
    console.error('Falha ao excluir conta:',e);
    fail(res,500,'Não foi possível excluir a conta. Tente novamente.');
  }finally{client.release();}
});
app.get('/api/health',async(req,res)=>{await q('SELECT 1');res.json({ok:true,database:'connected'})});
app.get('/api/me',auth,async(req,res)=>res.json(await info(req)));
app.post('/api/accounts',auth,async(req,res)=>{try{if((await accounts(req.s.user_id)).length>=MAX)throw Error('Limite de 5 contas');const id=await makeAccount(req.s.user_id,req.body.handle,req.body.name);await q('UPDATE sessions SET account_id=$1 WHERE token=$2',[id,req.s.token]);req.me.id=id;res.json(await info(req))}catch(e){fail(res,400,e.message)}});
app.post('/api/accounts/switch',auth,async(req,res)=>{const a=(await q('SELECT id FROM accounts WHERE id=$1 AND user_id=$2',[req.body.id,req.s.user_id])).rows[0];if(!a)return fail(res,403,'Conta inválida');await q('UPDATE sessions SET account_id=$1 WHERE token=$2',[a.id,req.s.token]);req.me.id=a.id;res.json(await info(req))});
app.patch('/api/accounts/me',auth,async(req,res)=>{
  const current=(await q('SELECT name,bio,location,website,birth_date,profile_theme FROM accounts WHERE id=$1',[req.me.id])).rows[0];
  if(!current)return fail(res,404,'Conta não encontrada');
  const n=String(req.body.name??current.name).trim().slice(0,40),b=String(req.body.bio??current.bio??'').trim().slice(0,160);
  const location=String(req.body.location??current.location??'').trim().slice(0,60);
  let website=String(req.body.website??current.website??'').trim().slice(0,200);
  const birthDate=String(req.body.birth_date??current.birth_date??'').trim();
  const profileTheme=String(req.body.profile_theme??current.profile_theme??'').trim();
  if(!n)return fail(res,400,'Informe um nome');
  if(website){
    if(!/^https?:\/\//i.test(website))website='https://'+website;
    try{const parsed=new URL(website);if(!['http:','https:'].includes(parsed.protocol)||!parsed.hostname.includes('.'))throw Error();website=parsed.toString();}
    catch{return fail(res,400,'Informe um link válido (ex.: https://exemplo.com)');}
  }else website=null;
  let normalizedBirth=null;
  if(birthDate){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(birthDate))return fail(res,400,'Data de nascimento inválida');
    const date=new Date(birthDate+'T00:00:00Z');
    if(Number.isNaN(date.getTime())||date.toISOString().slice(0,10)!==birthDate||date.getTime()>Date.now())return fail(res,400,'Data de nascimento inválida');
    normalizedBirth=birthDate;
  }
  if(profileTheme&&!/^#[0-9a-fA-F]{6}$/.test(profileTheme))return fail(res,400,'A cor do perfil deve ser hexadecimal (#RRGGBB)');
  const next={name:n,bio:b,location:location||null,website,birth_date:normalizedBirth,profile_theme:profileTheme||null};
  const columns=['name','bio','location','website','profile_theme'];
  for(const field of columns){
    const oldValue=current[field]===null||current[field]===undefined?'':String(current[field]).slice(0,500);
    const newValue=next[field]===null||next[field]===undefined?'':String(next[field]).slice(0,500);
    if(oldValue!==newValue)await q('INSERT INTO profile_history(account_id,field,old_value,new_value) VALUES($1,$2,$3,$4)',[req.me.id,field,oldValue,newValue]);
  }
  await q('UPDATE accounts SET name=$1,bio=$2,location=$3,website=$4,birth_date=$5,profile_theme=$6 WHERE id=$7',[n,b,next.location,next.website,next.birth_date,next.profile_theme,req.me.id]);
  res.json({ok:true});
});
app.patch('/api/accounts/me/media',auth,async(req,res)=>{
  const fields=['avatar','banner'];
  const updates=[];
  const values=[];
  for(const field of fields){
    if(req.body[field]===undefined) continue;
    const value=req.body[field];
    if(value!==null && (typeof value!=='string' || value.length>2800000 || !/^data:image\/(webp|jpeg|png|gif);base64,[A-Za-z0-9+/]+=*$/.test(value))){
      return fail(res,400,'Imagem inválida ou muito grande');
    }
    values.push(value);
    updates.push((field==='avatar'?'avatar_url':'banner_url')+'=$'+values.length);
  }
  if(!updates.length) return fail(res,400,'Nenhuma imagem enviada');
  values.push(req.me.id);
  await q('UPDATE accounts SET '+updates.join(',')+' WHERE id=$'+values.length,values);
  res.json({ok:true});
});
async function feed(me,following=false,before=null,beforeId=null,beforeReposterId=null,limit=24){
  const rows=(await q(`
    WITH posts_page AS (
      SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,p.created_at,p.account_id AS original_account_id,
        0::bigint AS reposter_id,NULL::text AS reposted_by,NULL::text AS reposted_by_name,
        (p.id::text||'-post') AS feed_key
      FROM posts p
      WHERE ($2::boolean=false OR p.account_id=$1
        OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=p.account_id))
        AND (NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR p.account_id=$1 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=p.account_id))
        AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$1 AND ar.target_id=p.account_id AND ar.kind IN ('block','mute'))
        AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=p.account_id AND ar.target_id=$1 AND ar.kind='block')
        AND ($3::timestamptz IS NULL OR (p.created_at,p.id,0::bigint)<($3::timestamptz,$4::bigint,$5::bigint))
      ORDER BY p.created_at DESC,p.id DESC
      LIMIT $6
    ),
    reposts_page AS (
      SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,r.created_at,p.account_id AS original_account_id,
        r.account_id AS reposter_id,ra.handle AS reposted_by,ra.name AS reposted_by_name,
        (p.id::text||'-repost-'||r.account_id::text) AS feed_key
      FROM reposts r
      JOIN posts p ON p.id=r.post_id
      JOIN accounts ra ON ra.id=r.account_id
      WHERE ($2::boolean=false OR p.account_id=$1
        OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=p.account_id)
        OR r.account_id=$1
        OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=r.account_id))
        AND (NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR p.account_id=$1 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followed_id=p.account_id))
        AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$1 AND ar.target_id IN (p.account_id,r.account_id) AND ar.kind IN ('block','mute'))
        AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id IN (p.account_id,r.account_id) AND ar.target_id=$1 AND ar.kind='block')
        AND ($3::timestamptz IS NULL OR (r.created_at,p.id,r.account_id)<($3::timestamptz,$4::bigint,$5::bigint))
      ORDER BY r.created_at DESC,p.id DESC,r.account_id DESC
      LIMIT $6
    ),
    page AS (
      SELECT * FROM posts_page
      UNION ALL
      SELECT * FROM reposts_page
      ORDER BY created_at DESC,id DESC,reposter_id DESC
      LIMIT $6
    ),
    target_posts AS (SELECT DISTINCT id FROM page),
    like_counts AS (
      SELECT l.post_id,COUNT(*)::bigint AS likes,BOOL_OR(l.account_id=$1) AS liked
      FROM likes l JOIN target_posts t ON t.id=l.post_id GROUP BY l.post_id
    ),
    comment_counts AS (
      SELECT c.post_id,COUNT(*)::bigint AS comments
      FROM comments c JOIN target_posts t ON t.id=c.post_id GROUP BY c.post_id
    ),
    repost_counts AS (
      SELECT r.post_id,COUNT(*)::bigint AS reposts,BOOL_OR(r.account_id=$1) AS reposted
      FROM reposts r JOIN target_posts t ON t.id=r.post_id GROUP BY r.post_id
    )
    SELECT f.id,f.body,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=f.id) AS has_poll,f.has_image,f.created_at,a.handle,a.name,a.color,a.avatar_url,
      f.original_account_id,f.reposter_id,f.reposted_by,f.reposted_by_name,f.feed_key,
      COALESCE(l.likes,0) AS likes,COALESCE(l.liked,false) AS liked,
      COALESCE(c.comments,0) AS comments,COALESCE(r.reposts,0) AS reposts,
      COALESCE(r.reposted,false) AS reposted
    FROM page f
    JOIN accounts a ON a.id=f.original_account_id
    LEFT JOIN like_counts l ON l.post_id=f.id
    LEFT JOIN comment_counts c ON c.post_id=f.id
    LEFT JOIN repost_counts r ON r.post_id=f.id
    ORDER BY f.created_at DESC,f.id DESC,f.reposter_id DESC
  `,[me,following,before,beforeId,beforeReposterId,limit+1])).rows;
  const hasMore=rows.length>limit;
  const items=rows.slice(0,limit);
  const last=items[items.length-1];
  return {items,nextCursor:hasMore&&last?{before:new Date(last.created_at).toISOString(),id:last.id,reposterId:last.reposter_id}:null};
}
app.get('/api/posts',auth,async(req,res)=>{const rawLimit=Number(req.query.limit)||24,limit=Math.min(40,Math.max(1,rawLimit));const before=req.query.before?new Date(req.query.before):null;const cursorId=String(req.query.beforeId||'');const validCursor=before&&!Number.isNaN(before.getTime())&&/^\d+$/.test(cursorId);const cursor=validCursor?before:null;const beforeId=validCursor?cursorId:null;const beforeReposterId=validCursor&&/^\d+$/.test(String(req.query.beforeReposterId||''))?String(req.query.beforeReposterId):null;res.set('Cache-Control','private, no-store');res.json(await feed(req.me.id,req.query.tab==='following',cursor,beforeId,beforeReposterId,limit))});
app.post('/api/posts',auth,async(req,res)=>{
  const b=String(req.body.body||'').trim(),legacyImage=String(req.body.image||'');
  const images=Array.isArray(req.body.images)?req.body.images:[];
  const location=String(req.body.location||'').trim().slice(0,80),sensitive=req.body.is_sensitive===true;
  let videoUrl=null;
  if(req.body.video_url){
    try{
      const input=new URL(String(req.body.video_url).trim());
      const host=input.hostname.toLowerCase().replace(/^www\./,'');
      const youtubeId=host==='youtu.be'?input.pathname.split('/').filter(Boolean)[0]:host==='youtube.com'||host==='m.youtube.com'?input.searchParams.get('v')||input.pathname.match(/^\/(?:embed|shorts)\/([A-Za-z0-9_-]{11})/)?.[1]:null;
      if(youtubeId&&/^[A-Za-z0-9_-]{11}$/.test(youtubeId)&&(host==='youtu.be'||host==='youtube.com'||host==='m.youtube.com'))videoUrl='https://www.youtube.com/embed/'+youtubeId;
      else if(host==='vimeo.com'&&/^\d{5,12}$/.test(input.pathname.split('/').filter(Boolean)[0]||''))videoUrl='https://player.vimeo.com/video/'+input.pathname.split('/').filter(Boolean)[0];
      else if(host==='player.vimeo.com'&&/^\/video\/\d{5,12}$/.test(input.pathname))videoUrl='https://player.vimeo.com'+input.pathname;
      else return fail(res,400,'Use um link de vídeo válido do YouTube ou Vimeo');
    }catch{return fail(res,400,'Link de vídeo inválido');}
  }
  if(b.length>280)return fail(res,400,'O post deve ter no máximo 280 caracteres');
  if(images.length>4||images.some(image=>typeof image!=='string'||image.length>950000||!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(image)))return fail(res,400,'Use até 4 imagens, cada uma com tamanho otimizado');
  if(legacyImage&&(legacyImage.length>2800000||!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(legacyImage)))return fail(res,400,'Imagem inválida ou muito grande');
  if(!b&&!legacyImage&&!images.length&&!videoUrl)return fail(res,400,'Escreva algo ou escolha uma mídia');
  if(legacyImage&&images.length)return fail(res,400,'Envie imagens por um único método');
  const image=legacyImage||null;
  const id=(await q('INSERT INTO posts(account_id,body,image_url,image_urls,location,is_sensitive,video_url) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',[req.me.id,b,image,images,location||null,sensitive,videoUrl])).rows[0].id;
  await notifyMentions(b,req.me.id,id);
  res.json((await posts(req.me.id,'WHERE p.id=$2',[id]))[0]);
});
app.get('/api/posts/:id/image',auth,async(req,res)=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return fail(res,404,'Imagem não encontrada');const row=(await q('SELECT p.image_url FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];if(!row?.image_url)return fail(res,404,'Imagem não encontrada');const match=/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(row.image_url);if(!match)return fail(res,415,'Formato de imagem inválido');res.set('Content-Type',match[1]);res.set('Cache-Control','private, max-age=300');res.set('X-Content-Type-Options','nosniff');res.send(Buffer.from(match[2],'base64'))});
app.get('/api/posts/:id/images/:index',auth,async(req,res)=>{
  const id=Number(req.params.id),index=Number(req.params.index);
  if(!Number.isSafeInteger(id)||id<1||!Number.isInteger(index)||index<0||index>3)return fail(res,404,'Imagem não encontrada');
  const row=(await q('SELECT p.image_url,p.image_urls FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];
  if(!row)return fail(res,404,'Imagem não encontrada');
  const data=Array.isArray(row.image_urls)&&row.image_urls.length?row.image_urls[index]:(index===0?row.image_url:null);
  if(!data)return fail(res,404,'Imagem não encontrada');
  const match=/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(data);
  if(!match)return fail(res,415,'Formato de imagem inválido');
  res.set('Content-Type',match[1]);res.set('Cache-Control','private, max-age=300');res.set('X-Content-Type-Options','nosniff');res.send(Buffer.from(match[2],'base64'));
});
app.post('/api/posts/:id/like',auth,async(req,res)=>{const id=Number(req.params.id),p=(await q('SELECT account_id FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];if(!p)return fail(res,404,'Post não encontrado');const d=await q('DELETE FROM likes WHERE account_id=$1 AND post_id=$2',[req.me.id,id]);if(!d.rowCount){await q('INSERT INTO likes(account_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.me.id,id]);await notify(p.account_id,req.me.id,'like',id)}res.json({liked:!d.rowCount,likes:Number((await q('SELECT COUNT(*) n FROM likes WHERE post_id=$1',[id])).rows[0].n)})});
app.post('/api/posts/:id/repost',auth,async(req,res)=>{const id=Number(req.params.id),p=(await q('SELECT account_id FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];if(!p)return fail(res,404,'Post não encontrado');const d=await q('DELETE FROM reposts WHERE account_id=$1 AND post_id=$2',[req.me.id,id]);if(!d.rowCount){await q('INSERT INTO reposts(account_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.me.id,id]);await notify(p.account_id,req.me.id,'repost',id)}res.json({reposted:!d.rowCount,reposts:Number((await q('SELECT COUNT(*) n FROM reposts WHERE post_id=$1',[id])).rows[0].n)})});
app.patch('/api/posts/:id',auth,async(req,res)=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return fail(res,404,'Publicação não encontrada');const current=(await q('SELECT account_id,body,image_url,location,is_sensitive,video_url FROM posts WHERE id=$1',[id])).rows[0];if(!current)return fail(res,404,'Publicação não encontrada');if(String(current.account_id)!==String(req.me.id))return fail(res,403,'Você só pode editar suas próprias publicações');const body=req.body.body===undefined?current.body:String(req.body.body||'').trim();const image=req.body.image===undefined?current.image_url:req.body.image;if(body.length>280)return fail(res,400,'O post deve ter no máximo 280 caracteres');if(image!==null&&(typeof image!=='string'||image.length>2800000||!/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(image)))return fail(res,400,'Imagem inválida ou muito grande');if(!body&&!image)return fail(res,400,'A publicação precisa ter texto ou imagem');const location=req.body.location===undefined?current.location:String(req.body.location||'').trim().slice(0,80)||null;const sensitive=req.body.is_sensitive===undefined?current.is_sensitive:req.body.is_sensitive===true;
  let videoUrl=current.video_url;
  if(req.body.video_url!==undefined){
    videoUrl=null;
    if(req.body.video_url){
      try{const input=new URL(String(req.body.video_url).trim()),host=input.hostname.toLowerCase().replace(/^www\./,''),id=host==='youtu.be'?input.pathname.split('/').filter(Boolean)[0]:host==='youtube.com'||host==='m.youtube.com'?input.searchParams.get('v')||input.pathname.match(/^\/(?:embed|shorts)\/([A-Za-z0-9_-]{11})/)?.[1]:null;
        if(id&&/^[A-Za-z0-9_-]{11}$/.test(id)&&(host==='youtu.be'||host==='youtube.com'||host==='m.youtube.com'))videoUrl='https://www.youtube.com/embed/'+id;
        else if(host==='vimeo.com'&&/^\d{5,12}$/.test(input.pathname.split('/').filter(Boolean)[0]||''))videoUrl='https://player.vimeo.com/video/'+input.pathname.split('/').filter(Boolean)[0];
        else if(host==='player.vimeo.com'&&/^\/video\/\d{5,12}$/.test(input.pathname))videoUrl='https://player.vimeo.com'+input.pathname;
        else return fail(res,400,'Use um link de vídeo válido do YouTube ou Vimeo');
      }catch{return fail(res,400,'Link de vídeo inválido');}
    }
  }
  await q('UPDATE posts SET body=$1,image_url=$2,location=$3,is_sensitive=$4,video_url=$5 WHERE id=$6',[body,image,location,sensitive,videoUrl,id]);res.json({ok:true,id,body,has_image:!!image,location,is_sensitive:sensitive,video_url:videoUrl})});
app.delete('/api/posts/:id',auth,async(req,res)=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return fail(res,404,'Publicação não encontrada');const result=await q('DELETE FROM posts WHERE id=$1 AND account_id=$2',[id,req.me.id]);if(!result.rowCount){const exists=(await q('SELECT 1 FROM posts WHERE id=$1',[id])).rowCount;return fail(res,exists?403:404,exists?'Você só pode excluir suas próprias publicações':'Publicação não encontrada')}res.json({ok:true,id})});
app.post('/api/posts/:id/bookmark',auth,async(req,res)=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1||!(await q('SELECT 1 FROM posts WHERE id=$1',[id])).rowCount)return fail(res,404,'Post não encontrado');const d=await q('DELETE FROM bookmarks WHERE account_id=$1 AND post_id=$2',[req.me.id,id]);if(!d.rowCount)await q('INSERT INTO bookmarks(account_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.me.id,id]);res.json({bookmarked:!d.rowCount,bookmarks:Number((await q('SELECT COUNT(*) n FROM bookmarks WHERE post_id=$1',[id])).rows[0].n)})});
app.get('/api/posts/:id',auth,async(req,res)=>{const id=Number(req.params.id);if(!Number.isSafeInteger(id)||id<1)return fail(res,404,'Post não encontrado');const row=(await q('SELECT p.id,p.body,p.location,p.is_sensitive,p.video_url,EXISTS(SELECT 1 FROM polls poll WHERE poll.post_id=p.id) AS has_poll,((p.image_url IS NOT NULL) OR COALESCE(array_length(p.image_urls,1),0)>0) AS has_image,COALESCE(array_length(p.image_urls,1),CASE WHEN p.image_url IS NOT NULL THEN 1 ELSE 0 END) AS image_count,p.created_at,a.handle,a.name,a.color,a.avatar_url,(SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) likes,EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.account_id=$2) liked,(SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) comments,(SELECT COUNT(*) FROM reposts r WHERE r.post_id=p.id) reposts,EXISTS(SELECT 1 FROM reposts r WHERE r.post_id=p.id AND r.account_id=$2) reposted,(SELECT COUNT(*) FROM bookmarks b WHERE b.post_id=p.id) bookmarks,EXISTS(SELECT 1 FROM bookmarks b WHERE b.post_id=p.id AND b.account_id=$2) bookmarked,(p.account_id=$2) is_mine FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];if(!row)return fail(res,404,'Post não encontrado');res.json(row)});
app.get('/api/posts/:id/comments',auth,async(req,res)=>{
  const id=Number(req.params.id);
  if(!(await q('SELECT 1 FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rowCount)return fail(res,404,'Post não encontrado');
  const order=req.query.sort==='recent'?'DESC':'ASC';
  const rows=await q(`SELECT c.id,c.parent_comment_id,c.body,c.created_at,a.id AS account_id,a.handle,a.name,a.color,a.avatar_url,
    (SELECT COUNT(*)::int FROM comment_likes cl WHERE cl.comment_id=c.id) AS likes,
    EXISTS(SELECT 1 FROM comment_likes cl WHERE cl.comment_id=c.id AND cl.account_id=$2) AS liked,
    (SELECT COUNT(*)::int FROM comment_reposts cr WHERE cr.comment_id=c.id) AS reposts,
    EXISTS(SELECT 1 FROM comment_reposts cr WHERE cr.comment_id=c.id AND cr.account_id=$2) AS reposted
    FROM comments c JOIN accounts a ON a.id=c.account_id
    WHERE c.post_id=$1
    ORDER BY CASE WHEN c.parent_comment_id IS NULL THEN 0 ELSE 1 END,c.id ${order}
    LIMIT 150`,[id,req.me.id]);
  res.set('Cache-Control','private, no-store');
  res.json(rows.rows);
});
app.post('/api/posts/:id/comments',auth,async(req,res)=>{
  const id=Number(req.params.id),body=String(req.body.body||'').trim(),parentRaw=String(req.body.parentCommentId||'').trim();
  if(!Number.isSafeInteger(id)||id<1)return fail(res,404,'Post não encontrado');
  if(!body||body.length>280)return fail(res,400,'O comentário deve ter de 1 a 280 caracteres');
  if(parentRaw&&!/^\d+$/.test(parentRaw))return fail(res,400,'Comentário de resposta inválido');
  const p=(await q('SELECT account_id FROM posts p WHERE p.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))',[id,req.me.id])).rows[0];
  if(!p)return fail(res,404,'Post não encontrado');
  let parent=null;
  if(parentRaw){
    parent=(await q('SELECT id,account_id FROM comments WHERE id=$1 AND post_id=$2 AND parent_comment_id IS NULL',[parentRaw,id])).rows[0];
    if(!parent)return fail(res,404,'Comentário não encontrado para responder');
  }
  const row=(await q('INSERT INTO comments(account_id,post_id,body,parent_comment_id) VALUES($1,$2,$3,$4) RETURNING id,body,created_at,parent_comment_id',[req.me.id,id,body,parent?.id||null])).rows[0];
  await notify(parent?.account_id||p.account_id,req.me.id,'comment',id,row.id);
  await notifyMentions(body,req.me.id,id,row.id,parent?.account_id||p.account_id);
  res.json({...row,account_id:req.me.id,handle:req.me.handle,name:req.me.name,color:req.me.color,avatar_url:req.me.avatar_url,likes:0,liked:false,reposts:0,reposted:false});
});
app.post('/api/comments/:id/like',auth,async(req,res)=>{
  const id=String(req.params.id||'');
  if(!/^\d+$/.test(id))return fail(res,404,'Comentário não encontrado');
  const comment=(await q(`SELECT c.id,c.account_id,c.post_id FROM comments c JOIN posts p ON p.id=c.post_id
    WHERE c.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))`,[id,req.me.id])).rows[0];
  if(!comment)return fail(res,404,'Comentário não encontrado');
  const removed=await q('DELETE FROM comment_likes WHERE comment_id=$1 AND account_id=$2',[id,req.me.id]);
  const liked=!removed.rowCount;
  if(liked){
    await q('INSERT INTO comment_likes(comment_id,account_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,req.me.id]);
    await notify(comment.account_id,req.me.id,'like',comment.post_id,id);
  }
  const count=(await q('SELECT COUNT(*)::int AS count FROM comment_likes WHERE comment_id=$1',[id])).rows[0].count;
  res.json({liked,likes:count});
});
app.post('/api/comments/:id/repost',auth,async(req,res)=>{
  const id=String(req.params.id||'');
  if(!/^\d+$/.test(id))return fail(res,404,'Comentário não encontrado');
  const comment=(await q(`SELECT c.id,c.account_id,c.post_id FROM comments c JOIN posts p ON p.id=c.post_id
    WHERE c.id=$1 AND (p.account_id=$2 OR NOT COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=p.account_id),false) OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=p.account_id))`,[id,req.me.id])).rows[0];
  if(!comment)return fail(res,404,'Comentário não encontrado');
  const removed=await q('DELETE FROM comment_reposts WHERE comment_id=$1 AND account_id=$2',[id,req.me.id]);
  const reposted=!removed.rowCount;
  if(reposted){
    await q('INSERT INTO comment_reposts(comment_id,account_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,req.me.id]);
    await notify(comment.account_id,req.me.id,'repost',comment.post_id,id);
  }
  const count=(await q('SELECT COUNT(*)::int AS count FROM comment_reposts WHERE comment_id=$1',[id])).rows[0].count;
  res.json({reposted,reposts:count});
});
app.get('/api/mentions',auth,async(req,res)=>{
  const term=String(req.query.q||'').toLowerCase().replace(/^@/,'').slice(0,15).replace(/[^a-z0-9_]/g,'');
  if(!term)return res.json({accounts:[]});
  const accounts=(await q(`SELECT id,handle,name,color,avatar_url FROM accounts a
    WHERE a.id<>$3 AND (a.handle ILIKE $1 OR a.name ILIKE $2)
    ORDER BY CASE WHEN a.handle ILIKE $1 THEN 0 ELSE 1 END,a.handle LIMIT 8`,[term+'%', '%'+term+'%',req.me.id])).rows;
  res.set('Cache-Control','private, no-store');
  res.json({accounts});
});
app.get('/api/search',auth,async(req,res)=>{const t=String(req.query.q||'').trim().slice(0,80).replace(/^@/,'');if(!t)return res.json({accounts:[],posts:[]});const l='%'+t.replace(/[%_]/g,'')+'%';const [a,p]=await Promise.all([q('SELECT handle,name,color,bio,avatar_url FROM accounts WHERE (handle ILIKE $1 OR name ILIKE $1) AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$2 AND ar.target_id=accounts.id AND ar.kind IN (\'block\',\'mute\')) LIMIT 20',[l,req.me.id]),posts(req.me.id,'WHERE p.body ILIKE $2 AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$1 AND ar.target_id=p.account_id AND ar.kind IN (\'block\',\'mute\'))',[l])]);res.json({accounts:a.rows,posts:p})});
app.get('/api/suggestions',auth,async(req,res)=>res.json((await q('SELECT handle,name,color,avatar_url FROM accounts WHERE id!=$1 AND user_id!=$2 AND id NOT IN (SELECT followed_id FROM follows WHERE follower_id=$1) AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$1 AND ar.target_id=accounts.id AND ar.kind IN (\'block\',\'mute\')) ORDER BY id DESC LIMIT 4',[req.me.id,req.s.user_id])).rows));
app.get('/api/profile/:handle',auth,async(req,res)=>{const handle=String(req.params.handle||'').toLowerCase();const [a,p]=await Promise.all([q('SELECT a.id,a.handle,a.name,a.bio,a.location,a.website,a.birth_date,a.profile_theme,a.verified,a.color,a.avatar_url,a.banner_url,a.created_at,(SELECT COUNT(*) FROM follows f WHERE f.followed_id=a.id) followers,(SELECT COUNT(*) FROM follows f WHERE f.follower_id=a.id) following,EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followed_id=a.id) is_following,EXISTS(SELECT 1 FROM follow_requests fr WHERE fr.requester_id=$2 AND fr.target_id=a.id AND fr.status=\'pending\') has_requested,COALESCE((SELECT s.is_private FROM account_settings s WHERE s.account_id=a.id),false) is_private,(a.id=$2) is_me FROM accounts a WHERE a.handle=$1',[handle,req.me.id]),profilePostsByHandle(handle,req.me.id)]);if(!a.rows[0])return fail(res,404,'Perfil não encontrado');const account=a.rows[0];if(!account.is_me)delete account.birth_date;account.followers=Number(account.followers);account.following=Number(account.following);res.set('Cache-Control','private, no-store');res.json({account,posts:p})});
app.get('/api/profile/:handle/:kind',auth,async(req,res)=>{
  const handle=String(req.params.handle||'').toLowerCase();
  const kind=req.params.kind;
  if(kind!=='followers'&&kind!=='following')return fail(res,404,'Lista não encontrada');
  const limit=Math.min(100,Math.max(1,Number(req.query.limit)||50));
  const offset=Math.max(0,Math.min(1000000,Number(req.query.offset)||0));
  const target=(await q('SELECT id FROM accounts WHERE handle=$1',[handle])).rows[0];
  if(!target)return fail(res,404,'Perfil não encontrado');
  const [rows,total]=await Promise.all([
    kind==='followers'
      ? q(`SELECT a.id,a.handle,a.name,a.color,a.avatar_url,
          EXISTS(SELECT 1 FROM follows mine WHERE mine.follower_id=$2 AND mine.followed_id=a.id) AS is_following,
          (a.id=$2) AS is_me
        FROM follows f JOIN accounts a ON a.id=f.follower_id
        WHERE f.followed_id=$1 ORDER BY a.id DESC LIMIT $3 OFFSET $4`,[target.id,req.me.id,limit,offset])
      : q(`SELECT a.id,a.handle,a.name,a.color,a.avatar_url,
          EXISTS(SELECT 1 FROM follows mine WHERE mine.follower_id=$2 AND mine.followed_id=a.id) AS is_following,
          (a.id=$2) AS is_me
        FROM follows f JOIN accounts a ON a.id=f.followed_id
        WHERE f.follower_id=$1 ORDER BY a.id DESC LIMIT $3 OFFSET $4`,[target.id,req.me.id,limit,offset]),
    q(kind==='followers'?'SELECT COUNT(*)::int AS count FROM follows WHERE followed_id=$1':'SELECT COUNT(*)::int AS count FROM follows WHERE follower_id=$1',[target.id])
  ]);
  res.set('Cache-Control','private, no-store');
  res.json({items:rows.rows,total:total.rows[0].count,kind});
});
app.post('/api/follow/:handle',auth,async(req,res)=>{
  const a=(await q('SELECT id,COALESCE((SELECT is_private FROM account_settings WHERE account_id=accounts.id),false) is_private FROM accounts WHERE handle=$1',[req.params.handle.toLowerCase()])).rows[0];
  if(!a||String(a.id)===String(req.me.id))return fail(res,400,'Não é possível seguir esta conta');
  const existing=(await q('SELECT 1 FROM follows WHERE follower_id=$1 AND followed_id=$2',[req.me.id,a.id])).rowCount;
  if(existing){
    await q('DELETE FROM follows WHERE follower_id=$1 AND followed_id=$2',[req.me.id,a.id]);
    res.json({following:false,requested:false});return;
  }
  if(a.is_private){
    const pending=(await q("SELECT id FROM follow_requests WHERE requester_id=$1 AND target_id=$2 AND status='pending'",[req.me.id,a.id])).rows[0];
    if(pending){
      await q('DELETE FROM follow_requests WHERE id=$1',[pending.id]);
      res.json({following:false,requested:false});return;
    }
    await q("INSERT INTO follow_requests(requester_id,target_id,status) VALUES($1,$2,'pending') ON CONFLICT(requester_id,target_id) DO UPDATE SET status='pending',updated_at=NOW()",[req.me.id,a.id]);
    res.json({following:false,requested:true});return;
  }
  await q('INSERT INTO follows(follower_id,followed_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[req.me.id,a.id]);
  await q('DELETE FROM follow_requests WHERE requester_id=$1 AND target_id=$2',[req.me.id,a.id]);
  await notify(a.id,req.me.id,'follow');
  res.json({following:true,requested:false});
});
app.get('/api/dm',auth,async(req,res)=>{
  const id=req.me.id;
  const rows=await q("WITH presence AS (UPDATE accounts SET last_seen_at=NOW() WHERE id=$1 AND (last_seen_at IS NULL OR last_seen_at<NOW()-INTERVAL '30 seconds') RETURNING id), conversations AS (SELECT DISTINCT CASE WHEN from_id=$1 THEN to_id ELSE from_id END AS other_id FROM messages WHERE from_id=$1 OR to_id=$1) SELECT a.handle,a.name,a.color,a.avatar_url,latest.body,latest.created_at,latest.read_at,(a.last_seen_at>NOW()-INTERVAL '90 seconds') AS is_online,COALESCE(unread.unread_count,0)::int AS unread_count FROM conversations c JOIN accounts a ON a.id=c.other_id JOIN LATERAL (SELECT candidate.id,candidate.body,candidate.created_at,candidate.read_at FROM ((SELECT id,body,created_at,read_at FROM messages WHERE from_id=$1 AND to_id=a.id ORDER BY id DESC LIMIT 1) UNION ALL (SELECT id,body,created_at,read_at FROM messages WHERE from_id=a.id AND to_id=$1 ORDER BY id DESC LIMIT 1)) candidate ORDER BY candidate.id DESC LIMIT 1) latest ON true LEFT JOIN LATERAL (SELECT COUNT(*)::int AS unread_count FROM messages unread WHERE unread.from_id=a.id AND unread.to_id=$1 AND unread.read_at IS NULL) unread ON true WHERE NOT EXISTS(SELECT 1 FROM muted_conversations mc WHERE mc.account_id=$1 AND mc.other_account_id=a.id) ORDER BY latest.id DESC LIMIT 100",[id]);
  res.set('Cache-Control','private, no-store');
  res.json(rows.rows);
});
app.get('/api/dm/unread',auth,async(req,res)=>{
  const row=(await q("SELECT ((SELECT COUNT(*) FROM messages WHERE to_id=$1 AND read_at IS NULL AND deleted_at IS NULL)+(SELECT COUNT(*) FROM group_messages m JOIN group_members gm ON gm.group_id=m.group_id WHERE gm.account_id=$1 AND m.sender_id<>$1 AND m.deleted_at IS NULL AND m.created_at>COALESCE(gm.last_read_at,'1970-01-01'::timestamptz)))::int AS count",[req.me.id])).rows[0];
  res.set('Cache-Control','private, no-store');
  res.json({count:Number(row?.count||0)});
});
app.get('/api/dm/:handle',auth,async(req,res)=>{
  const handle=String(req.params.handle||'').toLowerCase();
  const account=(await q("WITH peer AS (SELECT id,handle,name,color,avatar_url,last_seen_at FROM accounts WHERE handle=$1), presence AS (UPDATE accounts SET last_seen_at=NOW() WHERE id=$2 AND (last_seen_at IS NULL OR last_seen_at<NOW()-INTERVAL '30 seconds') RETURNING id), marked_read AS (UPDATE messages m SET read_at=NOW() FROM peer p WHERE m.from_id=p.id AND m.to_id=$2 AND m.read_at IS NULL RETURNING m.id) SELECT p.id,p.handle,p.name,p.color,p.avatar_url,(p.last_seen_at>NOW()-INTERVAL '90 seconds') AS is_online,COALESCE((SELECT MAX(id) FROM messages WHERE from_id=$2 AND to_id=p.id AND read_at IS NOT NULL),0)::text AS read_up_to_id,COALESCE((SELECT floor(extract(epoch FROM updated_at)*1000000)::bigint::text FROM messages WHERE (from_id=$2 AND to_id=p.id) OR (from_id=p.id AND to_id=$2) ORDER BY updated_at DESC,id DESC LIMIT 1),'0') AS change_at,COALESCE((SELECT id::text FROM messages WHERE (from_id=$2 AND to_id=p.id) OR (from_id=p.id AND to_id=$2) ORDER BY updated_at DESC,id DESC LIMIT 1),'0') AS change_id FROM peer p",[handle,req.me.id])).rows[0];
  if(!account)return fail(res,404,'Perfil não encontrado');
  if(String(account.id)===String(req.me.id))return fail(res,400,'Conversa inválida');

  const rawLimit=Number(req.query.limit)||50,limit=Math.min(100,Math.max(1,rawLimit));
  const since=String(req.query.since||''),before=String(req.query.before||''),changesSince=String(req.query.changesSince||''),changesSinceId=String(req.query.changesSinceId||'0');
  const hasSince=/^\d+$/.test(since),hasBefore=/^\d+$/.test(before);
  const hasChangeCursor=/^\d+$/.test(changesSince)&&/^\d+$/.test(changesSinceId);
  const columns="SELECT m.id,(m.from_id=$1) AS mine,m.body,(m.attachment_url IS NOT NULL) AS has_attachment,m.created_at,m.read_at,m.deleted_at,m.reply_to_id,parent.body AS reply_to_body,COALESCE(reactions.items,'[]'::json) AS reactions FROM messages m LEFT JOIN messages parent ON parent.id=m.reply_to_id LEFT JOIN LATERAL (SELECT json_agg(json_build_object('emoji',mr.emoji,'account_id',mr.account_id) ORDER BY mr.created_at) AS items FROM message_reactions mr WHERE mr.message_id=m.id) reactions ON true WHERE ((m.from_id=$1 AND m.to_id=$2) OR (m.from_id=$2 AND m.to_id=$1))";
  let rows=[],updates=[],latestId='0',changeAt=String(account.change_at||changesSince||'0'),changeId=String(account.change_id||changesSinceId||'0'),hasMore=false;
  if(hasSince){
    const delta=await q("WITH fresh AS (SELECT id,true AS is_new FROM messages WHERE ((from_id=$1 AND to_id=$2) OR (from_id=$2 AND to_id=$1)) AND id>$3 ORDER BY id ASC LIMIT 100), changed AS (SELECT id,false AS is_new FROM messages WHERE ((from_id=$1 AND to_id=$2) OR (from_id=$2 AND to_id=$1)) AND id<=$3 AND (updated_at,id)>(TIMESTAMPTZ 'epoch'+($4::bigint*INTERVAL '1 microsecond'),$5::bigint) ORDER BY updated_at,id LIMIT 100), picked AS (SELECT id,is_new FROM fresh UNION ALL SELECT id,is_new FROM changed) SELECT m.id,(m.from_id=$1) AS mine,m.body,(m.attachment_url IS NOT NULL) AS has_attachment,m.created_at,m.read_at,m.deleted_at,m.reply_to_id,parent.body AS reply_to_body,COALESCE(reactions.items,'[]'::json) AS reactions,picked.is_new,floor(extract(epoch FROM m.updated_at)*1000000)::bigint::text AS change_at FROM picked JOIN messages m ON m.id=picked.id LEFT JOIN messages parent ON parent.id=m.reply_to_id LEFT JOIN LATERAL (SELECT json_agg(json_build_object('emoji',mr.emoji,'account_id',mr.account_id) ORDER BY mr.created_at) AS items FROM message_reactions mr WHERE mr.message_id=m.id) reactions ON true ORDER BY m.id ASC",[req.me.id,account.id,since,hasChangeCursor?changesSince:account.change_at,hasChangeCursor?changesSinceId:account.change_id]);
    rows=delta.rows.filter(row=>row.is_new);
    updates=delta.rows.filter(row=>!row.is_new).sort((a,b)=>a.change_at.localeCompare(b.change_at)||Number(a.id)-Number(b.id));
    if(updates.length){changeAt=updates[updates.length-1].change_at;changeId=String(updates[updates.length-1].id);}
    latestId=rows.length?String(rows[rows.length-1].id):since;
  }else{
    const result=hasBefore
      ? await q(columns+" AND m.id<$3 ORDER BY m.id DESC LIMIT $4",[req.me.id,account.id,before,limit+1])
      : await q(columns+" ORDER BY m.id DESC LIMIT $3",[req.me.id,account.id,limit+1]);
    rows=result.rows;
    hasMore=rows.length>limit;
    if(hasMore)rows=rows.slice(0,limit);
    rows.reverse();
    latestId=rows.length?String(rows[rows.length-1].id):'0';
  }
  res.set('Cache-Control','private, no-store');
  res.json({with:account,messages:rows,updates,latest_id:latestId,change_at:changeAt,change_id:changeId,read_up_to_id:String(account.read_up_to_id||0),oldest_id:rows[0]?.id||null,has_more:hasMore});
});
app.post('/api/dm/:handle',auth,async(req,res)=>{
  const handle=String(req.params.handle||'').toLowerCase();
  const body=String(req.body.body||'').trim(),attachment=String(req.body.attachment||''),replyId=String(req.body.replyToId||'').trim();
  if(!/^[a-z0-9_]{3,15}$/.test(handle))return fail(res,400,'Destinatário inválido');
  if(body.length>1000||(!body&&!attachment))return fail(res,400,'Mensagem inválida');
  if(attachment&&(attachment.length>950000||!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(attachment)))return fail(res,400,'Imagem inválida ou muito grande');
  if(replyId&&!/^\d+$/.test(replyId))return fail(res,400,'Resposta inválida');
  const result=await q("WITH peer AS (SELECT id FROM accounts WHERE handle=$1 AND id<>$2), reply AS (SELECT m.id FROM messages m JOIN peer p ON (m.from_id=$2 AND m.to_id=p.id) OR (m.from_id=p.id AND m.to_id=$2) WHERE m.id=$5::bigint), sent AS (INSERT INTO messages(from_id,to_id,body,attachment_url,reply_to_id) SELECT $2,p.id,$3,$4,r.id FROM peer p LEFT JOIN reply r ON true WHERE $5::bigint IS NULL OR r.id IS NOT NULL RETURNING id,created_at), presence AS (UPDATE accounts SET last_seen_at=NOW() WHERE id=$2 AND (last_seen_at IS NULL OR last_seen_at<NOW()-INTERVAL '30 seconds') RETURNING id) SELECT sent.id,sent.created_at FROM sent",[handle,req.me.id,body,attachment||null,replyId||null]);
  if(!result.rowCount)return fail(res,404,replyId?'Destinatário ou mensagem respondida não encontrada':'Destinatário não encontrado');
  res.json({ok:true,...result.rows[0]});
});
app.delete('/api/dm/:handle/:messageId',auth,async(req,res)=>{
  const id=String(req.params.messageId||''),handle=String(req.params.handle||'').toLowerCase();
  if(!/^\d+$/.test(id)||!/^[a-z0-9_]{3,15}$/.test(handle))return fail(res,404,'Mensagem não encontrada');
  const result=await q("UPDATE messages m SET body='',attachment_url=NULL,deleted_at=NOW(),updated_at=NOW() FROM accounts peer WHERE m.id=$1 AND m.from_id=$2 AND m.to_id=peer.id AND peer.handle=$3 AND m.deleted_at IS NULL RETURNING m.id",[id,req.me.id,handle]);
  if(!result.rowCount)return fail(res,404,'Mensagem não encontrada');
  res.json({ok:true});
});
app.post('/api/dm/:handle/:messageId/reaction',auth,async(req,res)=>{
  const handle=String(req.params.handle||'').toLowerCase(),id=String(req.params.messageId||''),emoji=String(req.body.emoji||'');
  if(!/^[a-z0-9_]{3,15}$/.test(handle)||!/^\d+$/.test(id))return fail(res,404,'Mensagem não encontrada');
  if(!['👍','❤️','😂','😮','😢','🔥'].includes(emoji))return fail(res,400,'Reação inválida');
  const result=await q("WITH peer AS (SELECT id FROM accounts WHERE handle=$1), allowed AS (SELECT m.id FROM messages m JOIN peer p ON ((m.from_id=$2 AND m.to_id=p.id) OR (m.from_id=p.id AND m.to_id=$2)) WHERE m.id=$3), current AS (SELECT emoji FROM message_reactions WHERE message_id=$3 AND account_id=$2), removed AS (DELETE FROM message_reactions r USING allowed a WHERE r.message_id=a.id AND r.account_id=$2 AND r.emoji=$4 RETURNING r.message_id), added AS (INSERT INTO message_reactions(message_id,account_id,emoji) SELECT a.id,$2,$4 FROM allowed a WHERE NOT EXISTS(SELECT 1 FROM current WHERE emoji=$4) ON CONFLICT(message_id,account_id) DO UPDATE SET emoji=EXCLUDED.emoji,created_at=NOW() RETURNING message_id), touched AS (UPDATE messages m SET updated_at=NOW() FROM allowed a WHERE m.id=a.id RETURNING m.id) SELECT EXISTS(SELECT 1 FROM allowed) AS allowed",[handle,req.me.id,id,emoji]);
  if(!result.rows[0]?.allowed)return fail(res,404,'Mensagem não encontrada');
  res.json({ok:true});
});
app.get('/api/dm/:handle/:messageId/image',auth,async(req,res)=>{
  const handle=String(req.params.handle||'').toLowerCase(),messageId=String(req.params.messageId||'');
  if(!/^\d+$/.test(messageId))return fail(res,404,'Imagem não encontrada');
  const result=await q('SELECT m.attachment_url FROM messages m JOIN accounts peer ON peer.id=CASE WHEN m.from_id=$2 THEN m.to_id ELSE m.from_id END WHERE m.id=$1 AND ((m.from_id=$2 AND peer.handle=$3) OR (m.to_id=$2 AND peer.handle=$3)) AND m.deleted_at IS NULL',[messageId,req.me.id,handle]);
  const data=result.rows[0]?.attachment_url;
  if(!data)return fail(res,404,'Imagem não encontrada');
  const match=/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(data);
  if(!match)return fail(res,415,'Formato de imagem inválido');
  res.set('Content-Type',match[1]);res.set('Cache-Control','private, max-age=300');res.set('X-Content-Type-Options','nosniff');
  res.send(Buffer.from(match[2],'base64'));
});
app.get('/api/notifications/unread',auth,async(req,res)=>{const row=(await q('SELECT COUNT(*)::int AS count FROM notifications WHERE recipient_id=$1 AND read_at IS NULL',[req.me.id])).rows[0];res.set('Cache-Control','private, no-store');res.json({count:row.count})});
app.get('/api/notifications',auth,async(req,res)=>{const limit=Math.min(60,Math.max(1,Number(req.query.limit)||40));const [items,unread]=await Promise.all([q('SELECT n.id,n.type,n.post_id,n.comment_id,n.created_at,n.read_at,a.handle,a.name,a.color,a.avatar_url,p.body AS post_body,c.body AS comment_body FROM notifications n JOIN accounts a ON a.id=n.actor_id LEFT JOIN posts p ON p.id=n.post_id LEFT JOIN comments c ON c.id=n.comment_id WHERE n.recipient_id=$1 ORDER BY n.id DESC LIMIT $2',[req.me.id,limit]),q('SELECT COUNT(*)::int AS count FROM notifications WHERE recipient_id=$1 AND read_at IS NULL',[req.me.id])]);res.set('Cache-Control','private, no-store');res.json({items:items.rows,unread:unread.rows[0].count})});
app.post('/api/notifications/read',auth,async(req,res)=>{const result=await q('UPDATE notifications SET read_at=NOW() WHERE recipient_id=$1 AND read_at IS NULL',[req.me.id]);res.json({ok:true,updated:result.rowCount})});
app.get('/api/groups',auth,async(req,res)=>{
  const rows=await q("SELECT g.id,g.name,g.created_at,gm.role,(SELECT COUNT(*)::int FROM group_members all_members WHERE all_members.group_id=g.id) member_count,(SELECT COUNT(*)::int FROM group_messages unread WHERE unread.group_id=g.id AND unread.sender_id<>$1 AND unread.created_at>COALESCE(gm.last_read_at,'1970-01-01'::timestamptz)) unread_count,last.body last_body,last.created_at last_message_at FROM group_members gm JOIN group_conversations g ON g.id=gm.group_id LEFT JOIN LATERAL (SELECT body,created_at FROM group_messages WHERE group_id=g.id ORDER BY id DESC LIMIT 1) last ON true WHERE gm.account_id=$1 ORDER BY COALESCE(last.created_at,g.created_at) DESC LIMIT 100",[req.me.id]);
  res.set('Cache-Control','private, no-store');res.json({items:rows.rows});
});
app.post('/api/groups',auth,async(req,res)=>{
  const name=String(req.body.name||'').trim().slice(0,60),handles=Array.isArray(req.body.handles)?[...new Set(req.body.handles.map(x=>String(x||'').trim().replace(/^@/,'').toLowerCase()).filter(x=>/^[a-z0-9_]{3,15}$/.test(x)))]:[];
  if(!name)return fail(res,400,'Informe um nome para o grupo');
  if(handles.length<1||handles.length>20)return fail(res,400,'Adicione de 1 a 20 participantes');
  if(handles.includes(req.me.handle))return fail(res,400,'Não inclua sua própria conta como participante');
  const targets=await q('SELECT id FROM accounts WHERE handle=ANY($1::text[])',[handles]);
  if(targets.rowCount!==handles.length)return fail(res,404,'Um ou mais usuários não foram encontrados');
  const result=await q('INSERT INTO group_conversations(name,owner_id) VALUES($1,$2) RETURNING id,name,created_at',[name,req.me.id]);
  const group=result.rows[0],ids=[req.me.id,...targets.rows.map(x=>x.id)];
  await q("INSERT INTO group_members(group_id,account_id,role) SELECT $1,x.id,CASE WHEN x.id=$2 THEN 'owner' ELSE 'member' END FROM UNNEST($3::bigint[]) AS x(id) ON CONFLICT DO NOTHING",[group.id,req.me.id,ids]);
  res.json({...group,member_count:ids.length});
});
app.get('/api/groups/:id',auth,async(req,res)=>{
  const id=/^\d+$/.test(String(req.params.id||''))?req.params.id:null;
  if(!id)return fail(res,404,'Grupo não encontrado');
  const group=(await q("WITH member AS (SELECT g.id,g.name,g.created_at,gm.role,COALESCE((SELECT floor(extract(epoch FROM updated_at)*1000000)::bigint::text FROM group_messages WHERE group_id=g.id ORDER BY updated_at DESC,id DESC LIMIT 1),'0') AS change_at,COALESCE((SELECT id::text FROM group_messages WHERE group_id=g.id ORDER BY updated_at DESC,id DESC LIMIT 1),'0') AS change_id FROM group_conversations g JOIN group_members gm ON gm.group_id=g.id WHERE g.id=$1 AND gm.account_id=$2), mark_read AS (UPDATE group_members gm SET last_read_at=NOW() FROM member m WHERE gm.group_id=m.id AND gm.account_id=$2 AND (gm.last_read_at IS NULL OR gm.last_read_at<NOW()-INTERVAL '15 seconds') RETURNING gm.group_id), presence AS (UPDATE accounts SET last_seen_at=NOW() WHERE id=$2 AND (last_seen_at IS NULL OR last_seen_at<NOW()-INTERVAL '30 seconds') RETURNING id) SELECT * FROM member",[id,req.me.id])).rows[0];
  if(!group)return fail(res,404,'Grupo não encontrado');

  const rawLimit=Number(req.query.limit)||50,limit=Math.min(100,Math.max(1,rawLimit));
  const since=String(req.query.since||''),before=String(req.query.before||''),changesSince=String(req.query.changesSince||''),changesSinceId=String(req.query.changesSinceId||'0');
  const hasSince=/^\d+$/.test(since),hasBefore=/^\d+$/.test(before);
  const hasChangeCursor=/^\d+$/.test(changesSince)&&/^\d+$/.test(changesSinceId);
  const membersQuery=hasSince?Promise.resolve({rows:[]}):q("SELECT a.id,a.handle,a.name,a.color,a.avatar_url,gm.role FROM group_members gm JOIN accounts a ON a.id=gm.account_id WHERE gm.group_id=$1 ORDER BY CASE WHEN gm.role='owner' THEN 0 ELSE 1 END,a.name",[id]);
  const columns="SELECT m.id,m.body,(m.attachment_url IS NOT NULL) AS has_attachment,m.created_at,m.deleted_at,m.sender_id,a.handle,a.name,a.color,a.avatar_url,(m.sender_id=$2) AS mine,parent.body AS reply_to_body,COALESCE(reactions.items,'[]'::json) AS reactions FROM group_messages m JOIN accounts a ON a.id=m.sender_id LEFT JOIN group_messages parent ON parent.id=m.reply_to_id LEFT JOIN LATERAL (SELECT json_agg(json_build_object('emoji',gmr.emoji,'account_id',gmr.account_id)) AS items FROM group_message_reactions gmr WHERE gmr.message_id=m.id) reactions ON true WHERE m.group_id=$1";
  let rows=[],updates=[],latestId='0',changeAt=String(group.change_at||changesSince||'0'),changeId=String(group.change_id||changesSinceId||'0'),hasMore=false;
  const [members,messages]=await Promise.all([
    membersQuery,
    hasSince
      ? q("WITH fresh AS (SELECT id,true AS is_new FROM group_messages WHERE group_id=$1 AND id>$3 ORDER BY id ASC LIMIT 100), changed AS (SELECT id,false AS is_new FROM group_messages WHERE group_id=$1 AND id<=$3 AND (updated_at,id)>(TIMESTAMPTZ 'epoch'+($4::bigint*INTERVAL '1 microsecond'),$5::bigint) ORDER BY updated_at,id LIMIT 100), picked AS (SELECT id,is_new FROM fresh UNION ALL SELECT id,is_new FROM changed) SELECT m.id,m.body,(m.attachment_url IS NOT NULL) AS has_attachment,m.created_at,m.deleted_at,m.sender_id,a.handle,a.name,a.color,a.avatar_url,(m.sender_id=$2) AS mine,parent.body AS reply_to_body,COALESCE(reactions.items,'[]'::json) AS reactions,picked.is_new,floor(extract(epoch FROM m.updated_at)*1000000)::bigint::text AS change_at FROM picked JOIN group_messages m ON m.id=picked.id JOIN accounts a ON a.id=m.sender_id LEFT JOIN group_messages parent ON parent.id=m.reply_to_id LEFT JOIN LATERAL (SELECT json_agg(json_build_object('emoji',gmr.emoji,'account_id',gmr.account_id)) AS items FROM group_message_reactions gmr WHERE gmr.message_id=m.id) reactions ON true ORDER BY m.id ASC",[id,req.me.id,since,hasChangeCursor?changesSince:group.change_at,hasChangeCursor?changesSinceId:group.change_id])
      : q(hasBefore?columns+' AND m.id<$3 ORDER BY m.id DESC LIMIT $4':columns+' ORDER BY m.id DESC LIMIT $3',hasBefore?[id,req.me.id,before,limit+1]:[id,req.me.id,limit+1])
  ]);
  if(hasSince){
    rows=messages.rows.filter(row=>row.is_new);
    updates=messages.rows.filter(row=>!row.is_new).sort((a,b)=>a.change_at.localeCompare(b.change_at)||Number(a.id)-Number(b.id));
    if(updates.length){changeAt=updates[updates.length-1].change_at;changeId=String(updates[updates.length-1].id);}
    latestId=rows.length?String(rows[rows.length-1].id):since;
  }else{
    rows=messages.rows;
    hasMore=rows.length>limit;
    if(hasMore)rows=rows.slice(0,limit);
    rows.reverse();
    latestId=rows.length?String(rows[rows.length-1].id):'0';
  }
  res.set('Cache-Control','private, no-store');
  res.json({group,members:members.rows,messages:rows,updates,latest_id:latestId,change_at:changeAt,change_id:changeId,oldest_id:rows[0]?.id||null,has_more:hasMore});
});
app.post('/api/groups/:id/messages',auth,async(req,res)=>{
  const id=String(req.params.id||''),body=String(req.body.body||'').trim(),attachment=String(req.body.attachment||'');
  if(!/^\d+$/.test(id))return fail(res,404,'Grupo não encontrado');
  if(!body&&!attachment||body.length>1000)return fail(res,400,'Mensagem inválida');
  if(attachment&&(attachment.length>950000||!/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(attachment)))return fail(res,400,'Imagem inválida ou muito grande');
  const result=await q('WITH membership AS (SELECT group_id FROM group_members WHERE group_id=$1 AND account_id=$2), sent AS (INSERT INTO group_messages(group_id,sender_id,body,attachment_url) SELECT group_id,$2,$3,$4 FROM membership RETURNING id,created_at) SELECT sent.id,sent.created_at FROM sent',[id,req.me.id,body,attachment||null]);
  if(!result.rowCount)return fail(res,403,'Você não participa deste grupo');
  res.json({ok:true,...result.rows[0]});
});
app.delete('/api/groups/:id/messages/:messageId',auth,async(req,res)=>{
  const id=String(req.params.id||''),messageId=String(req.params.messageId||'');
  if(!/^\d+$/.test(id)||! /^\d+$/.test(messageId))return fail(res,404,'Mensagem não encontrada');
  const result=await q('UPDATE group_messages m SET body=\'\',attachment_url=NULL,deleted_at=NOW(),updated_at=NOW() WHERE m.id=$1 AND m.group_id=$2 AND m.sender_id=$3 AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=m.group_id AND gm.account_id=$3) AND m.deleted_at IS NULL RETURNING m.id',[messageId,id,req.me.id]);
  if(!result.rowCount)return fail(res,404,'Mensagem não encontrada');
  res.json({ok:true});
});
app.post('/api/groups/:id/messages/:messageId/reaction',auth,async(req,res)=>{
  const id=String(req.params.id||''),messageId=String(req.params.messageId||''),emoji=String(req.body.emoji||'');
  if(!/^\d+$/.test(id)||! /^\d+$/.test(messageId))return fail(res,404,'Mensagem não encontrada');
  if(!['👍','❤️','😂','😮','😢','🔥'].includes(emoji))return fail(res,400,'Reação inválida');
  const result=await q("WITH allowed AS (SELECT m.id FROM group_messages m JOIN group_members gm ON gm.group_id=m.group_id WHERE m.id=$1 AND m.group_id=$2 AND gm.account_id=$3), current AS (SELECT emoji FROM group_message_reactions WHERE message_id=$1 AND account_id=$3), removed AS (DELETE FROM group_message_reactions r USING allowed a WHERE r.message_id=a.id AND r.account_id=$3 AND r.emoji=$4 RETURNING r.message_id), added AS (INSERT INTO group_message_reactions(message_id,account_id,emoji) SELECT a.id,$3,$4 FROM allowed a WHERE NOT EXISTS(SELECT 1 FROM current WHERE emoji=$4) ON CONFLICT(message_id,account_id) DO UPDATE SET emoji=EXCLUDED.emoji,created_at=NOW() RETURNING message_id), touched AS (UPDATE group_messages m SET updated_at=NOW() FROM allowed a WHERE m.id=a.id RETURNING m.id) SELECT EXISTS(SELECT 1 FROM allowed) AS allowed",[messageId,id,req.me.id,emoji]);
  if(!result.rows[0]?.allowed)return fail(res,404,'Mensagem não encontrada');
  res.json({ok:true});
});
app.get('/api/groups/:id/messages/:messageId/image',auth,async(req,res)=>{
  const groupId=String(req.params.id||''),messageId=String(req.params.messageId||'');
  if(!/^\d+$/.test(groupId)||!/^\d+$/.test(messageId))return fail(res,404,'Imagem não encontrada');
  const result=await q('SELECT m.attachment_url FROM group_messages m JOIN group_members gm ON gm.group_id=m.group_id WHERE m.group_id=$1 AND m.id=$2 AND gm.account_id=$3 AND m.deleted_at IS NULL',[groupId,messageId,req.me.id]);
  const data=result.rows[0]?.attachment_url;
  if(!data)return fail(res,404,'Imagem não encontrada');
  const match=/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(data);
  if(!match)return fail(res,415,'Formato de imagem inválido');
  res.set('Content-Type',match[1]);res.set('Cache-Control','private, max-age=300');res.set('X-Content-Type-Options','nosniff');
  res.send(Buffer.from(match[2],'base64'));
});

require('./features')(app,auth,q,fail,posts);
app.use('/api',(req,res)=>fail(res,404,'Rota não encontrada'));
app.use((e,req,res,next)=>{console.error(e);res.status(500).json({error:'Erro interno do servidor'})});
app.get(/.*/,(req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
module.exports=app;
if(require.main===module)app.listen(process.env.PORT||3000,()=>console.log('R online'));
