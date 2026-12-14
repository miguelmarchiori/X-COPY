module.exports = (app, auth, q, fail) => {
  const validId = (v) => /^\d+$/.test(String(v || '')) ? String(v) : null;
  const handle = (v) => String(v || '').trim().replace(/^@/, '').toLowerCase();
  const validHandle = (v) => /^[a-z0-9_]{3,15}$/.test(v);
  const admin = (h) => (process.env.ADMIN_HANDLES || '').split(',').map(x => x.trim().toLowerCase()).includes(String(h || '').toLowerCase());

  app.get('/api/features/polls/:postId', auth, async (req,res) => {
    const postId=validId(req.params.postId); if(!postId)return fail(res,400,'Publicação inválida');
    const poll=(await q('SELECT id,expires_at,created_at FROM polls WHERE post_id=$1',[postId])).rows[0];
    if(!poll)return fail(res,404,'Enquete não encontrada');
    const [options,mine]=await Promise.all([
      q('SELECT o.id,o.label,COUNT(v.account_id)::int AS votes FROM poll_options o LEFT JOIN poll_votes v ON v.option_id=o.id WHERE o.poll_id=$1 GROUP BY o.id ORDER BY o.position,o.id',[poll.id]),
      q('SELECT option_id FROM poll_votes WHERE poll_id=$1 AND account_id=$2',[poll.id,req.me.id])
    ]);
    const total=options.rows.reduce((n,x)=>n+x.votes,0);
    res.set('Cache-Control','private, no-store');
    res.json({...poll,options:options.rows,total,my_vote:mine.rows[0]?.option_id||null,expired:!!poll.expires_at&&new Date(poll.expires_at).getTime()<=Date.now()});
  });
  app.post('/api/features/polls', auth, async (req,res) => {
    const body=String(req.body.body||'').trim();
    const options=Array.isArray(req.body.options)?req.body.options.map(x=>String(x||'').trim()).filter(Boolean):[];
    const hours=Number(req.body.durationHours||24);
    if(!body||body.length>280)return fail(res,400,'Escreva uma pergunta de até 280 caracteres');
    if(options.length<2||options.length>4||options.some(x=>x.length>40)||new Set(options.map(x=>x.toLowerCase())).size!==options.length)return fail(res,400,'Informe de 2 a 4 opções diferentes, com até 40 caracteres');
    if(!Number.isFinite(hours)||hours<1||hours>168)return fail(res,400,'A duração deve ficar entre 1 hora e 7 dias');
    const r=await q("WITH new_post AS (INSERT INTO posts(account_id,body) VALUES($1,$2) RETURNING id), new_poll AS (INSERT INTO polls(post_id,expires_at) SELECT id,NOW()+($3::int*INTERVAL '1 hour') FROM new_post RETURNING id), new_options AS (INSERT INTO poll_options(poll_id,label,position) SELECT p.id,x.label,x.position::int FROM new_poll p CROSS JOIN UNNEST($4::text[]) WITH ORDINALITY AS x(label,position) RETURNING id) SELECT id FROM new_post",[req.me.id,body,Math.round(hours),options]);
    res.json({ok:true,post_id:r.rows[0].id});
  });
  app.post('/api/features/polls/:postId/vote', auth, async (req,res) => {
    const postId=validId(req.params.postId), optionId=validId(req.body.optionId);
    if(!postId||!optionId)return fail(res,400,'Opção inválida');
    const r=await q("INSERT INTO poll_votes(poll_id,account_id,option_id) SELECT p.id,$2,o.id FROM polls p JOIN poll_options o ON o.poll_id=p.id AND o.id=$3 WHERE p.post_id=$1 AND (p.expires_at IS NULL OR p.expires_at>NOW()) ON CONFLICT(poll_id,account_id) DO NOTHING RETURNING poll_id",[postId,req.me.id,optionId]);
    if(!r.rowCount){
      if(!(await q('SELECT 1 FROM polls WHERE post_id=$1',[postId])).rowCount)return fail(res,404,'Enquete não encontrada');
      if((await q('SELECT 1 FROM poll_votes v JOIN polls p ON p.id=v.poll_id WHERE p.post_id=$1 AND v.account_id=$2',[postId,req.me.id])).rowCount)return fail(res,409,'Você já votou nesta enquete');
      return fail(res,400,'Enquete encerrada ou opção inválida');
    }
    const poll=(await q('SELECT id FROM polls WHERE post_id=$1',[postId])).rows[0];
    const options=await q('SELECT o.id,o.label,COUNT(v.account_id)::int AS votes FROM poll_options o LEFT JOIN poll_votes v ON v.option_id=o.id WHERE o.poll_id=$1 GROUP BY o.id ORDER BY o.position,o.id',[poll.id]);
    res.json({ok:true,options:options.rows,total:options.rows.reduce((n,x)=>n+x.votes,0),my_vote:Number(optionId)});
  });

  app.get('/api/features/drafts',auth,async(req,res)=>res.json({items:(await q('SELECT id,body,created_at,updated_at FROM drafts WHERE account_id=$1 ORDER BY updated_at DESC LIMIT 100',[req.me.id])).rows}));
  app.post('/api/features/drafts',auth,async(req,res)=>{
    const body=String(req.body.body||'').trim();if(!body||body.length>280)return fail(res,400,'O rascunho precisa ter de 1 a 280 caracteres');
    res.json((await q('INSERT INTO drafts(account_id,body) VALUES($1,$2) RETURNING id,body,created_at,updated_at',[req.me.id,body])).rows[0]);
  });
  app.delete('/api/features/drafts/:id',auth,async(req,res)=>{
    const id=validId(req.params.id);if(!id)return fail(res,400,'Rascunho inválido');
    const r=await q('DELETE FROM drafts WHERE id=$1 AND account_id=$2',[id,req.me.id]);if(!r.rowCount)return fail(res,404,'Rascunho não encontrado');res.json({ok:true});
  });

  app.get('/api/features/scheduled',auth,async(req,res)=>res.json({items:(await q('SELECT id,body,publish_at,created_at FROM scheduled_posts WHERE account_id=$1 ORDER BY publish_at LIMIT 100',[req.me.id])).rows}));
  app.post('/api/features/scheduled',auth,async(req,res)=>{
    const body=String(req.body.body||'').trim(),date=new Date(req.body.publishAt);
    if(!body||body.length>280)return fail(res,400,'O post precisa ter de 1 a 280 caracteres');
    if(Number.isNaN(date.getTime())||date.getTime()<Date.now()+60000||date.getTime()>Date.now()+30*86400000)return fail(res,400,'Escolha uma data entre 1 minuto e 30 dias a partir de agora');
    res.json((await q('INSERT INTO scheduled_posts(account_id,body,publish_at) VALUES($1,$2,$3) RETURNING id,body,publish_at,created_at',[req.me.id,body,date.toISOString()])).rows[0]);
  });
  app.delete('/api/features/scheduled/:id',auth,async(req,res)=>{
    const id=validId(req.params.id);if(!id)return fail(res,400,'Agendamento inválido');
    const r=await q('DELETE FROM scheduled_posts WHERE id=$1 AND account_id=$2',[id,req.me.id]);if(!r.rowCount)return fail(res,404,'Agendamento não encontrado');res.json({ok:true});
  });
  app.get('/api/features/cron/publish',async(req,res)=>{
    const secret=process.env.CRON_SECRET;if(!secret||String(req.headers.authorization||'')!=='Bearer '+secret)return fail(res,401,'Não autorizado');
    const r=await q("WITH due AS (SELECT id FROM scheduled_posts WHERE publish_at<=NOW() ORDER BY publish_at LIMIT 50 FOR UPDATE SKIP LOCKED), removed AS (DELETE FROM scheduled_posts s USING due d WHERE s.id=d.id RETURNING s.account_id,s.body,s.image_url,s.publish_at), published AS (INSERT INTO posts(account_id,body,image_url,created_at) SELECT account_id,body,image_url,publish_at FROM removed RETURNING id) SELECT COUNT(*)::int AS published FROM published");
    res.json({ok:true,published:r.rows[0].published});
  });

  app.post('/api/features/posts/:id/pin',auth,async(req,res)=>{
    const id=validId(req.params.id);if(!id)return fail(res,400,'Publicação inválida');
    const p=(await q('SELECT account_id FROM posts WHERE id=$1',[id])).rows[0];if(!p)return fail(res,404,'Publicação não encontrada');
    if(String(p.account_id)!==String(req.me.id))return fail(res,403,'Só é possível fixar uma publicação própria');
    const cur=(await q('SELECT post_id FROM pinned_posts WHERE account_id=$1',[req.me.id])).rows[0];
    if(cur&&String(cur.post_id)===id){await q('DELETE FROM pinned_posts WHERE account_id=$1',[req.me.id]);return res.json({pinned:false});}
    await q('INSERT INTO pinned_posts(account_id,post_id) VALUES($1,$2) ON CONFLICT(account_id) DO UPDATE SET post_id=EXCLUDED.post_id,created_at=NOW()',[req.me.id,id]);
    res.json({pinned:true});
  });
  app.get('/api/features/pinned/:handle',auth,async(req,res)=>{
    const h=handle(req.params.handle);if(!validHandle(h))return fail(res,400,'Perfil inválido');
    const post=(await q('SELECT p.id,p.body,(p.image_url IS NOT NULL) AS has_image,p.created_at,a.handle,a.name,a.color,a.avatar_url FROM pinned_posts pin JOIN posts p ON p.id=pin.post_id JOIN accounts a ON a.id=pin.account_id WHERE a.handle=$1',[h])).rows[0]||null;
    res.json({post});
  });

  for(const kind of ['block','mute']){
    app.get('/api/features/'+kind+'s',auth,async(req,res)=>{
      const rows=await q('SELECT a.handle,a.name,a.color,a.avatar_url,r.created_at FROM account_relations r JOIN accounts a ON a.id=r.target_id WHERE r.account_id=$1 AND r.kind=$2 ORDER BY r.created_at DESC',[req.me.id,kind]);
      res.json({items:rows.rows});
    });
    app.post('/api/features/'+kind+'/:handle',auth,async(req,res)=>{
      const h=handle(req.params.handle);if(!validHandle(h)||h===req.me.handle)return fail(res,400,'Usuário inválido');
      const a=(await q('SELECT id FROM accounts WHERE handle=$1',[h])).rows[0];if(!a)return fail(res,404,'Usuário não encontrado');
      const d=await q('DELETE FROM account_relations WHERE account_id=$1 AND target_id=$2 AND kind=$3',[req.me.id,a.id,kind]);
      if(!d.rowCount){await q('INSERT INTO account_relations(account_id,target_id,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[req.me.id,a.id,kind]);if(kind==='block')await q('DELETE FROM follows WHERE (follower_id=$1 AND followed_id=$2) OR (follower_id=$2 AND followed_id=$1)',[req.me.id,a.id]);}
      res.json({active:!d.rowCount});
    });
    app.delete('/api/features/'+kind+'/:handle',auth,async(req,res)=>{
      const r=await q('DELETE FROM account_relations r USING accounts a WHERE r.target_id=a.id AND r.account_id=$1 AND r.kind=$2 AND a.handle=$3',[req.me.id,kind,handle(req.params.handle)]);
      res.json({ok:true,removed:r.rowCount});
    });
  }

  app.get('/api/features/lists',auth,async(req,res)=>{
    const rows=await q('SELECT l.id,l.name,l.created_at,COUNT(m.account_id)::int AS members FROM user_lists l LEFT JOIN list_members m ON m.list_id=l.id WHERE l.owner_id=$1 GROUP BY l.id ORDER BY l.created_at DESC',[req.me.id]);res.json({items:rows.rows});
  });
  app.post('/api/features/lists',auth,async(req,res)=>{
    const name=String(req.body.name||'').trim();if(!name||name.length>40)return fail(res,400,'O nome da lista deve ter de 1 a 40 caracteres');
    res.json((await q('INSERT INTO user_lists(owner_id,name) VALUES($1,$2) RETURNING id,name,created_at',[req.me.id,name])).rows[0]);
  });
  app.delete('/api/features/lists/:id',auth,async(req,res)=>{
    const id=validId(req.params.id);if(!id)return fail(res,400,'Lista inválida');
    const r=await q('DELETE FROM user_lists WHERE id=$1 AND owner_id=$2',[id,req.me.id]);if(!r.rowCount)return fail(res,404,'Lista não encontrada');res.json({ok:true});
  });
  app.get('/api/features/lists/:id',auth,async(req,res)=>{
    const id=validId(req.params.id),list=(await q('SELECT id,name,created_at FROM user_lists WHERE id=$1 AND owner_id=$2',[id,req.me.id])).rows[0];
    if(!list)return fail(res,404,'Lista não encontrada');
    const members=await q('SELECT a.id,a.handle,a.name,a.color,a.avatar_url FROM list_members m JOIN accounts a ON a.id=m.account_id WHERE m.list_id=$1 ORDER BY a.name',[id]);res.json({list,members:members.rows});
  });
  app.post('/api/features/lists/:id/members',auth,async(req,res)=>{
    const id=validId(req.params.id),h=handle(req.body.handle);if(!id||!validHandle(h))return fail(res,400,'Lista ou usuário inválido');
    if(!(await q('SELECT 1 FROM user_lists WHERE id=$1 AND owner_id=$2',[id,req.me.id])).rowCount)return fail(res,404,'Lista não encontrada');
    const a=(await q('SELECT id FROM accounts WHERE handle=$1',[h])).rows[0];if(!a||String(a.id)===String(req.me.id))return fail(res,404,'Usuário não encontrado');
    await q('INSERT INTO list_members(list_id,account_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,a.id]);res.json({ok:true});
  });
  app.delete('/api/features/lists/:id/members/:handle',auth,async(req,res)=>{
    const id=validId(req.params.id);if(!(await q('SELECT 1 FROM user_lists WHERE id=$1 AND owner_id=$2',[id,req.me.id])).rowCount)return fail(res,404,'Lista não encontrada');
    await q('DELETE FROM list_members m USING accounts a WHERE m.account_id=a.id AND m.list_id=$1 AND a.handle=$2',[id,handle(req.params.handle)]);res.json({ok:true});
  });


  app.get('/api/features/search',auth,async(req,res)=>{
    const term=String(req.query.q||'').trim().slice(0,80);
    const type=['all','people','posts'].includes(req.query.type)?req.query.type:'all';
    const media=['all','image','text'].includes(req.query.media)?req.query.media:'all';
    const from=String(req.query.from||''),to=String(req.query.to||'');
    if(!term)return res.json({accounts:[],posts:[]});
    const pattern='%'+term.replace(/[%_]/g,'')+'%';
    const accountQuery=type==='posts'?Promise.resolve({rows:[]}):q("SELECT handle,name,color,bio,avatar_url FROM accounts WHERE (handle ILIKE $1 OR name ILIKE $1) AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$2 AND ar.target_id=accounts.id AND ar.kind IN ('block','mute')) ORDER BY name LIMIT 20",[pattern,req.me.id]);
    const params=[pattern],conditions=["p.body ILIKE $2","NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$1 AND ar.target_id=p.account_id AND ar.kind IN ('block','mute'))"];
    if(media==='image')conditions.push('p.image_url IS NOT NULL');
    if(media==='text')conditions.push('p.image_url IS NULL');
    if(from){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(from))return fail(res,400,'Data inicial inválida');
      params.push(from);conditions.push('p.created_at >= 
    const r=await q("SELECT tag,COUNT(*)::int AS posts FROM (SELECT lower(m[1]) AS tag FROM posts p CROSS JOIN LATERAL regexp_matches(p.body,'#([[:alnum:]_]{2,30})','g') AS m WHERE p.created_at>NOW()-INTERVAL '7 days') tags GROUP BY tag ORDER BY posts DESC,tag LIMIT 12");
    res.json({items:r.rows});
  });
  app.get('/api/features/hashtag/:tag',auth,async(req,res)=>{
    const tag=String(req.params.tag||'').toLowerCase().replace(/^#/,'');if(!/^[a-z0-9_]{2,30}$/.test(tag))return fail(res,400,'Hashtag inválida');
    const r=await q("SELECT p.id,p.body,(p.image_url IS NOT NULL) AS has_image,p.created_at,a.handle,a.name,a.color,a.avatar_url FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.body ILIKE $1 ORDER BY p.created_at DESC,p.id DESC LIMIT 50",['%#'+tag+'%']);res.json({tag,items:r.rows});
  });

  app.get('/api/features/settings',auth,async(req,res)=>{
    const row=(await q('SELECT is_private,theme,font,show_sensitive FROM account_settings WHERE account_id=$1',[req.me.id])).rows[0];
    res.json(row||{is_private:false,theme:'dark',font:'default',show_sensitive:false});
  });
  app.patch('/api/features/settings',auth,async(req,res)=>{
    const old=(await q('SELECT is_private,theme,font,show_sensitive FROM account_settings WHERE account_id=$1',[req.me.id])).rows[0]||{is_private:false,theme:'dark',font:'default',show_sensitive:false};
    const next={is_private:typeof req.body.is_private==='boolean'?req.body.is_private:old.is_private,show_sensitive:typeof req.body.show_sensitive==='boolean'?req.body.show_sensitive:old.show_sensitive,theme:['dark','light','system'].includes(req.body.theme)?req.body.theme:old.theme,font:['default','serif','mono'].includes(req.body.font)?req.body.font:old.font};
    const r=await q('INSERT INTO account_settings(account_id,is_private,theme,font,show_sensitive) VALUES($1,$2,$3,$4,$5) ON CONFLICT(account_id) DO UPDATE SET is_private=EXCLUDED.is_private,theme=EXCLUDED.theme,font=EXCLUDED.font,show_sensitive=EXCLUDED.show_sensitive RETURNING is_private,theme,font,show_sensitive',[req.me.id,next.is_private,next.theme,next.font,next.show_sensitive]);res.json(r.rows[0]);
  });

  app.post('/api/features/reports',auth,async(req,res)=>{
    const kind=String(req.body.kind||''),targetId=validId(req.body.targetId),reason=String(req.body.reason||'').trim().slice(0,300);
    if(!['post','account','comment'].includes(kind)||!targetId||!reason)return fail(res,400,'Informe o conteúdo e o motivo da denúncia');
    const table=kind==='post'?'posts':kind==='comment'?'comments':'accounts';
    if(!(await q('SELECT 1 FROM '+table+' WHERE id=$1',[targetId])).rowCount)return fail(res,404,'Conteúdo não encontrado');
    await q('INSERT INTO reports(reporter_id,target_kind,target_id,reason) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[req.me.id,kind,targetId,reason]);res.json({ok:true});
  });
  app.get('/api/features/admin/reports',auth,async(req,res)=>{
    if(!admin(req.me.handle))return fail(res,403,'Acesso restrito à administração');
    const r=await q('SELECT r.id,r.target_kind,r.target_id,r.reason,r.status,r.created_at,a.handle AS reporter FROM reports r JOIN accounts a ON a.id=r.reporter_id ORDER BY r.created_at DESC LIMIT 200');res.json({items:r.rows});
  });


  for (const interaction of ['likes','reposts']) {
    app.get('/api/features/posts/:id/' + interaction, auth, async (req,res) => {
      const postId = validId(req.params.id);
      if (!postId) return fail(res,400,'Publicação inválida');
      if (!(await q('SELECT 1 FROM posts WHERE id=$1',[postId])).rowCount) return fail(res,404,'Publicação não encontrada');
      const table = interaction === 'likes' ? 'likes' : 'reposts';
      const rows = await q('SELECT a.handle,a.name,a.color,a.avatar_url FROM ' + table + ' x JOIN accounts a ON a.id=x.account_id WHERE x.post_id=$1 ORDER BY x.account_id DESC LIMIT 100',[postId]);
      res.set('Cache-Control','private, no-store');
      res.json({items:rows.rows,kind:interaction});
    });
  }


  app.get('/api/features/admin/status',auth,async(req,res)=>res.json({is_admin:admin(req.me.handle)}));
  app.get('/api/features/profile-history/:handle',auth,async(req,res)=>{
    const h=handle(req.params.handle);
    if(!validHandle(h))return fail(res,400,'Perfil inválido');
    const account=(await q('SELECT id FROM accounts WHERE handle=$1',[h])).rows[0];
    if(!account)return fail(res,404,'Perfil não encontrado');
    const rows=await q("SELECT field,old_value,new_value,created_at FROM profile_history WHERE account_id=$1 AND field<>'verified' ORDER BY created_at DESC LIMIT 30",[account.id]);
    res.set('Cache-Control','private, no-store');
    res.json({items:rows.rows});
  });
  app.post('/api/features/admin/accounts/:handle/verification',auth,async(req,res)=>{
    if(!admin(req.me.handle))return fail(res,403,'Acesso restrito à administração');
    if(typeof req.body.verified!=='boolean')return fail(res,400,'Estado do selo inválido');
    const h=handle(req.params.handle);
    const account=(await q('SELECT id,verified FROM accounts WHERE handle=$1',[h])).rows[0];
    if(!account)return fail(res,404,'Conta não encontrada');
    if(Boolean(account.verified)!==req.body.verified){
      await q('UPDATE accounts SET verified=$1 WHERE id=$2',[req.body.verified,account.id]);
      await q('INSERT INTO profile_history(account_id,field,old_value,new_value) VALUES($1,$2,$3,$4)',[account.id,'verified',String(Boolean(account.verified)),String(req.body.verified)]);
    }
    res.json({ok:true,verified:req.body.verified});
  });
  app.patch('/api/features/admin/reports/:id',auth,async(req,res)=>{
    if(!admin(req.me.handle))return fail(res,403,'Acesso restrito à administração');
    const id=validId(req.params.id),status=String(req.body.status||'');
    if(!id||!['reviewing','resolved','dismissed'].includes(status))return fail(res,400,'Estado da denúncia inválido');
    const r=await q('UPDATE reports SET status=$1 WHERE id=$2 RETURNING id,status',[status,id]);
    if(!r.rowCount)return fail(res,404,'Denúncia não encontrada');
    res.json(r.rows[0]);
  });

  app.get('/api/features/export',auth,async(req,res)=>{
    const uid=req.s.user_id;
    const [accounts,posts,follows,likes,comments,bookmarks,messages,drafts,scheduled]=await Promise.all([
      q('SELECT id,handle,name,bio,color,avatar_url,banner_url,created_at FROM accounts WHERE user_id=$1 ORDER BY id',[uid]),
      q('SELECT p.id,p.account_id,p.body,p.created_at FROM posts p JOIN accounts a ON a.id=p.account_id WHERE a.user_id=$1 ORDER BY p.id',[uid]),
      q('SELECT f.follower_id,f.followed_id FROM follows f JOIN accounts a ON a.id=f.follower_id WHERE a.user_id=$1 OR f.followed_id IN (SELECT id FROM accounts WHERE user_id=$1)',[uid]),
      q('SELECT l.account_id,l.post_id FROM likes l JOIN accounts a ON a.id=l.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT c.id,c.account_id,c.post_id,c.body,c.created_at FROM comments c JOIN accounts a ON a.id=c.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT b.account_id,b.post_id,b.created_at FROM bookmarks b JOIN accounts a ON a.id=b.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT m.from_id,m.to_id,m.body,m.created_at FROM messages m WHERE m.from_id IN (SELECT id FROM accounts WHERE user_id=$1) OR m.to_id IN (SELECT id FROM accounts WHERE user_id=$1) ORDER BY m.id',[uid]),
      q('SELECT d.account_id,d.body,d.created_at FROM drafts d JOIN accounts a ON a.id=d.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT s.account_id,s.body,s.publish_at,s.created_at FROM scheduled_posts s JOIN accounts a ON a.id=s.account_id WHERE a.user_id=$1',[uid])
    ]);
    res.setHeader('Content-Disposition','attachment; filename="r-dados-pessoais.json"');res.setHeader('Cache-Control','private, no-store');
    res.json({exported_at:new Date().toISOString(),accounts:accounts.rows,posts:posts.rows,follows:follows.rows,likes:likes.rows,comments:comments.rows,bookmarks:bookmarks.rows,messages:messages.rows,drafts:drafts.rows,scheduled_posts:scheduled.rows});
  });
};
+(params.length+1)+'::date');
    }
    if(to){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(to))return fail(res,400,'Data final inválida');
      params.push(to);conditions.push('p.created_at < (
    const r=await q("SELECT tag,COUNT(*)::int AS posts FROM (SELECT lower(m[1]) AS tag FROM posts p CROSS JOIN LATERAL regexp_matches(p.body,'#([[:alnum:]_]{2,30})','g') AS m WHERE p.created_at>NOW()-INTERVAL '7 days') tags GROUP BY tag ORDER BY posts DESC,tag LIMIT 12");
    res.json({items:r.rows});
  });
  app.get('/api/features/hashtag/:tag',auth,async(req,res)=>{
    const tag=String(req.params.tag||'').toLowerCase().replace(/^#/,'');if(!/^[a-z0-9_]{2,30}$/.test(tag))return fail(res,400,'Hashtag inválida');
    const r=await q("SELECT p.id,p.body,(p.image_url IS NOT NULL) AS has_image,p.created_at,a.handle,a.name,a.color,a.avatar_url FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.body ILIKE $1 ORDER BY p.created_at DESC,p.id DESC LIMIT 50",['%#'+tag+'%']);res.json({tag,items:r.rows});
  });

  app.get('/api/features/settings',auth,async(req,res)=>{
    const row=(await q('SELECT is_private,theme,font,show_sensitive FROM account_settings WHERE account_id=$1',[req.me.id])).rows[0];
    res.json(row||{is_private:false,theme:'dark',font:'default',show_sensitive:false});
  });
  app.patch('/api/features/settings',auth,async(req,res)=>{
    const old=(await q('SELECT is_private,theme,font,show_sensitive FROM account_settings WHERE account_id=$1',[req.me.id])).rows[0]||{is_private:false,theme:'dark',font:'default',show_sensitive:false};
    const next={is_private:typeof req.body.is_private==='boolean'?req.body.is_private:old.is_private,show_sensitive:typeof req.body.show_sensitive==='boolean'?req.body.show_sensitive:old.show_sensitive,theme:['dark','light','system'].includes(req.body.theme)?req.body.theme:old.theme,font:['default','serif','mono'].includes(req.body.font)?req.body.font:old.font};
    const r=await q('INSERT INTO account_settings(account_id,is_private,theme,font,show_sensitive) VALUES($1,$2,$3,$4,$5) ON CONFLICT(account_id) DO UPDATE SET is_private=EXCLUDED.is_private,theme=EXCLUDED.theme,font=EXCLUDED.font,show_sensitive=EXCLUDED.show_sensitive RETURNING is_private,theme,font,show_sensitive',[req.me.id,next.is_private,next.theme,next.font,next.show_sensitive]);res.json(r.rows[0]);
  });

  app.post('/api/features/reports',auth,async(req,res)=>{
    const kind=String(req.body.kind||''),targetId=validId(req.body.targetId),reason=String(req.body.reason||'').trim().slice(0,300);
    if(!['post','account','comment'].includes(kind)||!targetId||!reason)return fail(res,400,'Informe o conteúdo e o motivo da denúncia');
    const table=kind==='post'?'posts':kind==='comment'?'comments':'accounts';
    if(!(await q('SELECT 1 FROM '+table+' WHERE id=$1',[targetId])).rowCount)return fail(res,404,'Conteúdo não encontrado');
    await q('INSERT INTO reports(reporter_id,target_kind,target_id,reason) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[req.me.id,kind,targetId,reason]);res.json({ok:true});
  });
  app.get('/api/features/admin/reports',auth,async(req,res)=>{
    if(!admin(req.me.handle))return fail(res,403,'Acesso restrito à administração');
    const r=await q('SELECT r.id,r.target_kind,r.target_id,r.reason,r.status,r.created_at,a.handle AS reporter FROM reports r JOIN accounts a ON a.id=r.reporter_id ORDER BY r.created_at DESC LIMIT 200');res.json({items:r.rows});
  });


  for (const interaction of ['likes','reposts']) {
    app.get('/api/features/posts/:id/' + interaction, auth, async (req,res) => {
      const postId = validId(req.params.id);
      if (!postId) return fail(res,400,'Publicação inválida');
      if (!(await q('SELECT 1 FROM posts WHERE id=$1',[postId])).rowCount) return fail(res,404,'Publicação não encontrada');
      const table = interaction === 'likes' ? 'likes' : 'reposts';
      const rows = await q('SELECT a.handle,a.name,a.color,a.avatar_url FROM ' + table + ' x JOIN accounts a ON a.id=x.account_id WHERE x.post_id=$1 ORDER BY x.account_id DESC LIMIT 100',[postId]);
      res.set('Cache-Control','private, no-store');
      res.json({items:rows.rows,kind:interaction});
    });
  }


  app.get('/api/features/admin/status',auth,async(req,res)=>res.json({is_admin:admin(req.me.handle)}));
  app.get('/api/features/profile-history/:handle',auth,async(req,res)=>{
    const h=handle(req.params.handle);
    if(!validHandle(h))return fail(res,400,'Perfil inválido');
    const account=(await q('SELECT id FROM accounts WHERE handle=$1',[h])).rows[0];
    if(!account)return fail(res,404,'Perfil não encontrado');
    const rows=await q("SELECT field,old_value,new_value,created_at FROM profile_history WHERE account_id=$1 AND field<>'verified' ORDER BY created_at DESC LIMIT 30",[account.id]);
    res.set('Cache-Control','private, no-store');
    res.json({items:rows.rows});
  });
  app.post('/api/features/admin/accounts/:handle/verification',auth,async(req,res)=>{
    if(!admin(req.me.handle))return fail(res,403,'Acesso restrito à administração');
    if(typeof req.body.verified!=='boolean')return fail(res,400,'Estado do selo inválido');
    const h=handle(req.params.handle);
    const account=(await q('SELECT id,verified FROM accounts WHERE handle=$1',[h])).rows[0];
    if(!account)return fail(res,404,'Conta não encontrada');
    if(Boolean(account.verified)!==req.body.verified){
      await q('UPDATE accounts SET verified=$1 WHERE id=$2',[req.body.verified,account.id]);
      await q('INSERT INTO profile_history(account_id,field,old_value,new_value) VALUES($1,$2,$3,$4)',[account.id,'verified',String(Boolean(account.verified)),String(req.body.verified)]);
    }
    res.json({ok:true,verified:req.body.verified});
  });
  app.patch('/api/features/admin/reports/:id',auth,async(req,res)=>{
    if(!admin(req.me.handle))return fail(res,403,'Acesso restrito à administração');
    const id=validId(req.params.id),status=String(req.body.status||'');
    if(!id||!['reviewing','resolved','dismissed'].includes(status))return fail(res,400,'Estado da denúncia inválido');
    const r=await q('UPDATE reports SET status=$1 WHERE id=$2 RETURNING id,status',[status,id]);
    if(!r.rowCount)return fail(res,404,'Denúncia não encontrada');
    res.json(r.rows[0]);
  });

  app.get('/api/features/export',auth,async(req,res)=>{
    const uid=req.s.user_id;
    const [accounts,posts,follows,likes,comments,bookmarks,messages,drafts,scheduled]=await Promise.all([
      q('SELECT id,handle,name,bio,color,avatar_url,banner_url,created_at FROM accounts WHERE user_id=$1 ORDER BY id',[uid]),
      q('SELECT p.id,p.account_id,p.body,p.created_at FROM posts p JOIN accounts a ON a.id=p.account_id WHERE a.user_id=$1 ORDER BY p.id',[uid]),
      q('SELECT f.follower_id,f.followed_id FROM follows f JOIN accounts a ON a.id=f.follower_id WHERE a.user_id=$1 OR f.followed_id IN (SELECT id FROM accounts WHERE user_id=$1)',[uid]),
      q('SELECT l.account_id,l.post_id FROM likes l JOIN accounts a ON a.id=l.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT c.id,c.account_id,c.post_id,c.body,c.created_at FROM comments c JOIN accounts a ON a.id=c.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT b.account_id,b.post_id,b.created_at FROM bookmarks b JOIN accounts a ON a.id=b.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT m.from_id,m.to_id,m.body,m.created_at FROM messages m WHERE m.from_id IN (SELECT id FROM accounts WHERE user_id=$1) OR m.to_id IN (SELECT id FROM accounts WHERE user_id=$1) ORDER BY m.id',[uid]),
      q('SELECT d.account_id,d.body,d.created_at FROM drafts d JOIN accounts a ON a.id=d.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT s.account_id,s.body,s.publish_at,s.created_at FROM scheduled_posts s JOIN accounts a ON a.id=s.account_id WHERE a.user_id=$1',[uid])
    ]);
    res.setHeader('Content-Disposition','attachment; filename="r-dados-pessoais.json"');res.setHeader('Cache-Control','private, no-store');
    res.json({exported_at:new Date().toISOString(),accounts:accounts.rows,posts:posts.rows,follows:follows.rows,likes:likes.rows,comments:comments.rows,bookmarks:bookmarks.rows,messages:messages.rows,drafts:drafts.rows,scheduled_posts:scheduled.rows});
  });
};
+(params.length+1)+'::date + INTERVAL \'1 day\')');
    }
    if(from&&to&&from>to)return fail(res,400,'O período de datas é inválido');
    const postQuery=type==='people'?Promise.resolve([]):posts(req.me.id,'WHERE '+conditions.join(' AND '),params);
    const [accounts,postRows]=await Promise.all([accountQuery,postQuery]);
    res.set('Cache-Control','private, no-store');
    res.json({accounts:accounts.rows,posts:postRows});
  });
  app.get('/api/features/likes/:handle',auth,async(req,res)=>{
    const h=handle(req.params.handle);
    if(!validHandle(h))return fail(res,400,'Perfil inválido');
    const account=(await q('SELECT id FROM accounts WHERE handle=$1',[h])).rows[0];
    if(!account)return fail(res,404,'Perfil não encontrado');
    const rows=await posts(req.me.id,'WHERE p.id IN (SELECT post_id FROM likes WHERE account_id=$2) AND NOT EXISTS(SELECT 1 FROM account_relations ar WHERE ar.account_id=$1 AND ar.target_id=p.account_id AND ar.kind IN (\\'block\\',\\'mute\\'))',[account.id]);
    res.set('Cache-Control','private, no-store');
    res.json({items:rows});
  });

  app.get('/api/features/trends',auth,async(req,res)=>{
    const r=await q("SELECT tag,COUNT(*)::int AS posts FROM (SELECT lower(m[1]) AS tag FROM posts p CROSS JOIN LATERAL regexp_matches(p.body,'#([[:alnum:]_]{2,30})','g') AS m WHERE p.created_at>NOW()-INTERVAL '7 days') tags GROUP BY tag ORDER BY posts DESC,tag LIMIT 12");
    res.json({items:r.rows});
  });
  app.get('/api/features/hashtag/:tag',auth,async(req,res)=>{
    const tag=String(req.params.tag||'').toLowerCase().replace(/^#/,'');if(!/^[a-z0-9_]{2,30}$/.test(tag))return fail(res,400,'Hashtag inválida');
    const r=await q("SELECT p.id,p.body,(p.image_url IS NOT NULL) AS has_image,p.created_at,a.handle,a.name,a.color,a.avatar_url FROM posts p JOIN accounts a ON a.id=p.account_id WHERE p.body ILIKE $1 ORDER BY p.created_at DESC,p.id DESC LIMIT 50",['%#'+tag+'%']);res.json({tag,items:r.rows});
  });

  app.get('/api/features/settings',auth,async(req,res)=>{
    const row=(await q('SELECT is_private,theme,font,show_sensitive FROM account_settings WHERE account_id=$1',[req.me.id])).rows[0];
    res.json(row||{is_private:false,theme:'dark',font:'default',show_sensitive:false});
  });
  app.patch('/api/features/settings',auth,async(req,res)=>{
    const old=(await q('SELECT is_private,theme,font,show_sensitive FROM account_settings WHERE account_id=$1',[req.me.id])).rows[0]||{is_private:false,theme:'dark',font:'default',show_sensitive:false};
    const next={is_private:typeof req.body.is_private==='boolean'?req.body.is_private:old.is_private,show_sensitive:typeof req.body.show_sensitive==='boolean'?req.body.show_sensitive:old.show_sensitive,theme:['dark','light','system'].includes(req.body.theme)?req.body.theme:old.theme,font:['default','serif','mono'].includes(req.body.font)?req.body.font:old.font};
    const r=await q('INSERT INTO account_settings(account_id,is_private,theme,font,show_sensitive) VALUES($1,$2,$3,$4,$5) ON CONFLICT(account_id) DO UPDATE SET is_private=EXCLUDED.is_private,theme=EXCLUDED.theme,font=EXCLUDED.font,show_sensitive=EXCLUDED.show_sensitive RETURNING is_private,theme,font,show_sensitive',[req.me.id,next.is_private,next.theme,next.font,next.show_sensitive]);res.json(r.rows[0]);
  });

  app.post('/api/features/reports',auth,async(req,res)=>{
    const kind=String(req.body.kind||''),targetId=validId(req.body.targetId),reason=String(req.body.reason||'').trim().slice(0,300);
    if(!['post','account','comment'].includes(kind)||!targetId||!reason)return fail(res,400,'Informe o conteúdo e o motivo da denúncia');
    const table=kind==='post'?'posts':kind==='comment'?'comments':'accounts';
    if(!(await q('SELECT 1 FROM '+table+' WHERE id=$1',[targetId])).rowCount)return fail(res,404,'Conteúdo não encontrado');
    await q('INSERT INTO reports(reporter_id,target_kind,target_id,reason) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[req.me.id,kind,targetId,reason]);res.json({ok:true});
  });
  app.get('/api/features/admin/reports',auth,async(req,res)=>{
    if(!admin(req.me.handle))return fail(res,403,'Acesso restrito à administração');
    const r=await q('SELECT r.id,r.target_kind,r.target_id,r.reason,r.status,r.created_at,a.handle AS reporter FROM reports r JOIN accounts a ON a.id=r.reporter_id ORDER BY r.created_at DESC LIMIT 200');res.json({items:r.rows});
  });


  for (const interaction of ['likes','reposts']) {
    app.get('/api/features/posts/:id/' + interaction, auth, async (req,res) => {
      const postId = validId(req.params.id);
      if (!postId) return fail(res,400,'Publicação inválida');
      if (!(await q('SELECT 1 FROM posts WHERE id=$1',[postId])).rowCount) return fail(res,404,'Publicação não encontrada');
      const table = interaction === 'likes' ? 'likes' : 'reposts';
      const rows = await q('SELECT a.handle,a.name,a.color,a.avatar_url FROM ' + table + ' x JOIN accounts a ON a.id=x.account_id WHERE x.post_id=$1 ORDER BY x.account_id DESC LIMIT 100',[postId]);
      res.set('Cache-Control','private, no-store');
      res.json({items:rows.rows,kind:interaction});
    });
  }


  app.get('/api/features/admin/status',auth,async(req,res)=>res.json({is_admin:admin(req.me.handle)}));
  app.get('/api/features/profile-history/:handle',auth,async(req,res)=>{
    const h=handle(req.params.handle);
    if(!validHandle(h))return fail(res,400,'Perfil inválido');
    const account=(await q('SELECT id FROM accounts WHERE handle=$1',[h])).rows[0];
    if(!account)return fail(res,404,'Perfil não encontrado');
    const rows=await q("SELECT field,old_value,new_value,created_at FROM profile_history WHERE account_id=$1 AND field<>'verified' ORDER BY created_at DESC LIMIT 30",[account.id]);
    res.set('Cache-Control','private, no-store');
    res.json({items:rows.rows});
  });
  app.post('/api/features/admin/accounts/:handle/verification',auth,async(req,res)=>{
    if(!admin(req.me.handle))return fail(res,403,'Acesso restrito à administração');
    if(typeof req.body.verified!=='boolean')return fail(res,400,'Estado do selo inválido');
    const h=handle(req.params.handle);
    const account=(await q('SELECT id,verified FROM accounts WHERE handle=$1',[h])).rows[0];
    if(!account)return fail(res,404,'Conta não encontrada');
    if(Boolean(account.verified)!==req.body.verified){
      await q('UPDATE accounts SET verified=$1 WHERE id=$2',[req.body.verified,account.id]);
      await q('INSERT INTO profile_history(account_id,field,old_value,new_value) VALUES($1,$2,$3,$4)',[account.id,'verified',String(Boolean(account.verified)),String(req.body.verified)]);
    }
    res.json({ok:true,verified:req.body.verified});
  });
  app.patch('/api/features/admin/reports/:id',auth,async(req,res)=>{
    if(!admin(req.me.handle))return fail(res,403,'Acesso restrito à administração');
    const id=validId(req.params.id),status=String(req.body.status||'');
    if(!id||!['reviewing','resolved','dismissed'].includes(status))return fail(res,400,'Estado da denúncia inválido');
    const r=await q('UPDATE reports SET status=$1 WHERE id=$2 RETURNING id,status',[status,id]);
    if(!r.rowCount)return fail(res,404,'Denúncia não encontrada');
    res.json(r.rows[0]);
  });

  app.get('/api/features/export',auth,async(req,res)=>{
    const uid=req.s.user_id;
    const [accounts,posts,follows,likes,comments,bookmarks,messages,drafts,scheduled]=await Promise.all([
      q('SELECT id,handle,name,bio,color,avatar_url,banner_url,created_at FROM accounts WHERE user_id=$1 ORDER BY id',[uid]),
      q('SELECT p.id,p.account_id,p.body,p.created_at FROM posts p JOIN accounts a ON a.id=p.account_id WHERE a.user_id=$1 ORDER BY p.id',[uid]),
      q('SELECT f.follower_id,f.followed_id FROM follows f JOIN accounts a ON a.id=f.follower_id WHERE a.user_id=$1 OR f.followed_id IN (SELECT id FROM accounts WHERE user_id=$1)',[uid]),
      q('SELECT l.account_id,l.post_id FROM likes l JOIN accounts a ON a.id=l.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT c.id,c.account_id,c.post_id,c.body,c.created_at FROM comments c JOIN accounts a ON a.id=c.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT b.account_id,b.post_id,b.created_at FROM bookmarks b JOIN accounts a ON a.id=b.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT m.from_id,m.to_id,m.body,m.created_at FROM messages m WHERE m.from_id IN (SELECT id FROM accounts WHERE user_id=$1) OR m.to_id IN (SELECT id FROM accounts WHERE user_id=$1) ORDER BY m.id',[uid]),
      q('SELECT d.account_id,d.body,d.created_at FROM drafts d JOIN accounts a ON a.id=d.account_id WHERE a.user_id=$1',[uid]),
      q('SELECT s.account_id,s.body,s.publish_at,s.created_at FROM scheduled_posts s JOIN accounts a ON a.id=s.account_id WHERE a.user_id=$1',[uid])
    ]);
    res.setHeader('Content-Disposition','attachment; filename="r-dados-pessoais.json"');res.setHeader('Cache-Control','private, no-store');
    res.json({exported_at:new Date().toISOString(),accounts:accounts.rows,posts:posts.rows,follows:follows.rows,likes:likes.rows,comments:comments.rows,bookmarks:bookmarks.rows,messages:messages.rows,drafts:drafts.rows,scheduled_posts:scheduled.rows});
  });
};
