(() => {
  'use strict';
  const $=(s,r=document)=>r.querySelector(s);
  const $$=(s,r=document)=>Array.from(r.querySelectorAll(s));
  const esc=(v)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const profileCacheDelete=()=>{try{const active=me?.accounts?.find(a=>String(a.id)===String(me.active));if(active?.handle&&typeof profileCache!=='undefined')profileCache.delete(active.handle.toLowerCase());window.dispatchEvent(new Event('hashchange'));}catch{}};
  const coreApi=async(path,method='GET',body)=>{
    const response=await fetch('/api'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(data.error||'Não foi possível concluir a operação.');
    return data;
  };
  const api=async(path,method='GET',body)=>{
    const r=await fetch('/api/features'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
    const data=await r.json().catch(()=>({}));
    if(!r.ok)throw Error(data.error||'Não foi possível concluir a operação.');
    return data;
  };
  const dlg=$('#dlg');
  let me=null,pinnedId=null,observer=null,meLoading=false,dmReply=null,showSensitive=false;
  const pinnedLoaded=new WeakSet();
  async function ensureMe(){if(me||meLoading)return;meLoading=true;await loadMe();meLoading=false;if(me)scan();}
  const open=(title,content)=>{
    dlg.className='feature-dialog';
    dlg.innerHTML='<div class="feature-dialog-head"><h2>'+esc(title)+'</h2><button type="button" data-feature-close aria-label="Fechar">×</button></div><div class="feature-dialog-body">'+content+'</div>';
    if(!dlg.open)dlg.showModal();
  };
  const close=()=>{if(dlg.open)dlg.close()};
  const error=(form,message)=>{const el=$('.err',form);if(el)el.textContent=message;else alert(message)};
  const input=(name,label,placeholder='',type='text')=>'<label class="feature-field"><span>'+esc(label)+'</span><input name="'+esc(name)+'" type="'+type+'" placeholder="'+esc(placeholder)+'" required></label>';
  const submit=(label)=>'<div class="err" role="alert"></div><button class="btn feature-submit" type="submit">'+esc(label)+'</button>';
  const loadMe=async()=>{try{const r=await fetch('/api/me');if(r.ok){me=await r.json();return me;}}catch{}return null;};

  async function trends(){
    const box=$('#r-feature-trends');if(!box)return;
    try{
      const data=await api('/trends');
      box.innerHTML=data.items.length?data.items.map(x=>'<a class="feature-trend" href="#/hashtag/'+encodeURIComponent(x.tag)+'"><b>#'+esc(x.tag)+'</b><small>'+x.posts+' posts</small></a>').join(''):'<p class="mu">Ainda não há hashtags em alta.</p>';
    }catch{box.innerHTML='<p class="mu">Tendências indisponíveis.</p>';}
  }
  async function featureMenu(){
    let adminButton='';
    try{const status=await api('/admin/status');if(status.is_admin)adminButton='<button data-feature-action="admin">Administração</button>';}catch{}
    open('Ferramentas do R','<div class="feature-tool-grid feature-modal-tools"><button data-feature-action="for-you">Para você</button><button data-feature-action="poll">Criar enquete</button><button data-feature-action="drafts">Rascunhos</button><button data-feature-action="schedule">Agendar post</button><button data-feature-action="lists">Listas</button><button data-feature-action="communities">Comunidades</button><button data-feature-action="moderation">Bloqueios e silenciados</button><button data-feature-action="requests">Solicitações</button><button data-feature-action="settings">Configurações</button><button data-feature-action="2fa">Autenticação em duas etapas</button><button data-feature-action="export">Exportar meus dados</button><button data-feature-action="muted-conversations">Conversas silenciadas</button>'+adminButton+'</div><p class="feature-note">Recursos sociais e opções da conta.</p>');
  }
  function toolsPanel(){
    const right=$('#right');if(!right)return;
    const existing=$('#r-feature-tools'),footer=$('.right-footer',right);
    if(existing){
      if(footer&&existing.nextElementSibling!==footer)right.insertBefore(existing,footer);
      return;
    }
    const html='<section class="box feature-tools" id="r-feature-tools"><h2>Ferramentas do R</h2><div class="feature-tool-grid"><button data-feature-action="poll">Criar enquete</button><button data-feature-action="drafts">Rascunhos</button><button data-feature-action="schedule">Agendar post</button><button data-feature-action="lists">Listas</button><button data-feature-action="moderation">Bloqueios</button><button data-feature-action="settings">Configurações</button><button data-feature-action="export">Exportar dados</button></div><div class="feature-trends-title">Tendências · 7 dias</div><div id="r-feature-trends"><p class="mu">Carregando…</p></div></section>';
    if(footer)footer.insertAdjacentHTML('beforebegin',html);else right.insertAdjacentHTML('beforeend',html);
    trends();
  }
  window.addEventListener('r:right-updated',toolsPanel);
  async function pollDialog(){
    open('Criar enquete','<form data-feature-form="poll"><label class="feature-field"><span>Pergunta</span><textarea name="body" maxlength="280" rows="3" placeholder="Faça uma pergunta…" required></textarea></label><div class="feature-option-fields"><label class="feature-field"><span>Opção 1</span><input name="option1" maxlength="40" required></label><label class="feature-field"><span>Opção 2</span><input name="option2" maxlength="40" required></label><label class="feature-field"><span>Opção 3 (opcional)</span><input name="option3" maxlength="40"></label><label class="feature-field"><span>Opção 4 (opcional)</span><input name="option4" maxlength="40"></label></div><label class="feature-field"><span>Duração</span><select name="durationHours"><option value="24">1 dia</option><option value="1">1 hora</option><option value="6">6 horas</option><option value="12">12 horas</option><option value="72">3 dias</option><option value="168">7 dias</option></select></label>'+submit('Publicar enquete')+'</form>');
  }
  async function draftsDialog(){
    const data=await api('/drafts');
    open('Rascunhos',data.items.length?'<div class="feature-items">'+data.items.map(x=>'<article class="feature-item"><p>'+esc(x.body)+'</p><small>'+new Date(x.updated_at).toLocaleString('pt-BR')+'</small><div><button data-feature-use-draft="'+x.id+'">Continuar</button><button data-feature-delete-draft="'+x.id+'">Excluir</button></div></article>').join('')+'</div>':'<p class="mu">Você ainda não salvou rascunhos.</p>');
  }
  async function scheduleDialog(){
    open('Agendar publicação','<form data-feature-form="schedule"><label class="feature-field"><span>Texto do post</span><textarea name="body" maxlength="280" rows="4" required placeholder="O que será publicado?"></textarea></label><label class="feature-field"><span>Data e hora</span><input name="publishAt" type="datetime-local" required></label>'+submit('Agendar')+'</form><div class="feature-separator"></div><h3>Agendamentos existentes</h3><div id="feature-schedules" class="feature-items"><p class="mu">Carregando…</p></div>');
    const data=await api('/scheduled');
    const list=$('#feature-schedules');if(!list)return;
    list.innerHTML=data.items.length?data.items.map(x=>'<article class="feature-item"><p>'+esc(x.body)+'</p><small>'+new Date(x.publish_at).toLocaleString('pt-BR')+'</small><div><button data-feature-cancel-schedule="'+x.id+'">Cancelar</button></div></article>').join(''):'<p class="mu">Nenhuma publicação agendada.</p>';
  }
  async function communitiesDialog(){
    const data=await api('/communities');
    open('Comunidades','<form data-feature-form="community-create">'+input('name','Nome','Ex.: Robótica')+'<label class="feature-field"><span>Descrição</span><textarea name="description" maxlength="240" rows="2" placeholder="Sobre a comunidade"></textarea></label>'+submit('Criar comunidade')+'</form><div class="feature-separator"></div><div class="feature-items">'+(data.items.length?data.items.map(c=>'<article class="feature-item"><b>'+esc(c.name)+'</b><small>/'+esc(c.slug)+' · '+c.member_count+' membros · '+c.post_count+' posts</small><p>'+esc(c.description)+'</p><div><button data-feature-community-open="'+esc(c.slug)+'">Abrir</button></div></article>').join(''):'<p class="mu">Nenhuma comunidade encontrada.</p>')+'</div>');
  }
  async function communityDetailDialog(slug){
    const data=await api('/communities/'+encodeURIComponent(slug));
    const c=data.community;
    const posts=data.posts.map(p=>'<article class="feature-item"><b>'+esc(p.name)+' · @'+esc(p.handle)+'</b><p>'+esc(p.body)+'</p><small>'+new Date(p.created_at).toLocaleString('pt-BR')+'</small><a href="#/post/'+p.id+'">Abrir publicação</a></article>').join('');
    const members=data.members.map(m=>'<span class="community-member">@'+esc(m.handle)+'</span>').join(' ');
    const actions=c.is_member?'<button type="button" data-feature-community-leave="'+esc(slug)+'">Sair da comunidade</button>':'<button type="button" data-feature-community-join="'+esc(slug)+'">Entrar na comunidade</button>';
    const composer=c.is_member?'<form data-feature-form="community-post" data-community="'+esc(slug)+'"><label class="feature-field"><span>Publicar na comunidade</span><textarea name="body" maxlength="280" rows="3" required></textarea></label>'+submit('Publicar')+'</form><div class="feature-separator"></div>':'';
    open(c.name,'<p>'+esc(c.description)+'</p><small>'+c.member_count+' membros</small><div class="feature-items">'+actions+'</div><div class="feature-separator"></div><h3>Membros</h3><div class="community-members">'+members+'</div><div class="feature-separator"></div>'+composer+'<h3>Publicações</h3><div class="feature-items">'+(posts||'<p class="mu">Nenhuma publicação ainda.</p>')+'</div>');
  }
  async function listsDialog(){
    const data=await api('/lists');
    open('Suas listas','<form data-feature-form="list">'+input('name','Nome da lista','Ex.: Amigos')+submit('Criar lista')+'</form><div class="feature-separator"></div><div class="feature-items">'+(data.items.length?data.items.map(x=>'<article class="feature-item"><b>'+esc(x.name)+'</b><small>'+x.members+' membros</small><div><button data-feature-open-list="'+x.id+'">Abrir</button><button data-feature-delete-list="'+x.id+'">Excluir</button></div></article>').join(''):'<p class="mu">Nenhuma lista criada.</p>')+'</div>');
  }
  async function listDetail(id){
    const data=await api('/lists/'+id);
    open(data.list.name,'<form data-feature-form="list-member" data-list="'+id+'">'+input('handle','Adicionar usuário','@usuario')+submit('Adicionar membro')+'</form><div class="feature-separator"></div><div class="feature-items">'+(data.members.length?data.members.map(x=>'<article class="feature-item"><b>'+esc(x.name)+'</b><small>@'+esc(x.handle)+'</small><div><button data-feature-remove-member="'+esc(x.handle)+'" data-list="'+id+'">Remover</button></div></article>'):'<p class="mu">Esta lista ainda está vazia.</p>')+'</div>');
  }
  async function mutedConversationsDialog(){
    const data=await api('/conversations/muted');
    const rows=data.items.map(x=>'<article class="feature-item"><b>'+esc(x.name)+'</b><small>@'+esc(x.handle)+'</small><div><button type="button" data-feature-unmute-conversation="'+esc(x.handle)+'">Reativar conversa</button></div></article>').join('');
    open('Conversas silenciadas',rows?'<div class="feature-items">'+rows+'</div>':'<p class="mu">Nenhuma conversa silenciada.</p>');
  }
  async function followRequestsDialog(){
    const data=await api('/follow-requests');
    const rows=data.items.map(x=>'<article class="feature-item feature-request"><div class="feature-person"><span class="feature-person-avatar" style="background:'+esc(x.color)+'">'+(x.avatar_url?'<img src="'+esc(x.avatar_url)+'" alt="">':esc(x.name.slice(0,1).toUpperCase()))+'</span><span><b>'+esc(x.name)+'</b><small>@'+esc(x.handle)+'</small></span></div><div><button type="button" data-follow-request-accept="'+x.id+'">Aceitar</button><button type="button" data-follow-request-reject="'+x.id+'">Recusar</button></div></article>').join('');
    open('Solicitações para seguir',rows?'<div class="feature-items">'+rows+'</div>':'<p class="mu">Nenhuma solicitação pendente.</p>');
  }
  async function moderationDialog(){
    const [blocks,mutes]=await Promise.all([api('/blocks'),api('/mutes')]);
    const make=(title,kind,items)=>'<h3>'+title+'</h3><div class="feature-items">'+(items.length?items.map(x=>'<article class="feature-item"><b>'+esc(x.name)+'</b><small>@'+esc(x.handle)+'</small><div><button data-feature-un'+kind+'="'+esc(x.handle)+'">Desfazer</button></div></article>'):'<p class="mu">Nenhuma conta nesta lista.</p>')+'</div>';
    open('Contas silenciadas e bloqueadas','<form data-feature-form="relation">'+input('handle','Adicionar conta','@usuario')+'<label class="feature-field"><span>Ação</span><select name="kind"><option value="mute">Silenciar</option><option value="block">Bloquear</option></select></label>'+submit('Aplicar')+'</form><div class="feature-separator"></div>'+make('Bloqueados','block',blocks.items)+make('Silenciados','mute',mutes.items));
  }
  async function twoFactorFlow(){
    const status=await coreApi('/auth/2fa/status');
    if(status.enabled){
      const password=prompt('Senha atual para desativar a autenticação em duas etapas:');
      if(!password)return;
      const code=prompt('Código de 6 dígitos do aplicativo autenticador:');
      if(!code)return;
      await coreApi('/auth/2fa/disable','POST',{password,code});
      alert('Autenticação em duas etapas desativada.');
      return;
    }
    const setup=await coreApi('/auth/2fa/setup','POST',{});
    alert('Adicione esta chave ao seu aplicativo autenticador (TOTP):\n\n'+setup.secret+'\n\nGuarde-a com segurança.');
    const code=prompt('Informe o código de 6 dígitos gerado pelo aplicativo para confirmar:');
    if(!code)return;
    await coreApi('/auth/2fa/enable','POST',{code});
    alert('Autenticação em duas etapas ativada. No próximo login será exigido o código do aplicativo.');
  }
  async function settingsDialog(){
    const s=await api('/settings');
    open('Configurações','<form data-feature-form="settings"><label class="feature-check"><input type="checkbox" name="is_private" '+(s.is_private?'checked':'')+'> Conta privada</label><label class="feature-check"><input type="checkbox" name="show_sensitive" '+(s.show_sensitive?'checked':'')+'> Exibir conteúdo sensível</label><label class="feature-field"><span>Tema</span><select name="theme"><option value="dark" '+(s.theme==='dark'?'selected':'')+'>Escuro</option><option value="light" '+(s.theme==='light'?'selected':'')+'>Claro</option><option value="system" '+(s.theme==='system'?'selected':'')+'>Sistema</option></select></label><label class="feature-field"><span>Fonte</span><select name="font"><option value="default" '+(s.font==='default'?'selected':'')+'>Padrão</option><option value="serif" '+(s.font==='serif'?'selected':'')+'>Serifada</option><option value="mono" '+(s.font==='mono'?'selected':'')+'>Monoespaçada</option></select></label>'+submit('Salvar configurações')+'</form><p class="feature-note">Tema e fonte são aplicados neste navegador. Em conta privada, novos seguidores precisam de aprovação.</p>');
  }

  async function profileHistory(handle){
    const data=await api('/profile-history/'+encodeURIComponent(handle));
    const labels={name:'Nome',bio:'Biografia',location:'Localização',website:'Site',profile_theme:'Cor do perfil'};
    const rows=data.items.map(x=>'<article class="feature-item"><b>'+esc(labels[x.field]||x.field)+'</b><p class="feature-history-values">'+(x.old_value?'<span>'+esc(x.old_value)+'</span>':'<span class="mu">Vazio</span>')+' → '+(x.new_value?'<span>'+esc(x.new_value)+'</span>':'<span class="mu">Vazio</span>')+'</p><small>'+new Date(x.created_at).toLocaleString('pt-BR')+'</small></article>').join('');
    open('Histórico do perfil',rows?'<div class="feature-items">'+rows+'</div>':'<p class="mu">Nenhuma alteração registrada.</p>');
  }
  async function adminDialog(){
    const [data]=await Promise.all([api('/admin/reports')]);
    const rows=data.items.map(x=>'<article class="feature-item"><b>Denúncia #'+x.id+' · '+esc(x.target_kind)+' '+x.target_id+'</b><small>Por @'+esc(x.reporter)+' · '+new Date(x.created_at).toLocaleString('pt-BR')+'</small><p>'+esc(x.reason)+'</p><form data-feature-form="report-status" data-report-id="'+x.id+'"><select name="status"><option value="reviewing" '+(x.status==='reviewing'?'selected':'')+'>Em análise</option><option value="resolved" '+(x.status==='resolved'?'selected':'')+'>Resolvida</option><option value="dismissed" '+(x.status==='dismissed'?'selected':'')+'>Descartada</option></select><button class="feature-submit" type="submit">Atualizar denúncia</button></form></article>').join('');
    open('Administração','<form data-feature-form="admin-verify"><label class="feature-field"><span>Usuário</span><input name="handle" placeholder="@usuario" required></label><label class="feature-check"><input type="checkbox" name="verified"> Conceder selo verificado</label>'+submit('Atualizar verificação')+'</form><div class="feature-separator"></div><h3>Denúncias</h3><div class="feature-items">'+(rows||'<p class="mu">Nenhuma denúncia pendente.</p>')+'</div>');
  }
  async function interactionDialog(postId,kind){
    const data=await api('/posts/'+postId+'/'+kind);
    const title=kind==='likes'?'Curtiram esta publicação':'Repostaram esta publicação';
    const rows=data.items.map(x=>'<a class="feature-person" href="#/u/'+encodeURIComponent(x.handle)+'"><span class="feature-person-avatar" style="background:'+esc(x.color)+'">'+(x.avatar_url?'<img src="'+esc(x.avatar_url)+'" alt="">':esc(x.name.slice(0,1).toUpperCase()))+'</span><span><b>'+esc(x.name)+'</b><small>@'+esc(x.handle)+'</small></span></a>').join('');
    open(title,rows?'<div class="feature-people">'+rows+'</div>':'<p class="mu">Ninguém ainda.</p>');
  }

  async function report(kind,id){
    const reason=prompt('Descreva o motivo da denúncia:');
    if(!reason||!reason.trim())return;
    await api('/reports','POST',{kind,targetId:id,reason:reason.trim()});
    alert('Denúncia enviada.');
  }
  async function hashtag(tag){
    const data=await api('/hashtag/'+encodeURIComponent(tag));
    open('#'+data.tag,data.items.length?'<div class="feature-items">'+data.items.map(p=>'<article class="feature-item"><b>'+esc(p.name)+' · @'+esc(p.handle)+'</b><p>'+esc(p.body)+'</p><small>'+new Date(p.created_at).toLocaleString('pt-BR')+'</small></article>').join('')+'</div>':'<p class="mu">Nenhum post encontrado.</p>');
  }
  function applySettings(s){
    showSensitive=!!s.show_sensitive;
    $$('[data-sensitive="true"]').forEach(decorateSensitive);
    const theme=s.theme==='system'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):s.theme;
    document.documentElement.dataset.theme=theme;
    document.documentElement.dataset.font=s.font;
    document.documentElement.dataset.private=s.is_private?'true':'false';
  }
  function decorateText(root){
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode(node){
      if(!node.nodeValue||!/#([a-z0-9_]{2,30})/i.test(node.nodeValue))return NodeFilter.FILTER_REJECT;
      if(node.parentElement?.closest('a,button,script,style'))return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }});
    const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
    for(const node of nodes){
      const frag=document.createDocumentFragment(),re=/#([a-z0-9_]{2,30})/gi;let last=0,m;
      while((m=re.exec(node.nodeValue))){frag.append(document.createTextNode(node.nodeValue.slice(last,m.index)));const a=document.createElement('a');a.href='#/hashtag/'+encodeURIComponent(m[1].toLowerCase());a.className='feature-hashtag';a.textContent=m[0];frag.append(a);last=re.lastIndex;}
      frag.append(document.createTextNode(node.nodeValue.slice(last)));node.replaceWith(frag);
    }
  }
  function decorateSensitive(card){
    if(!card||card.dataset.sensitive!=='true')return;
    const contents=$$('.tx,.post-image',card);
    if(showSensitive){
      contents.forEach(node=>node.hidden=false);
      card.classList.remove('post-sensitive-hidden');
      $('[data-feature-reveal-sensitive]',card)?.remove();
      card.dataset.sensitiveRevealed='true';return;
    }
    if(card.dataset.sensitiveRevealed==='true')return;
    contents.forEach(node=>node.hidden=true);
    card.classList.add('post-sensitive-hidden');
    if(!$('[data-feature-reveal-sensitive]',card)){
      const button=document.createElement('button');button.type='button';button.className='post-sensitive-warning';button.dataset.featureRevealSensitive='1';
      button.textContent='Conteúdo sensível · Mostrar publicação';
      const header=$('.ph',card)||card.firstElementChild;
      if(header)header.after(button);else card.prepend(button);
    }
  }
  function decorateVideo(card){
    const url=card?.dataset.videoUrl;
    if(!url||$('.feature-video',card))return;
    if(!/^https:\/\/(?:www\.youtube\.com\/embed\/[A-Za-z0-9_-]{11}|player\.vimeo\.com\/video\/\d{5,12})$/.test(url))return;
    const frame=document.createElement('div');frame.className='feature-video';
    const iframe=document.createElement('iframe');iframe.src=url;iframe.title='Vídeo incorporado';iframe.loading='lazy';iframe.allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';iframe.allowFullscreen=true;iframe.referrerPolicy='strict-origin-when-cross-origin';
    frame.appendChild(iframe);
    const text=$('.tx',card);if(text)text.after(frame);else card.appendChild(frame);
  }
  function decorateImageGallery(card){
    const count=Math.min(4,Math.max(1,Number(card?.dataset.imageCount||1)));
    const first=$('.post-image',card);
    if(!first||count<2||$('.post-gallery',card))return;
    const gallery=document.createElement('div');gallery.className='post-gallery multiple';
    first.before(gallery);gallery.appendChild(first);
    for(let index=1;index<count;index++){
      const img=document.createElement('img');img.className=first.className;img.loading='lazy';img.decoding='async';
      img.src='/api/posts/'+encodeURIComponent(card.dataset.postId)+'/images/'+index;
      img.alt='Imagem '+(index+1)+' da publicação';gallery.appendChild(img);
    }
  }
  async function decoratePost(card){
    const postId=card.dataset.postId;if(!postId||card.dataset.featureDecorated)return;
    card.dataset.featureDecorated='1';
    decorateImageGallery(card);
    decorateVideo(card);
    const postLocation=card.dataset.location;if(postLocation){const header=$('.ph',card);if(header&&!header.querySelector('.feature-post-location'))header.insertAdjacentHTML('beforeend','<span class="feature-post-location">⌖ '+esc(postLocation)+'</span>');}
    decorateSensitive(card);
    const text=$('.tx',card);if(text)decorateText(text);
    if(me&&card.querySelector('.ph a.nm')?.getAttribute('href')==='#/u/'+me.accounts.find(a=>String(a.id)===String(me.active))?.handle){
      const actions=$('.post-owner-actions',card);
      if(actions&&!actions.querySelector('[data-feature-pin]')){
        if(pinnedId===null){try{const p=await api('/pinned/'+me.accounts.find(a=>String(a.id)===String(me.active)).handle);pinnedId=p.post?.id?String(p.post.id):'';}catch{pinnedId='';}}
        actions.insertAdjacentHTML('beforeend','<button type="button" data-feature-pin="'+postId+'">'+(pinnedId===String(postId)?'Desafixar':'Fixar')+'</button>');
      }
    }else if(!$('.feature-report-button',card)){
      const actions=$('.post-actions',card);if(actions)actions.insertAdjacentHTML('beforeend','<button class="feature-report-button" type="button" data-feature-report-post="'+postId+'" title="Denunciar publicação">Denunciar</button>');
    }

    const actionBar=$('.post-actions',card);
    if(actionBar&&!actionBar.querySelector('[data-feature-likes]')){
      const buttons=$('.act',actionBar);
      const repostCount=buttons[1]?.querySelector('span')?.textContent||'0';
      const likeCount=buttons[2]?.querySelector('span')?.textContent||'0';
      actionBar.insertAdjacentHTML('beforeend','<button type="button" class="feature-interaction-count" data-feature-likes="'+postId+'">Curtidas '+esc(likeCount)+'</button><button type="button" class="feature-interaction-count" data-feature-reposts="'+postId+'">Reposts '+esc(repostCount)+'</button>');
    }
    if(card.dataset.hasPoll==='true'){
    try{
      const poll=await api('/polls/'+postId);
      const box=document.createElement('section');box.className='feature-poll';
      const total=Number(poll.total||0),voted=!!poll.my_vote,expired=!!poll.expired;
      box.innerHTML='<div class="feature-poll-options">'+poll.options.map(o=>{
        const pct=total?Math.round(o.votes*100/total):0;
        if(!voted&&!expired)return '<button type="button" class="feature-poll-choice" data-feature-vote="'+o.id+'" data-poll-post="'+postId+'">'+esc(o.label)+'</button>';
        return '<div class="feature-poll-result"><div class="feature-poll-result-top"><span>'+esc(o.label)+'</span><b>'+pct+'%</b></div><div class="feature-poll-track"><i style="width:'+pct+'%"></i></div></div>';
      }).join('')+'</div><small>'+total+' voto(s) · '+(expired?'Enquete encerrada':voted?'Você votou':'Escolha uma opção')+'</small>';
      const pb=$('.pb',card);const postActions=$('.post-actions',card);if(pb)pb.insertBefore(box,postActions||null);
    }catch{}

    }  }
  async function applyPinned(handle){
    const wrapper=$('#profile-feature-posts');
    if(!wrapper||!handle||pinnedLoaded.has(wrapper))return;
    pinnedLoaded.add(wrapper);
    $$('.feature-pinned-post',wrapper ).forEach(card=>{card.classList.remove('feature-pinned-post');$('.feature-pinned-label',card)?.remove();});
    const result=await api('/pinned/'+encodeURIComponent(handle));
    if(!result.post?.id)return;
    let card=$('.post[data-post-id="'+result.post.id+'"]',wrapper);
    if(!card){
      const response=await fetch('/api/posts/'+encodeURIComponent(result.post.id));
      if(!response.ok)return;
      const data=await response.json();
      wrapper.insertAdjacentHTML('afterbegin',postH(data));
      card=$('.post[data-post-id="'+result.post.id+'"]',wrapper);
      if(card)decoratePost(card);
    }else wrapper.prepend(card);
    if(card){
      card.classList.add('feature-pinned-post');
      const header=$('.ph',card);
      if(header&&!$('.feature-pinned-label',header))header.insertAdjacentHTML('beforeend','<span class="feature-pinned-label">Fixado</span>');
    }
  }
  function decorateChatMessages(){
    const chat=$('.chat');if(!chat)return;
    $$('.bub[data-message-id]',chat ).forEach(bubble=>{
      const id=bubble.dataset.messageId;
      if(!bubble.querySelector('[data-feature-message-actions]')){
        const mine=bubble.classList.contains('me'),deleted=!!bubble.querySelector('i');
        const actions=document.createElement('div');actions.className='dm-message-actions';actions.dataset.featureMessageActions='1';
        const groupId=chat.dataset.groupId;
        actions.innerHTML=(groupId?'':'<button type="button" data-feature-message-reply="'+id+'" title="Responder">↩</button>')+
          '<button type="button" data-feature-message-reaction="'+id+'" data-emoji="❤️" title="Curtir mensagem">❤️</button>'+
          '<button type="button" data-feature-message-reaction="'+id+'" data-emoji="😂" title="Rir">😂</button>'+
          (mine&&!deleted?'<button type="button" data-feature-message-delete="'+id+'" title="Apagar mensagem">Excluir</button>':'');
        bubble.appendChild(actions);
      }
    });
    const form=$('.send',chat),preview=$('#dm-reply-preview'),hidden=$('#dm-reply-id');
    if(form&&preview&&hidden){
      if(dmReply){hidden.value=dmReply.id;preview.hidden=false;preview.innerHTML='<span>Respondendo: '+esc(dmReply.text.slice(0,100))+'</span><button type="button" data-feature-clear-reply aria-label="Cancelar resposta">×</button>';}
      else{hidden.value='';preview.hidden=true;preview.textContent='';}
    }
    const top=$('.top');
    if(!chat.dataset.groupId&&top&&!top.querySelector('[data-feature-conversation-mute]')){
      const header=top.querySelector('h1');
      if(header)header.insertAdjacentHTML('beforeend','<button type="button" class="feature-chat-mute" data-feature-conversation-mute>Silenciar conversa</button>');
    }
  }
  function decorateDmSearch(){
    const view=$('#view');
    if(!view||location.hash.split('/')[1]!=='messages'||location.hash.split('/')[2])return;
    if($('#feature-dm-search'))return;
    const top=$('.top',view);if(!top)return;
    const wrap=document.createElement('section');
    wrap.id='feature-dm-search';
    wrap.className='feature-dm-search';
    wrap.innerHTML='<label for="feature-dm-query">Buscar nas mensagens</label><input id="feature-dm-query" type="search" placeholder="Digite para buscar…" autocomplete="off"><div id="feature-dm-results"></div>';
    top.after(wrap);
    let timer=null,sequence=0;
    $('#feature-dm-query',wrap).addEventListener('input',event=>{
      clearTimeout(timer);
      const q=event.target.value.trim(),request=++sequence;
      timer=setTimeout(async()=>{
        const result=$('#feature-dm-results',wrap);
        if(!q){if(result)result.innerHTML='';return;}
        try{
          const data=await api('/messages/search?q='+encodeURIComponent(q));
          if(request!==sequence||!result?.isConnected)return;
          result.innerHTML=data.items.length?data.items.map(x=>'<a class="feature-dm-result" href="#/messages/'+encodeURIComponent(x.handle)+'"><b>@'+esc(x.handle)+'</b><span>'+esc(x.body)+'</span><small>'+new Date(x.created_at).toLocaleString('pt-BR')+'</small></a>').join(''):'<p class="mu">Nenhuma mensagem encontrada.</p>';
        }catch(error){if(result?.isConnected)result.innerHTML='<p class="err">'+esc(error.message)+'</p>';}
      },250);
    });
  }
  function scan(){
    if(!me&&$('#right'))ensureMe();
    const nav=$('.nav');
    if(nav&&!nav.querySelector('[data-feature-action="menu"]'))nav.insertAdjacentHTML('beforeend','<button type="button" class="feature-nav-button" data-feature-action="menu"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="5" r="2"/><circle cx="12" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="12" cy="19" r="2"/><circle cx="19" cy="19" r="2"/></svg><span>Ferramentas</span></button>');
    const profileInfo=$('.pinfo');
    if(profileInfo&&!$('#profile-feature-tabs')){
      const first=profileInfo.nextElementSibling;
      if(first){
        const wrapper=document.createElement('div');
        wrapper.id='profile-feature-posts';
        wrapper.className='feature-profile-posts';
        let node=first;
        while(node){const next=node.nextElementSibling;wrapper.appendChild(node);node=next;}
        wrapper.dataset.postsHtml=wrapper.innerHTML;
        const handle=decodeURIComponent(location.hash.slice(4).split('/')[0]||'');
        const tabs=document.createElement('nav');
        tabs.id='profile-feature-tabs';
        tabs.className='feature-profile-tabs';
        tabs.setAttribute('aria-label','Publicações do perfil');
        tabs.innerHTML='<button type="button" class="active" data-feature-profile-tab="posts" data-profile-handle="'+esc(handle)+'">Posts</button><button type="button" data-feature-profile-tab="likes" data-profile-handle="'+esc(handle)+'">Curtidas</button>';
        profileInfo.after(tabs,wrapper);
      }
    }
    if(profileInfo&&!profileInfo.querySelector('[data-feature-action="profile-history"]')){
      const actions=$('.profile-actions',profileInfo),handle=decodeURIComponent(location.hash.slice(4).split('/')[0]||'');
      if(actions&&handle)actions.insertAdjacentHTML('beforeend','<button type="button" class="btn ghost feature-history-button" data-feature-action="profile-history" data-profile-handle="'+esc(handle)+'">Histórico</button>');
    }
    toolsPanel();
    if(profileInfo&&$('#profile-feature-posts')){const h=decodeURIComponent(location.hash.slice(4).split('/')[0]||'');applyPinned(h).catch(()=>{});}
    decorateChatMessages();
    decorateDmSearch();
    const composer=$('.composer .bar');if(composer&&!$('[data-feature-action="save-draft"]',composer))composer.insertAdjacentHTML('afterbegin','<button type="button" class="feature-save-draft" data-feature-action="save-draft">Salvar rascunho</button>');
    $$('.post[data-post-id]').forEach(decoratePost);
    $$( '.detail-post[data-post-id]' ).forEach(decorateImageGallery);
    $$( '.detail-post[data-post-id]' ).forEach(decorateVideo);
    $$( '.detail-post[data-post-id]' ).forEach(decorateSensitive);
    $$('.detail-post .tx').forEach(decorateText);
    $$('.post[data-post-id]').forEach(card=>{
      if(!$('.feature-report-button',card)&&card.querySelector('.post-actions')&&card.querySelector('.ph a.nm')?.getAttribute('href')!=='#/u/'+me?.accounts.find(a=>String(a.id)===String(me.active))?.handle){
        card.querySelector('.post-actions').insertAdjacentHTML('beforeend','<button class="feature-report-button" type="button" data-feature-report-post="'+card.dataset.postId+'">Denunciar</button>');
      }
    });
  }
  function observe(){
    if(observer)observer.disconnect();
    observer=new MutationObserver(()=>{if(scanQueued)return;scanQueued=true;requestAnimationFrame(()=>{scanQueued=false;scan();});});
    const view=$('#view');
    if(view)observer.observe(view,{childList:true,subtree:true});
    scan();
  }
  let scanQueued=false;

  document.addEventListener('click',async e=>{
    const action=e.target.closest('[data-feature-action]')?.dataset.featureAction;
    const target=e.target.closest('[data-feature-vote],[data-feature-pin],[data-feature-report-post],[data-feature-use-draft],[data-feature-delete-draft],[data-feature-cancel-schedule],[data-feature-open-list],[data-feature-delete-list],[data-feature-remove-member],[data-feature-unblock],[data-feature-unmute],[data-feature-close],[data-feature-likes],[data-feature-reposts],[data-feature-profile-tab],[data-follow-request-accept],[data-follow-request-reject],[data-feature-message-reply],[data-feature-message-reaction],[data-feature-message-delete],[data-feature-clear-reply],[data-feature-conversation-mute],[data-feature-unmute-conversation],[data-feature-community-open],[data-feature-community-join],[data-feature-community-leave],a[href^="#/hashtag/"]');
    if(!action&&!target)return;
    try{
      if(action==='menu'){featureMenu();return;}
      if(action==='profile-history'){await profileHistory(e.target.closest('[data-profile-handle]')?.dataset.profileHandle||decodeURIComponent(location.hash.slice(4).split('/')[0]||''));return;}
      if(action==='admin'){await adminDialog();return;}
      if(action==='for-you'){location.hash='#/for-you';return;}
      if(action==='poll'){await pollDialog();return;}
      if(action==='drafts'){await draftsDialog();return;}
      if(action==='schedule'){await scheduleDialog();return;}
      if(action==='lists'){await listsDialog();return;}
      if(action==='communities'){await communitiesDialog();return;}
      if(action==='moderation'){await moderationDialog();return;}
      if(action==='muted-conversations'){await mutedConversationsDialog();return;}
      if(action==='requests'){await followRequestsDialog();return;}
      if(action==='settings'){await settingsDialog();return;}
      if(action==='2fa'){await twoFactorFlow();return;}
      if(action==='export'){location.href='/api/features/export';return;}
      if(action==='save-draft'){
        const body=$('#pt')?.value?.trim()||'';if(!body)throw Error('Escreva algo no campo do post antes de salvar.');
        await api('/drafts','POST',{body});alert('Rascunho salvo.');return;
      }
      if(!target)return;
      if(target.hasAttribute('data-feature-message-reply')){
        const bubble=target.closest('.bub[data-message-id]');
        const bodyNode=bubble?.childNodes[1];
        const textNodes=Array.from(bubble?.childNodes||[]).filter(node=>node.nodeType===Node.TEXT_NODE).map(node=>node.textContent).join('').trim();
        dmReply={id:target.dataset.featureMessageReply,text:(textNodes||'Mensagem').trim()};
        decorateChatMessages();$('#mt')?.focus();return;
      }
      if(target.hasAttribute('data-feature-clear-reply')){dmReply=null;decorateChatMessages();return;}
      if(target.hasAttribute('data-feature-message-reaction')){
        const id=target.dataset.featureMessageReaction,handle=$('.send')?.dataset.h,groupId=$('.chat')?.dataset.groupId;if(!handle&&!groupId)return;
        if(groupId)await coreApi('/groups/'+encodeURIComponent(groupId)+'/messages/'+id+'/reaction','POST',{emoji:target.dataset.emoji});
        else await coreApi('/dm/'+encodeURIComponent(handle)+'/'+id+'/reaction','POST',{emoji:target.dataset.emoji});
        const box=$('.msgs');if(box)box.dataset.check='';return;
      }
      if(target.hasAttribute('data-feature-message-delete')){
        const id=target.dataset.featureMessageDelete,handle=$('.send')?.dataset.h,groupId=$('.chat')?.dataset.groupId;if(!handle&&!groupId)return;
        if(!confirm('Apagar esta mensagem?'))return;
        if(groupId)await coreApi('/groups/'+encodeURIComponent(groupId)+'/messages/'+id,'DELETE');
        else await coreApi('/dm/'+encodeURIComponent(handle)+'/'+id,'DELETE');
        const box=$('.msgs');if(box)box.dataset.check='';return;
      }
      if(target.hasAttribute('data-feature-unmute-conversation')){await api('/conversations/'+encodeURIComponent(target.dataset.featureUnmuteConversation)+'/mute','DELETE');await mutedConversationsDialog();return;}
      if(target.hasAttribute('data-feature-community-open')){await communityDetailDialog(target.dataset.featureCommunityOpen);return;}
      if(target.hasAttribute('data-feature-community-join')){await api('/communities/'+encodeURIComponent(target.dataset.featureCommunityJoin)+'/join','POST',{});await communityDetailDialog(target.dataset.featureCommunityJoin);return;}
      if(target.hasAttribute('data-feature-community-leave')){await api('/communities/'+encodeURIComponent(target.dataset.featureCommunityLeave)+'/leave','DELETE');await communitiesDialog();return;}
      if(target.hasAttribute('data-feature-conversation-mute')){
        const handle=$('.send')?.dataset.h;if(!handle)return;
        await api('/conversations/'+encodeURIComponent(handle)+'/mute','POST',{});
        alert('Conversa silenciada.');location.hash='#/messages';return;
      }
      if(target.hasAttribute('data-feature-reveal-sensitive')){const card=target.closest('[data-sensitive="true"]');if(card){card.querySelectorAll('.tx,.post-image,.feature-video').forEach(node=>node.hidden=false);card.classList.remove('post-sensitive-hidden');card.dataset.sensitiveRevealed='true';target.remove();}return;}
      if(target.hasAttribute('data-feature-close')){close();return;}
      if(target.hasAttribute('data-feature-vote')){
        const result=await api('/polls/'+target.dataset.pollPost+'/vote','POST',{optionId:target.dataset.featureVote});
        const poll=await api('/polls/'+target.dataset.pollPost);
        const card=target.closest('.post');if(card){card.dataset.featureDecorated='';$('.feature-poll',card)?.remove();decoratePost(card);}
        return;
      }
      if(target.hasAttribute('data-feature-pin')){
        const result=await api('/posts/'+target.dataset.featurePin+'/pin','POST');pinnedId=result.pinned?target.dataset.featurePin:'';
        target.textContent=result.pinned?'Desafixar':'Fixar';const h=decodeURIComponent(location.hash.slice(4).split('/')[0]||''),wrapper=$('#profile-feature-posts');if(wrapper)pinnedLoaded.delete(wrapper);await applyPinned(h);return;
      }
      if(target.hasAttribute('data-feature-report-post')){await report('post',target.dataset.featureReportPost);return;}
      if(target.hasAttribute('data-feature-likes')){await interactionDialog(target.dataset.featureLikes,'likes');return;}
      if(target.hasAttribute('data-feature-profile-tab')){
        const wrapper=$('#profile-feature-posts'),tabs=$('#profile-feature-tabs button'),tab=target.dataset.featureProfileTab;
        tabs.forEach(button=>button.classList.toggle('active',button===target));
        if(!wrapper)return;
        if(tab==='posts'){wrapper.innerHTML=wrapper.dataset.postsHtml||'';$$('.post[data-post-id]',wrapper ).forEach(decoratePost);return;}
        const handle=target.dataset.profileHandle||decodeURIComponent(location.hash.slice(4).split('/')[0]||'');
        const result=await api('/likes/'+encodeURIComponent(handle));
        wrapper.innerHTML=result.items.length?result.items.map(postH).join(''):'<div class="empty">Esta conta ainda não curtiu publicações.</div>';
        $$('.post[data-post-id]',wrapper ).forEach(decoratePost);
        return;
      }
      if(target.hasAttribute('data-feature-reposts')){await interactionDialog(target.dataset.featureReposts,'reposts');return;}

      if(target.hasAttribute('data-feature-use-draft')){
        const rows=await api('/drafts');const draft=rows.items.find(x=>String(x.id)===target.dataset.featureUseDraft);if(!draft)return;
        close();if(!$('#pt'))location.hash='#/home';setTimeout(()=>{const field=$('#pt');if(field){field.value=draft.body;field.dispatchEvent(new Event('input',{bubbles:true}));field.focus();}},120);return;
      }
      if(target.hasAttribute('data-feature-delete-draft')){await api('/drafts/'+target.dataset.featureDeleteDraft,'DELETE');await draftsDialog();return;}
      if(target.hasAttribute('data-feature-cancel-schedule')){await api('/scheduled/'+target.dataset.featureCancelSchedule,'DELETE');await scheduleDialog();return;}
      if(target.hasAttribute('data-feature-open-list')){await listDetail(target.dataset.featureOpenList);return;}
      if(target.hasAttribute('data-feature-delete-list')){await api('/lists/'+target.dataset.featureDeleteList,'DELETE');await listsDialog();return;}
      if(target.hasAttribute('data-feature-remove-member')){await api('/lists/'+target.dataset.list+'/members/'+encodeURIComponent(target.dataset.featureRemoveMember),'DELETE');await listDetail(target.dataset.list);return;}
      if(target.hasAttribute('data-feature-unblock')){await api('/block/'+encodeURIComponent(target.dataset.featureUnblock),'DELETE');await moderationDialog();return;}
      if(target.hasAttribute('data-feature-unmute')){await api('/mute/'+encodeURIComponent(target.dataset.featureUnmute),'DELETE');await moderationDialog();return;}
      if(target.hasAttribute('data-follow-request-accept')){await api('/follow-requests/'+target.dataset.followRequestAccept+'/accept','POST',{});await followRequestsDialog();return;}
      if(target.hasAttribute('data-follow-request-reject')){await api('/follow-requests/'+target.dataset.followRequestReject+'/reject','POST',{});await followRequestsDialog();return;}

      if(target.matches('a[href^="#/hashtag/"]')){e.preventDefault();await hashtag(decodeURIComponent(target.getAttribute('href').split('/').pop()));return;}
    }catch(err){alert(err.message);}
  });

  window.addEventListener('r:dm-sent',()=>{dmReply=null;});
  document.addEventListener('submit',async e=>{
    const form=e.target;if(!form.matches('[data-feature-form]'))return;
    e.preventDefault();const data=Object.fromEntries(new FormData(form));
    const btn=$('button[type="submit"]',form);if(btn)btn.disabled=true;
    try{
      if(form.dataset.featureForm==='community-create'){
        await api('/communities','POST',{name:data.name,description:data.description||''});await communitiesDialog();
      }else if(form.dataset.featureForm==='community-post'){
        await api('/communities/'+encodeURIComponent(form.dataset.community)+'/posts','POST',{body:data.body});await communityDetailDialog(form.dataset.community);
      }else if(form.dataset.featureForm==='poll'){
        const options=[data.option1,data.option2,data.option3,data.option4].filter(x=>String(x||'').trim());
        const result=await api('/polls','POST',{body:data.body,options,durationHours:Number(data.durationHours)});
        close();location.hash='#/home';setTimeout(()=>window.dispatchEvent(new Event('hashchange')),80);
      }else if(form.dataset.featureForm==='schedule'){
        const date=new Date(data.publishAt);await api('/scheduled','POST',{body:data.body,publishAt:date.toISOString()});await scheduleDialog();
      }else if(form.dataset.featureForm==='list'){
        await api('/lists','POST',{name:data.name});await listsDialog();
      }else if(form.dataset.featureForm==='list-member'){
        await api('/lists/'+form.dataset.list+'/members','POST',{handle:data.handle});await listDetail(form.dataset.list);
      }else if(form.dataset.featureForm==='relation'){
        await api('/'+data.kind+'/'+encodeURIComponent(data.handle),'POST');await moderationDialog();
      }else if(form.dataset.featureForm==='settings'){
        const result=await api('/settings','PATCH',{is_private:form.elements.is_private.checked,show_sensitive:form.elements.show_sensitive.checked,theme:data.theme,font:data.font});applySettings(result);close();profileCacheDelete();

      }else if(form.dataset.featureForm==='admin-verify'){
        await api('/admin/accounts/'+encodeURIComponent(data.handle)+'/verification','POST',{verified:form.elements.verified.checked});await adminDialog();
      }else if(form.dataset.featureForm==='report-status'){
        await api('/admin/reports/'+form.dataset.reportId,'PATCH',{status:data.status});await adminDialog();
      }
    }catch(err){error(form,err.message);}finally{if(btn?.isConnected)btn.disabled=false;}
  });

  document.addEventListener('keydown',event=>{
    if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey)return;
    const active=document.activeElement;
    if(active&&(['INPUT','TEXTAREA','SELECT'].includes(active.tagName)||active.isContentEditable))return;
    if(dlg?.open&&event.key==='Escape'){close();return;}
    if(event.key==='/'){
      event.preventDefault();
      if(location.hash!=='#/search')location.hash='#/search';
      setTimeout(()=>$('#q')?.focus(),60);
    }else if(event.key.toLowerCase()==='n'){
      event.preventDefault();
      if(location.hash!=='#/home')location.hash='#/home';
      setTimeout(()=>$('#pt')?.focus(),60);
    }else if(event.key==='?'){
      event.preventDefault();
      open('Atalhos de teclado','<div class="feature-items"><p><kbd>/</kbd> Buscar</p><p><kbd>N</kbd> Nova publicação</p><p><kbd>Esc</kbd> Fechar janela</p></div>');
    }
  });
  document.addEventListener('DOMContentLoaded',async()=>{
    await loadMe();observe();
    if(me){try{applySettings(await api('/settings'));}catch{}}
  });
  if(document.readyState!=='loading'){loadMe().then(()=>{observe();if(me)api('/settings').then(applySettings).catch(()=>{});});}
})();
