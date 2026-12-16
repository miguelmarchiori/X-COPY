// R — frontend (SPA com rotas por hash). Sem frameworks.
const $ = (s, r = document) => r.querySelector(s);
const I = {
  home: '<path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  heart: '<path d="M12 21s-8-5.3-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.7-8 11-8 11z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  send: '<path d="m22 2-11 11M22 2l-7 20-4-9-9-4z"/>',
  comment: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"/>',
  repost: '<path d="m17 1 4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4m14-2v2a4 4 0 0 1-4 4H3"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  bookmark: '<path d="M6 4h12v17l-6-4-6 4z"/>',
  share: '<path d="M12 16V3m-5 5 5-5 5 5"/><path d="M5 12v8h14v-8"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
};
const ic = (n, c = '') => `<svg class="ic ${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n]}</svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mentionText = (value) => {
  const source = String(value ?? '');
  const pattern = /(^|[^A-Za-z0-9_])@([a-z0-9_]{3,15})(?![a-z0-9_])/gi;
  let html = '', last = 0, match;
  while ((match = pattern.exec(source))) {
    html += esc(source.slice(last, match.index)) + esc(match[1]) +
      `<a class="mention-link" href="#/u/${encodeURIComponent(match[2].toLowerCase())}">@${esc(match[2])}</a>`;
    last = pattern.lastIndex;
  }
  return html + esc(source.slice(last));
};
const av = (a, c = '') => `<span class="av ${c}" style="background:${esc(a.color)}" aria-hidden="true">${a.avatar_url ? `<img src="${esc(a.avatar_url)}" alt="" loading="lazy" decoding="async">` : esc(a.name[0].toUpperCase())}</span>`;
const when = (s) => { const d = new Date(s); return Number.isNaN(d.getTime()) ? new Date(String(s).replace(' ', 'T') + 'Z') : d; };
const ago = (s) => {
  const m = Math.max(0, (Date.now() - when(s)) / 60000);
  if (m < 1) return 'agora';
  if (m < 60) return `${Math.floor(m)}min`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return when(s).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
};
async function api(url, method = 'GET', body) {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && me) { me = null; authScreen(); } throw new Error(j.error || 'Erro inesperado'); }
  return j;
}

let messageRefresh = null;
let me = null, homeTab = 'all', timer = null, notificationTimer = null, viewVersion = 0, suggestionVersion = 0, suggestionsLoaded = false, postBack = '#/home', detailSort = 'relevant', feedCursor = null, feedBusy = false, feedObserver = null;
let mentionRequest = 0, mentionLookupTimer = null, mentionUI = { field: null, menu: null, items: [], index: 0, start: 0, end: 0 };
const profileCache = new Map(), profileRequests = new Map();
let postImageData = null, postImagesData = [], editPostImageState = { changed: false, data: null };
const cur = () => me.accounts.find((a) => a.id === me.active);

function hideMentionMenu() {
  clearTimeout(mentionLookupTimer);
  mentionLookupTimer = null;
  mentionRequest++;
  if (mentionUI.menu?.isConnected) {
    mentionUI.menu.hidden = true;
    mentionUI.menu.innerHTML = '';
  }
  mentionUI.field?.setAttribute('aria-expanded', 'false');
  mentionUI.field?.removeAttribute('aria-activedescendant');
  mentionUI = { field: null, menu: null, items: [], index: 0, start: 0, end: 0 };
}
function paintMentionSelection() {
  const menu = mentionUI.menu;
  if (!menu?.isConnected) return;
  menu.querySelectorAll('[data-mention-pick]').forEach((button, index) => {
    const active = index === mentionUI.index;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  const active = menu.querySelector('[data-mention-pick="' + mentionUI.index + '"]');
  if (active) {
    mentionUI.field?.setAttribute('aria-activedescendant', active.id);
    active.scrollIntoView({ block: 'nearest' });
  }
}
function renderMentionMenu(items) {
  const menu = mentionUI.menu;
  if (!menu?.isConnected) return;
  mentionUI.items = items;
  mentionUI.index = 0;
  if (!items.length) {
    hideMentionMenu();
    return;
  }
  menu.innerHTML = items.map((account, index) => `
    <button type="button" role="option" id="mention-option-${index}" class="mention-option" data-mention-pick="${index}" aria-selected="${index === 0}">
      ${av(account, 'sm')}
      <span class="mention-option-copy"><b>${esc(account.name)}</b><span class="mu">@${esc(account.handle)}</span></span>
    </button>`).join('');
  menu.hidden = false;
  mentionUI.field?.setAttribute('aria-expanded', 'true');
  paintMentionSelection();
}
function updateMentionSuggestions(field) {
  const wrap = field.closest('.mention-wrap');
  const menu = wrap?.querySelector('.mention-menu');
  if (!menu) { hideMentionMenu(); return; }
  const caret = field.selectionStart ?? field.value.length;
  const before = field.value.slice(0, caret);
  const match = /(^|[^A-Za-z0-9_])@([A-Za-z0-9_]{1,15})$/.exec(before);
  if (!match) { hideMentionMenu(); return; }
  const query = match[2];
  const start = caret - match[0].length + match[1].length;
  if (mentionUI.menu && mentionUI.menu !== menu) {
    mentionUI.menu.hidden = true;
    mentionUI.menu.innerHTML = '';
  }
  clearTimeout(mentionLookupTimer);
  const request = ++mentionRequest;
  mentionUI = { field, menu, items: [], index: 0, start, end: caret, query };
  menu.hidden = true;
  menu.innerHTML = '';
  field.setAttribute('aria-controls', menu.id || 'mention-suggestions');
  field.setAttribute('aria-expanded', 'false');
  mentionLookupTimer = setTimeout(async () => {
    try {
      const result = await api('/api/mentions?q=' + encodeURIComponent(query));
      if (request !== mentionRequest || mentionUI.field !== field || !field.isConnected || field.selectionStart !== caret) return;
      renderMentionMenu(result.accounts || []);
    } catch {
      if (request === mentionRequest) hideMentionMenu();
    }
  }, 140);
}
function chooseMention(index = mentionUI.index) {
  const state = mentionUI, field = state.field, account = state.items[index];
  if (!field?.isConnected || !account) return;
  const before = field.value.slice(0, state.start);
  const insert = '@' + account.handle + ' ';
  const suffix = field.value.slice(state.end);
  const max = field.maxLength > 0 ? field.maxLength : Infinity;
  const safeSuffix = suffix.slice(0, Math.max(0, max - before.length - insert.length));
  field.value = before + insert + safeSuffix;
  const caret = before.length + insert.length;
  field.focus();
  field.setSelectionRange(caret, caret);
  hideMentionMenu();
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

const openPost = (id) => { postBack = location.hash || '#/home'; location.hash = '#/post/' + id; };

// ---------- autenticação ----------
function authScreen(mode = 'login') {
  viewVersion++; clearInterval(timer); clearInterval(notificationTimer);
  const reg = mode === 'register', forgot=mode==='forgot', reset=mode==='reset';
  const token=new URLSearchParams(location.search).get('reset')||'';
  $('#app').innerHTML = `<div class="auth"><div class="card">
    <div class="logo" aria-label="ℝ">ℝ</div><p class="sub">${forgot?'Informe seu e-mail para receber um link de redefinição.':reset?'Crie uma nova senha para sua conta.':reg?'Um único login para gerenciar até 5 perfis.':"Entre com seu e-mail e senha."}</p>
    ${(!forgot&&!reset)?`<div class="tabs" role="tablist">
      <button role="tab" aria-selected="${!reg}" data-auth="login">Entrar</button>
      <button role="tab" aria-selected="${reg}" data-auth="register">Criar login</button></div>`:''}
    <form data-form="${forgot?'forgot':reset?'reset':mode}" novalidate>
      ${reg ? `<label class="field"><span>Nome do primeiro perfil</span><input name="name" maxlength="40" autocomplete="name" required></label>
      <label class="field"><span>@ do primeiro perfil</span><input name="handle" maxlength="15" autocapitalize="none" autocomplete="username" required></label>` : ''}
      ${(!reset)?`<label class="field"><span>E-mail (Gmail ou outro)</span><input name="email" type="email" autocomplete="email" placeholder="voce@gmail.com" required></label>`:''}
      ${(reg||!forgot&&!reset)?`<label class="field"><span>Senha ${reg ? '(mín. 8 caracteres)' : ''}</span><input name="password" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" required></label>`:''}
      ${reset?`<input type="hidden" name="token" value="${esc(token)}"><label class="field"><span>Nova senha</span><input name="newPassword" type="password" minlength="8" maxlength="128" autocomplete="new-password" required></label><label class="field"><span>Confirmar nova senha</span><input name="confirmPassword" type="password" minlength="8" maxlength="128" autocomplete="new-password" required></label>`:''}
      <div class="err" role="alert"></div>
      <button class="btn">${forgot?'Enviar link':reset?'Salvar nova senha':reg?'Criar login':'Entrar'}</button>
    </form>
    ${mode==='login'?'<p class="sub"><button type="button" class="link-btn" data-auth="forgot">Esqueceu a senha?</button></p>':''}
    ${(forgot||reset)?'<p class="sub"><button type="button" class="link-btn" data-auth="login">Voltar para entrar</button></p>':''}
  </div></div>`;
  if(reset&&!token){const error=$('.err');if(error)error.textContent='Link inválido. Solicite uma nova redefinição.';}
}

// ---------- shell ----------
function shell() {
  const a = cur();
  $('#app').innerHTML = `<div class="shell">
    <header class="side">
      <div class="logo" aria-label="ℝ">ℝ</div>
      <nav class="nav" aria-label="Principal">
        <a href="#/home" data-n="home">${ic('home')}<span>Início</span></a>
        <a href="#/search" data-n="search">${ic('search')}<span>Buscar</span></a>
        <a href="#/notifications" data-n="notifications" class="nav-notifications">${ic('bell')}<span>Notificações</span><span id="notification-badge" class="notification-badge" hidden></span></a>
        <a href="#/messages" data-n="messages" class="nav-messages">${ic('mail')}<span>Mensagens</span><span id="dm-notification-badge" class="notification-badge" hidden></span></a>
        <a href="#/u/${esc(a.handle)}" data-n="u">${ic('user')}<span>Perfil</span></a>
      </nav>
      <button type="button" class="sidebar-post-button" data-act="compose"><span class="sidebar-post-label">Post</span><span class="sidebar-post-mobile" aria-hidden="true">＋</span></button>
      <div class="acc-wrap">
        <div class="menu" id="menu" hidden role="menu">
          ${me.accounts.map((x) => `<button role="menuitem" data-switch="${x.id}" class="${x.id === me.active ? 'on' : ''}">${av(x, 'sm')}<span>${esc(x.name)}<br><small class="mu">@${esc(x.handle)}</small></span></button>`).join('')}
          <hr>
          <button role="menuitem" data-act="newacc">${ic('plus')} Adicionar outra conta</button>
          <button role="menuitem" data-act="password">Alterar senha</button>
          <button role="menuitem" data-act="delete-account" class="danger">Excluir conta e dados</button>
          ${me.isAdmin ? '<button role="menuitem" data-act="admin-reset">Redefinir senha de usuário</button>' : ''}
          <button role="menuitem" data-act="logout">${ic('out')} Sair</button>
        </div>
        <button class="acc-btn" data-act="menu" aria-haspopup="true" aria-expanded="false" aria-label="Trocar de conta">
          ${av(a)}<span class="who"><b>${esc(a.name)}</b><span class="mu">@${esc(a.handle)}</span></span>${ic('chev')}
        </button>
      </div>
    </header>
    <main id="view" tabindex="-1"></main>
    <aside class="right" id="right"></aside></div>`;
  suggestionVersion++;
  suggestionsLoaded = false;
  refreshNotificationBadge();
  clearInterval(notificationTimer);
  notificationTimer = setInterval(() => { if (!document.hidden && me) refreshNotificationBadge(); }, 10000);
}
async function suggestions() {
  const version = ++suggestionVersion;
  const list = await api('/api/suggestions').catch(() => []);
  const right = $('#right');
  if (version !== suggestionVersion || !right || !right.isConnected) return;
  right.innerHTML = `<div class="box"><h2>Quem seguir</h2>${list.length ? list.map((p) => `<a class="row" style="padding:10px 0;border:0" href="#/u/${esc(p.handle)}">${av(p)}<div class="pb"><b>${esc(p.name)}</b><div class="mu">@${esc(p.handle)}</div></div></a>`).join('') : '<p class="mu">Ninguém por aqui ainda. Crie outra conta para testar!</p>'}</div>
    <footer class="right-footer" aria-label="Informações e políticas do R">
      <div class="right-footer-links">
        <a href="/terms.html">Termos</a>
        <a href="/privacy.html">Privacidade</a>
        <a href="https://support.x.com/articles/20170514" target="_blank" rel="noopener noreferrer">Cookies</a>
        <a href="https://help.x.com/resources/accessibility" target="_blank" rel="noopener noreferrer">Acessibilidade</a>
        <a href="https://business.x.com/help/troubleshooting/how-twitter-ads-work.html?ref=web-twc-ao-gbl-adsinfo&amp;utm_source=twc&amp;utm_medium=web&amp;utm_campaign=ao&amp;utm_content=adsinfo" target="_blank" rel="noopener noreferrer">Informações de anúncios</a>
        <span>Mais</span>
      </div>
      <div class="right-footer-copy">© 2026 R Corp.</div>
    </footer>`;
  window.dispatchEvent(new Event('r:right-updated'));
}

// ---------- rotas ----------
async function route() {
  if (!me) return;
  clearInterval(timer);
  messageRefresh=null;
  if (feedObserver) { feedObserver.disconnect(); feedObserver = null; }
  const version = ++viewVersion;
  const [seg = 'home', arg] = (location.hash.slice(2) || 'home').split('/');
  document.querySelectorAll('.nav a').forEach((l) => {
    const on = l.dataset.n === seg && (seg !== 'u' || arg === cur().handle);
    on ? l.setAttribute('aria-current', 'page') : l.removeAttribute('aria-current');
  });
  const v = { home, search, messages, u: profile, post: postDetail, notifications: notificationsPage, group: groupChat, 'for-you': forYou }[seg] || home;
  try { await v(arg, version); }
  catch (e) { const view = $('#view'); if (version === viewVersion && view?.isConnected) view.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  if (version === viewVersion) {
    scrollTo(0, 0);
    if (!suggestionsLoaded) { suggestionsLoaded = true; suggestions(); }
  }
}
const head = (title, back) => `<div class="top"><h1>${back ? `<a class="back" href="${back}" aria-label="Voltar">${ic('back')}</a>` : ''}${title}</h1></div>`;
const postH = (p) => `<article class="post post-clickable" data-post-id="${p.id}" data-image-count="${p.image_count||1}" data-sensitive="${!!p.is_sensitive}" data-location="${esc(p.location||'')}" data-video-url="${esc(p.video_url||'')}" data-has-poll="${!!p.has_poll}" data-feed-key="${esc(p.feed_key || p.id)}" tabindex="0" aria-label="Abrir post de ${esc(p.name)}">${av(p)}<div class="pb">${p.reposted_by_name ? `<div class="repost-label">${ic('repost')} ${esc(p.reposted_by_name)} repostou</div>` : ''}
  <div class="ph"><a class="nm" href="#/u/${esc(p.handle)}">${esc(p.name)}</a><span class="mu">@${esc(p.handle)} · ${ago(p.created_at)}</span></div>
  ${p.body ? `<p class="tx">${mentionText(p.body)}</p>` : ''}
  ${p.has_image ? `<img class="post-image" tabindex="0" src="/api/posts/${p.id}/images/0" alt="Imagem anexada à publicação" loading="lazy" decoding="async">` : ''}
  ${p.handle === cur().handle ? `<div class="post-owner-actions"><button type="button" data-edit-post="${p.id}">Editar</button><button type="button" data-delete-post="${p.id}">Excluir</button></div>` : ''}
  ${p.reposted_by === cur().handle ? `<div class="post-owner-actions"><button type="button" data-unrepost="${p.id}">Desfazer repost</button></div>` : ''}
  <div class="post-actions">
    <button class="act" data-comment="${p.id}" aria-label="Comentar">${ic('comment')}<span>${p.comments || ''}</span></button>
    <button class="act ${p.reposted ? 'on' : ''}" data-repost="${p.id}" aria-label="${p.reposted ? 'Desfazer repost' : 'Repostar'}" title="${p.reposted ? 'Desfazer repost' : 'Repostar'}" aria-pressed="${!!p.reposted}">${ic('repost')}<span>${p.reposts || ''}</span></button>
    <button class="act ${p.liked ? 'on' : ''}" data-like="${p.id}" aria-pressed="${!!p.liked}" aria-label="Curtir">${ic('heart')}<span>${p.likes || ''}</span></button>
  </div></div></article>`;
const postsH = (l, msg) => l.length ? l.map(postH).join('') : `<div class="empty">${msg}</div>`;

async function encodePostImage(file, maxLength = 2800000) {
  if (!file || !['image/jpeg','image/png','image/webp'].includes(file.type)) throw Error('Escolha uma imagem JPG, PNG ou WebP.');
  if (file.size > 12 * 1024 * 1024) throw Error('A imagem original deve ter até 12 MB.');
  const source = await new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error('Não foi possível ler a imagem.'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve,reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(Error('Arquivo de imagem inválido.'));
    image.src = source;
  });
  if (img.width * img.height > 40000000) throw Error('A resolução original é muito alta. Reduza a imagem antes de enviar.');
  const maxSide = 1440, scale = Math.min(1, maxSide / Math.max(img.width,img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1,Math.round(img.width*scale));
  canvas.height = Math.max(1,Math.round(img.height*scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Não foi possível processar a imagem.');
  ctx.drawImage(img,0,0,canvas.width,canvas.height);
  let data = '';
  for (const quality of [.84,.78,.72,.66,.60]) {
    data = canvas.toDataURL('image/webp',quality);
    if (!data.startsWith('data:image/webp;base64,')) throw Error('Este navegador não conseguiu converter a imagem.');
    if (data.length <= maxLength) break;
  }
  if (data.length > maxLength) throw Error('A imagem ficou muito grande mesmo após a compressão. Escolha outra imagem.');
  return data;
}

async function applyPostImage(file, form = $('.composer')) {
  const submit = form?.querySelector('.composer-submit');
  if (submit) submit.disabled = true;
  try {
    const data = await encodePostImage(file);
    if (form && !form.isConnected) return;
    postImageData = data; postImagesData = [data];
    const preview = $('#post-image-preview'), image = $('#post-image-preview-img'), err = form?.querySelector('.err');
    if (image) image.src = data;
    if (preview) preview.hidden = false;
    if (err) err.textContent = '';
    const input = $('#post-image-file');
    if (input) input.value = '';
  } finally {
    if (submit?.isConnected) submit.disabled = false;
  }
}
async function applyPostImages(files, form = $('.composer')) {
  const selected=Array.from(files||[]);
  if(!selected.length)return;
  if(selected.length>4)throw Error('É possível anexar até 4 imagens por publicação.');
  const submit=form?.querySelector('.composer-submit');if(submit)submit.disabled=true;
  try{
    const images=[];
    for(const file of selected)images.push(await encodePostImage(file,900000));
    if(images.reduce((sum,value)=>sum+value.length,0)>3800000)throw Error('O conjunto de imagens ficou muito grande. Escolha arquivos menores.');
    if(form&&!form.isConnected)return;
    postImagesData=images;postImageData=images.length===1?images[0]:null;
    const preview=$('#post-image-preview'),image=$('#post-image-preview-img'),count=$('#post-image-count'),err=form?.querySelector('.err');
    if(image)image.src=images[0];
    if(count)count.textContent=images.length>1?images.length+' imagens selecionadas':'1 imagem selecionada';
    if(preview)preview.hidden=false;
    if(err)err.textContent='';
  }finally{if(submit?.isConnected)submit.disabled=false;}
}
async function fileFromClipboardDataUrl(value) {
  let blob = null;
  if (/^data:image\/(?:png|jpeg|webp);base64,/.test(value || '')) {
    blob = await (await fetch(value)).blob();
  } else {
    let url;
    try { url = new URL(value, location.origin); } catch { return null; }
    if (url.origin !== location.origin || !/^\/api\/posts\/\d+\/image$/.test(url.pathname)) return null;
    const response = await fetch(url.href);
    if (!response.ok) return null;
    blob = await response.blob();
  }
  if (!blob?.type?.startsWith('image/')) return null;
  return new File([blob], 'imagem-colada.' + (blob.type.split('/')[1] || 'png'), { type: blob.type });
}
async function copyImageToClipboard(dataUrl) {
  const sourceBlob = await (await fetch(dataUrl)).blob();
  if (window.ClipboardItem && navigator.clipboard?.write) {
    const bitmap = await createImageBitmap(sourceBlob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Não foi possível copiar a imagem.');
    ctx.drawImage(bitmap, 0, 0);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    bitmap.close?.();
    if (!png) throw Error('Não foi possível converter a imagem para copiar.');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    return;
  }
  throw Error('Seu navegador não permite copiar imagens pela área de transferência.');
}

function feedSkeleton() {
  return Array.from({ length: 5 }, () => `<div class="feed-skeleton" aria-hidden="true">
    <span class="sk-avatar"></span><div class="sk-content"><span class="sk-line sk-name"></span><span class="sk-line sk-body"></span><span class="sk-line sk-short"></span><div class="sk-actions"><i></i><i></i><i></i><i></i></div></div>
  </div>`).join('');
}
async function loadFeedPage(append = false, version = viewVersion) {
  if (feedBusy || version !== viewVersion) return;
  const list = $('#list'), more = $('#feed-more');
  if (!list?.isConnected) return;
  feedBusy = true;
  if (more) more.disabled = true;
  if (!append) list.innerHTML = feedSkeleton();
  const params = new URLSearchParams({ tab: homeTab, limit: '24' });
  if (append && feedCursor) {
    params.set('before', feedCursor.before);
    params.set('beforeId', feedCursor.id);
    params.set('beforeReposterId', feedCursor.reposterId);
  }
  try {
    const page = await api('/api/posts?' + params.toString());
    if (version !== viewVersion || !list.isConnected) return;
    const emptyMessage = homeTab === 'following' ? 'Siga contas para ver os posts delas aqui.' : 'Nenhum post ainda. Seja o primeiro!';
    const html = postsH(page.items || [], emptyMessage);
    if (append) {
      if (page.items?.length) list.insertAdjacentHTML('beforeend', html);
    } else list.innerHTML = html;
    feedCursor = page.nextCursor || null;
    if (more) {
      more.hidden = !feedCursor;
      more.textContent = 'Carregar mais posts';
    }
  } catch (error) {
    if (version === viewVersion && list.isConnected) {
      if (append) list.insertAdjacentHTML('beforeend', `<p class="feed-error">${esc(error.message)} <button class="feed-retry" data-load-more> Tentar novamente</button></p>`);
      else list.innerHTML = `<div class="empty feed-error">${esc(error.message)} <button class="feed-retry" data-reload-feed> Tentar novamente</button></div>`;
    }
  } finally {
    feedBusy = false;
    if (more?.isConnected) more.disabled = false;
  }
}
async function home(_arg, version = viewVersion) {
  const view = $('#view'); if (!view || version !== viewVersion) return;
  feedCursor = null; feedBusy = false; postImageData = null; postImagesData = [];
  view.innerHTML = `<div class="top"><h1>Início</h1><div class="tabs" role="tablist">
    <button role="tab" data-tab="all" aria-selected="${homeTab === 'all'}">Para você</button>
    <button role="tab" data-tab="following" aria-selected="${homeTab === 'following'}">Seguindo</button></div></div>
    <form class="composer" data-form="post">${av(cur())}<div class="composer-main">
      <label class="sr" style="position:absolute;left:-9999px" for="pt">O que está acontecendo?</label>
      <div class="mention-wrap"><textarea id="pt" name="body" maxlength="280" placeholder="O que está acontecendo?" aria-autocomplete="list"></textarea><div class="mention-menu" id="mention-suggestions" role="listbox" aria-label="Contas para mencionar" hidden></div></div>
      <div id="post-image-preview" class="post-image-preview" hidden>
        <img id="post-image-preview-img" tabindex="0" alt="Prévia das imagens que serão publicadas"><span id="post-image-count"></span>
        <button type="button" class="post-image-remove" data-remove-post-image aria-label="Remover imagem">Remover</button>
      </div>
      <div class="post-metadata-row">
              <label class="post-location-field"><span>Vídeo (YouTube/Vimeo)</span><input type="url" name="video_url" maxlength="240" placeholder="Cole o link do vídeo"></label>
<label class="post-location-field"><span>Localização</span><input type="text" name="location" maxlength="80" placeholder="Adicionar localização (opcional)"></label>
        <label class="post-sensitive-field"><input type="checkbox" name="is_sensitive"> <span>Marcar como conteúdo sensível</span></label>
      </div>
      <div class="err" role="alert"></div>
      <div class="bar">
        <div class="composer-tools">
          <label class="composer-image-button" for="post-image-file" title="Adicionar imagem" aria-label="Adicionar imagem">${ic('image')}</label>
          <input id="post-image-file" class="file-input" type="file" multiple accept="image/jpeg,image/png,image/webp">
          <span class="mu" id="cnt">280</span>
        </div>
        <button class="btn composer-submit" type="submit">Postar</button>
      </div>
    </div></form>
    <div id="list" aria-live="polite">${feedSkeleton()}</div>
    <div class="feed-more-wrap"><button id="feed-more" class="feed-more" type="button" data-load-more hidden>Carregar mais posts</button></div>`;
  const more = $('#feed-more');
  if (more && 'IntersectionObserver' in window) {
    feedObserver = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting) && feedCursor && !feedBusy) loadFeedPage(true, viewVersion);
    }, { rootMargin: '900px 0px' });
    feedObserver.observe(more);
  }
  await loadFeedPage(false, version);
}

async function postDetail(id, version = viewVersion) {
  if (!/^\d+$/.test(String(id || ''))) throw Error('Post não encontrado.');
  const [p, comments] = await Promise.all([
    api('/api/posts/' + encodeURIComponent(id)),
    api('/api/posts/' + encodeURIComponent(id) + '/comments?sort=' + encodeURIComponent(detailSort))
  ]);
  const view = $('#view');
  if (version !== viewVersion || !view?.isConnected) return;
  const date = when(p.created_at);
  const stamp = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + ' · ' +
    date.toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });
  const count = (n) => Number(n || 0) ? new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(Number(n)) : '';
  view.innerHTML = `
    <div class="top detail-top">
      <h1><a class="back" href="${esc(postBack)}" aria-label="Voltar">${ic('back')}</a><span>Postar</span></h1>
    </div>
    <article class="detail-post" data-post-id="${p.id}" data-image-count="${p.image_count||1}" data-sensitive="${!!p.is_sensitive}" data-location="${esc(p.location||'')}" data-video-url="${esc(p.video_url||'')}" data-has-poll="${!!p.has_poll}" aria-label="Publicação">
      <div class="detail-author">
        ${av(p)}
        <div class="detail-author-info">
          <a class="nm" href="#/u/${esc(p.handle)}">${esc(p.name)}</a>
          <span class="mu">@${esc(p.handle)}</span>
        </div>
        ${p.is_mine ? `<div class="post-owner-actions"><button type="button" data-edit-post="${p.id}">Editar</button><button type="button" data-delete-post="${p.id}">Excluir</button></div>` : ''}
      </div>
      ${p.body ? `<p class="tx detail-body">${mentionText(p.body)}</p>` : ''}
      ${p.has_image ? `<img class="post-image detail-post-image" tabindex="0" src="/api/posts/${p.id}/images/0" alt="Imagem anexada à publicação" decoding="async">` : ''}
      <div class="detail-time"><time>${esc(stamp)}</time></div>
      <div class="post-actions detail-actions" aria-label="Ações da publicação">
        <button class="act" data-focus-reply="${p.id}" aria-label="Responder">${ic('comment')}<span>${count(p.comments)}</span></button>
        <button class="act ${p.reposted ? 'on' : ''}" data-repost="${p.id}" aria-label="Repostar" aria-pressed="${!!p.reposted}">${ic('repost')}<span>${count(p.reposts)}</span></button>
        <button class="act ${p.liked ? 'on' : ''}" data-like="${p.id}" aria-label="Curtir" aria-pressed="${!!p.liked}">${ic('heart')}<span>${count(p.likes)}</span></button>
        <button class="act ${p.bookmarked ? 'on' : ''}" data-bookmark="${p.id}" aria-label="Salvar" aria-pressed="${!!p.bookmarked}">${ic('bookmark')}<span>${count(p.bookmarks)}</span></button>
        <button class="act" data-share="${p.id}" aria-label="Compartilhar">${ic('share')}</button>
      </div>
    </article>
    <div class="detail-sortbar">
      <label class="sr" for="detail-sort">Ordenar respostas</label>
      <select id="detail-sort" class="detail-sort-select" data-detail-sort>
        <option value="relevant" ${detailSort === 'relevant' ? 'selected' : ''}>Relevante</option>
        <option value="recent" ${detailSort === 'recent' ? 'selected' : ''}>Mais recentes</option>
        <option value="oldest" ${detailSort === 'oldest' ? 'selected' : ''}>Mais antigos</option>
      </select>
      <button type="button" class="detail-see-comments" data-scroll-comments>Ver comentários <span>›</span></button>
    </div>
    <form class="detail-reply" data-form="detail-comment" data-post="${p.id}">
      ${av(cur())}
      <div class="detail-reply-main">
        <div class="comment-reply-context" data-comment-reply-context hidden></div>
        <input type="hidden" name="parentCommentId" value="">
        <label class="sr" style="position:absolute;left:-9999px" for="detail-reply">Responder ao post</label>
        <div class="mention-wrap"><textarea id="detail-reply" name="body" maxlength="280" placeholder="Postar sua resposta" aria-autocomplete="list" required></textarea><div class="mention-menu" id="mention-suggestions-detail" role="listbox" aria-label="Contas para mencionar" hidden></div></div>
        <div class="detail-reply-bottom">
          <span class="mu">Respondendo a @${esc(p.handle)}</span>
          <button class="btn">Responder</button>
        </div>
        <div class="err" role="alert"></div>
      </div>
    </form>
    <section class="detail-comments" id="post-replies" aria-label="Comentários">
      ${comments.length ? commentsMarkup(comments) : '<div class="empty">Ainda não há comentários. Comece a conversa.</div>'}
    </section>`;
  if (version === viewVersion) scrollTo(0, 0);
}
async function search(_arg, version = viewVersion) {
  const view = $('#view'); if (!view || version !== viewVersion) return;
  view.innerHTML = head('Buscar') + '<div class="search feature-search">' +
    '<label class="sr" style="position:absolute;left:-9999px" for="q">Buscar</label>' +
    '<input class="input" id="q" type="search" placeholder="Buscar pessoas e posts" autocomplete="off">' +
    '<div class="feature-search-filters">' +
    '<label><span>Tipo</span><select id="search-type"><option value="all">Tudo</option><option value="people">Pessoas</option><option value="posts">Posts</option></select></label>' +
    '<label><span>Mídia</span><select id="search-media"><option value="all">Qualquer mídia</option><option value="image">Com imagem</option><option value="text">Somente texto</option></select></label>' +
    '<label><span>De</span><input id="search-from" type="date"></label>' +
    '<label><span>Até</span><input id="search-to" type="date"></label></div></div><div id="res"></div>';
  let timer, requestVersion = 0;
  const input=$('#q'), controls=[$('#search-type'),$('#search-media'),$('#search-from'),$('#search-to')];
  input?.focus();
  if(!input)return;
  const run=()=>{
    clearTimeout(timer);
    const query=input.value.trim(),request=++requestVersion;
    timer=setTimeout(async()=>{
      const results=$('#res');
      if(!query){if(version===viewVersion&&results?.isConnected)results.innerHTML='';return;}
      const params=new URLSearchParams({q:query,type:controls[0].value,media:controls[1].value});
      if(controls[2].value)params.set('from',controls[2].value);
      if(controls[3].value)params.set('to',controls[3].value);
      try{
        const r=await api('/api/features/search?'+params.toString());
        const target=$('#res');
        if(version!==viewVersion||request!==requestVersion||!target?.isConnected)return;
        const people=r.accounts.length?'<h2 style="padding:12px 16px">Pessoas</h2>'+r.accounts.map(p=>'<a class="row" href="#/u/'+encodeURIComponent(p.handle)+'">'+av(p)+'<div class="pb"><b>'+esc(p.name)+'</b> <span class="mu">@'+esc(p.handle)+'</span><p>'+esc(p.bio)+'</p></div></a>').join(''):'';
        const postList=r.posts.length?'<h2 style="padding:12px 16px">Posts</h2>'+r.posts.map(postH).join(''):'';
        target.innerHTML=people+postList||'<div class="empty">Nada encontrado.</div>';
      }catch(error){
        const target=$('#res');if(version===viewVersion&&request===requestVersion&&target?.isConnected)target.innerHTML='<div class="empty">'+esc(error.message)+'</div>';
      }
    },220);
  };
  input.addEventListener('input',run);
  controls.forEach(control=>control?.addEventListener('change',run));
}
async function getProfile(handle) {
  const key = String(handle || '').toLowerCase();
  if (profileRequests.has(key)) return profileRequests.get(key);
  const request = api('/api/profile/' + encodeURIComponent(key)).then(data => {
    profileCache.set(key, { data, at: Date.now() });
    return data;
  }).finally(() => profileRequests.delete(key));
  profileRequests.set(key, request);
  return request;
}
function prefetchProfile(handle) {
  const key = String(handle || '').toLowerCase(), cached = profileCache.get(key);
  if (cached && Date.now() - cached.at < 60000) return;
  getProfile(key).catch(() => {});
}
function renderProfile(data, version) {
  const a = data.account, posts = data.posts, view = $('#view');
  if (version !== viewVersion || !view || !view.isConnected) return;
  view.innerHTML = head(esc(a.name), '#/home') +
    '<div class="banner" style="--c:' + esc(a.color) + ';--profile-accent:' + esc(a.profile_theme || '#1D9BF0') + ';' + (a.banner_url ? "background-image:url('" + esc(a.banner_url) + "')" : '') + '"></div>' +
    '<div class="pinfo"><div class="head">' + av(a, 'lg') + '<div class="profile-actions">' +
    (a.is_me ? '<button class="btn ghost" data-act="edit">Editar perfil</button>' :
      '<a class="btn ghost" href="#/messages/' + esc(a.handle) + '" aria-label="Enviar mensagem">' + ic('mail') + '</a>' +
      '<button class="btn ' + (a.is_following ? 'on' : a.has_requested ? 'requested' : '') + '" data-follow="' + esc(a.handle) + '">' + (a.is_following ? 'Seguindo' : a.has_requested ? 'Solicitado' : 'Seguir') + '</button>') +
    '</div></div><h2 class="profile-name">' + esc(a.name) + (a.verified ? ' <span class="profile-verified" title="Conta verificada">✓</span>' : '') + '</h2><div class="mu">@' + esc(a.handle) + '</div>' +
    (a.bio ? '<p class="profile-bio">' + esc(a.bio) + '</p>' : '') +
    ((a.location || a.website) ? '<div class="profile-extra">' + (a.location ? '<span>⌖ ' + esc(a.location) + '</span>' : '') + (a.website ? '<a href="' + esc(a.website) + '" target="_blank" rel="noopener noreferrer">↗ ' + esc(a.website.replace(/^https?:/i, '').replace('//', '')) + '</a>' : '') + '</div>' : '') +
    '<p class="mu profile-joined">Entrou em ' + when(a.created_at).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) + '</p>' +
    '<div class="stats profile-stats">' +
      '<button type="button" class="profile-stat" data-follow-list="following" data-follow-owner="' + esc(a.handle) + '" data-follow-name="' + esc(a.name) + '"><b>' + a.following + '</b> seguindo</button>' +
      '<button type="button" class="profile-stat" data-follow-list="followers" data-follow-owner="' + esc(a.handle) + '" data-follow-name="' + esc(a.name) + '"><b id="fc">' + a.followers + '</b> seguidores</button>' +
    '</div></div>' +
    postsH(posts, a.is_private && !a.is_me && !a.is_following ? (a.has_requested ? 'Esta conta é privada. Sua solicitação está pendente.' : 'Esta conta é privada. Solicite para seguir e ver as publicações.') : 'Ainda sem posts.');
}
async function profile(handle = cur().handle, version = viewVersion) {
  const key = String(handle || cur().handle).toLowerCase(), view = $('#view');
  if (!view || version !== viewVersion) return;
  const cached = profileCache.get(key);
  if (cached) {
    renderProfile(cached.data, version);
    if (Date.now() - cached.at > 12000) getProfile(key).then(data => renderProfile(data, version)).catch(() => {});
    return;
  }
  view.innerHTML = head('Perfil', '#/home') + '<div class="profile-loading"><span class="profile-banner-skeleton"></span><span class="profile-avatar-skeleton"></span><span class="sk-line sk-name"></span><span class="sk-line sk-body"></span><span class="sk-line sk-short"></span></div><div class="profile-post-skeleton">' + feedSkeleton() + '</div>';
  const data = await getProfile(key);
  renderProfile(data, version);
}
function followListRow(p) {
  return `<div class="follow-list-row">
    <a class="follow-list-user" href="#/u/${encodeURIComponent(p.handle)}" data-follow-profile>
      ${av(p)}
      <span class="follow-list-user-copy"><strong>${esc(p.name)}</strong><span class="mu">@${esc(p.handle)}</span></span>
    </a>
    ${p.is_me ? '' : `<button type="button" class="btn follow-list-action ${p.is_following ? 'on' : ''}" data-follow="${esc(p.handle)}">${p.is_following ? 'Seguindo' : 'Seguir'}</button>`}
  </div>`;
}
async function loadFollowList(owner, kind, name, append=false) {
  const content=$('#follow-list-content'), more=$('#follow-list-more');
  if(!content?.isConnected)return;
  const offset=append?Number(dlg.dataset.followOffset||0):0;
  if(!append)content.innerHTML=feedSkeleton();
  if(more)more.disabled=true;
  try {
    const result=await api('/api/profile/'+encodeURIComponent(owner)+'/'+kind+'?limit=50&offset='+offset);
    if(!dlg.open||dlg.dataset.followOwner!==owner||dlg.dataset.followKind!==kind)return;
    const html=result.items.map(followListRow).join('');
    if(append)content.insertAdjacentHTML('beforeend',html);
    else content.innerHTML=html||'<div class="empty follow-list-empty">'+(kind==='followers'?'Ninguém segue esta conta ainda.':'Esta conta ainda não segue ninguém.')+'</div>';
    const nextOffset=offset+result.items.length;
    dlg.dataset.followOffset=String(nextOffset);
    const total=$('#follow-list-total');
    if(total)total.textContent=result.total+' '+(kind==='followers'?'seguidores':'seguindo');
    if(more){more.hidden=nextOffset>=result.total;more.disabled=false;}
  } catch(error) {
    if(dlg.open&&dlg.dataset.followOwner===owner&&dlg.dataset.followKind===kind) {
      if(!append)content.innerHTML='<div class="empty">'+esc(error.message)+' <button type="button" class="btn ghost" data-follow-retry>Tentar novamente</button></div>';
      else {
        const total=$('#follow-list-total');
        if(total)total.textContent='Não foi possível carregar mais contas.';
        if(more)more.disabled=false;
      }
    }
  }
}
function openFollowList(owner,kind,name) {
  dlg.classList.remove('edit-profile-dialog');
  dlg.classList.add('follow-list-dialog');
  dlg.dataset.followOwner=owner;
  dlg.dataset.followKind=kind;
  openDlg(`<section class="follow-list-modal">
    <header class="follow-list-header">
      <button type="button" class="follow-list-close" data-close aria-label="Fechar">×</button>
      <div><strong>${kind==='followers'?'Seguidores':'Seguindo'}</strong><span class="mu">@${esc(owner)}</span></div>
    </header>
    <nav class="follow-list-tabs" aria-label="Listas de conexões">
      <button type="button" data-follow-tab="followers" class="${kind==='followers'?'active':''}" data-follow-owner="${esc(owner)}" data-follow-name="${esc(name)}">Seguidores</button>
      <button type="button" data-follow-tab="following" class="${kind==='following'?'active':''}" data-follow-owner="${esc(owner)}" data-follow-name="${esc(name)}">Seguindo</button>
    </nav>
    <div id="follow-list-total" class="follow-list-total">Carregando…</div>
    <div id="follow-list-content" class="follow-list-content">${feedSkeleton()}</div>
    <button id="follow-list-more" class="follow-list-more" type="button" data-follow-more hidden>Carregar mais</button>
  </section>`);
  dlg.dataset.followOwner=owner;
  dlg.dataset.followKind=kind;
  loadFollowList(owner,kind,name);
}
async function refreshNotificationBadge() {
  if (!me) return;
  const [notifications,messages] = await Promise.all([
    api('/api/notifications/unread').catch(()=>null),
    api('/api/dm/unread').catch(()=>null)
  ]);
  const badge=$('#notification-badge');
  if(badge?.isConnected&&notifications){
    const count=Number(notifications.count||0);
    badge.textContent=count>99?'99+':String(count);
    badge.hidden=!count;
  }
  const dmBadge=$('#dm-notification-badge');
  if(dmBadge?.isConnected&&messages){
    const count=Number(messages.count||0);
    dmBadge.textContent=count>99?'99+':String(count);
    dmBadge.hidden=!count;
    dmBadge.setAttribute('aria-label',count+' mensagens não lidas');
  }
}
async function notificationsPage(_arg, version = viewVersion) {
  const view = $('#view');
  if (!view || version !== viewVersion) return;
  view.innerHTML = head('Notificações') + '<div class="notification-loading">' + feedSkeleton() + '</div>';
  const data = await api('/api/notifications?limit=50');
  if (version !== viewVersion || !view.isConnected) return;
  const labels = { like: 'curtiu sua publicação', repost: 'repostou sua publicação', comment: 'respondeu à sua publicação', follow: 'começou a seguir você', mention: 'mencionou você' };
  const items = data.items || [];
  const html = items.map(n => {
    const target = n.type === 'follow' ? '#/u/' + encodeURIComponent(n.handle) : '#/post/' + n.post_id;
    const action = n.comment_id && n.type === 'like' ? 'curtiu seu comentário' : n.comment_id && n.type === 'repost' ? 'repostou seu comentário' : labels[n.type];
    const extra = n.comment_id && n.comment_body ? '<p class="notification-excerpt">' + esc(n.comment_body) + '</p>' : '';
    return '<a class="notification-item ' + (n.read_at ? '' : 'unread') + '" href="' + target + '">' +
      av(n, 'sm') + '<div class="notification-copy"><p><b>' + esc(n.name) + '</b> <span class="mu">@' + esc(n.handle) + '</span> ' + action + '.</p>' +
      extra + '<time class="mu">' + ago(n.created_at) + '</time></div><span class="notification-dot"></span></a>';
  }).join('');
  view.innerHTML = head('Notificações') + (items.length ? '<div class="notification-list">' + html + '</div>' : '<div class="empty notification-empty">Você ainda não tem notificações.</div>');
  await api('/api/notifications/read', 'POST').catch(() => {});
  refreshNotificationBadge();
}
async function messages(handle, version = viewVersion) {
  if (handle) return chat(handle, version);
  const [direct,groups]=await Promise.all([api('/api/dm'),api('/api/groups')]);
  const view=$('#view');if(version!==viewVersion||!view?.isConnected)return;
  const directRows=direct.map(c=>'<a class="row" href="#/messages/'+esc(c.handle)+'">'+av(c)+'<div class="pb"><b>'+esc(c.name)+'</b> <span class="mu">@'+esc(c.handle)+' · '+ago(c.created_at)+'</span>'+(c.is_online?'<span class="dm-online"> · Online</span>':'')+'<p class="mu" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+esc(c.body||'')+'</p></div>'+(c.unread_count?'<b class="dm-unread">'+c.unread_count+'</b>':'')+'</a>').join('');
  const groupRows=(groups.items||[]).map(g=>'<a class="row" href="#/group/'+g.id+'"><div class="group-avatar">👥</div><div class="pb"><b>'+esc(g.name)+'</b><span class="mu">'+g.member_count+' participantes · '+ago(g.last_message_at||g.created_at)+'</span><p class="mu">'+esc(g.last_body||'Grupo criado')+'</p></div>'+(g.unread_count?'<b class="dm-unread">'+g.unread_count+'</b>':'')+'</a>').join('');
  view.innerHTML=head('Mensagens')+
    '<form class="search" data-form="dmgo" style="display:flex;gap:8px"><label style="position:absolute;left:-9999px" for="dh">@usuário</label><input class="input" id="dh" name="handle" placeholder="Nova conversa: @usuário" autocapitalize="none"><button class="btn">Abrir</button></form>'+
    '<form class="feature-group-create" data-form="dmgroup"><input name="name" maxlength="60" placeholder="Nome do grupo" required><input name="handles" placeholder="Participantes: @ana, @joao" required><button class="btn">Criar grupo</button></form>'+
    '<div class="err" role="alert" style="padding:0 16px"></div>'+
    '<h2 class="dm-section-title">Grupos</h2>'+(groupRows||'<div class="empty">Nenhum grupo ainda.</div>')+
    '<h2 class="dm-section-title">Mensagens diretas</h2>'+(directRows||'<div class="empty">Nenhuma conversa ainda. Abra uma pelo @usuário.</div>');
}
async function chat(handle, version = viewVersion) {
  const view=$('#view');
  if(!view||version!==viewVersion)return;

  const renderMessage=(message)=>{
    const reply=message.reply_to_body?'<div class="dm-reply-context">Respondendo: '+esc(message.reply_to_body)+'</div>':'';
    const body=message.deleted_at?'<i>Mensagem apagada</i>':esc(message.body||'');
    const attachment=message.has_attachment&&!message.deleted_at
      ?'<img class="dm-attachment" loading="lazy" decoding="async" src="/api/dm/'+encodeURIComponent(handle)+'/'+message.id+'/image" alt="Imagem enviada">'
      :'';
    const reactions=(message.reactions||[]).length
      ?'<div class="dm-reactions">'+message.reactions.map(item=>'<span>'+esc(item.emoji)+'</span>').join('')+'</div>'
      :'';
    const status=message.mine?'<span class="dm-status" data-message-status>'+(message.read_at?' · Visto':' · Enviado')+'</span>':'';
    return '<div class="bub '+(message.mine?'me':'')+'" data-message-id="'+message.id+'">'+reply+body+attachment+reactions+'<small><span>'+ago(message.created_at)+'</span>'+status+'</small></div>';
  };

  const initial=await api('/api/dm/'+encodeURIComponent(handle)+'?limit=50');
  if(version!==viewVersion||!view.isConnected)return;
  refreshNotificationBadge();
  let cursor=String(initial.latest_id||0),changeAt=String(initial.change_at||'0'),changeId=String(initial.change_id||'0');
  let oldest=String(initial.oldest_id||0);
  let hasMore=!!initial.has_more;
  let polling=false,loadingOlder=false;
  const online=initial.with.is_online?'<span class="dm-online" id="dm-presence">· Online</span>':'<span class="mu" id="dm-presence">· Offline</span>';
  const historyButton=hasMore?'<button type="button" class="dm-load-older" id="dm-load-older">Carregar mensagens anteriores</button>':'';
  const html=initial.messages.length?initial.messages.map(renderMessage).join(''):'<div class="empty">Diga olá 👋</div>';
  const keep=$('#mt')?.value||'';
  view.innerHTML=head(esc(initial.with.name)+' <span class="mu" style="font-size:15px;font-weight:400">@'+esc(initial.with.handle)+'</span> '+online,'#/messages')+
    '<div class="chat"><div class="msgs" id="msgs" aria-live="polite">'+historyButton+html+'</div>'+
    '<form class="send" data-form="send" data-h="'+esc(initial.with.handle)+'">'+
    '<div id="dm-reply-preview" hidden></div><input type="hidden" name="replyToId" id="dm-reply-id">'+
    '<label class="dm-attachment-pick" title="Anexar imagem">＋<input type="file" name="attachmentFile" accept="image/png,image/jpeg,image/webp" hidden></label>'+
    '<label style="position:absolute;left:-9999px" for="mt">Mensagem</label>'+
    '<input class="input" id="mt" name="body" maxlength="1000" autocomplete="off" placeholder="Escreva uma mensagem" value="'+esc(keep)+'">'+
    '<button class="btn" aria-label="Enviar">'+ic('send')+'</button></form></div>';

  const box=$('#msgs');
  if(box)box.scrollTop=box.scrollHeight;
  if((!keep||keep.length===0)&&$('#mt'))$('#mt').focus();

  const olderButton=$('#dm-load-older');
  if(olderButton){
    olderButton.addEventListener('click',async()=>{
      if(loadingOlder||!hasMore||!oldest)return;
      loadingOlder=true;olderButton.disabled=true;olderButton.textContent='Carregando…';
      try{
        const before=await api('/api/dm/'+encodeURIComponent(handle)+'?before='+encodeURIComponent(oldest)+'&limit=50');
        if(version!==viewVersion||!box?.isConnected)return;
        const oldHeight=box.scrollHeight;
        const oldHtml=before.messages.map(renderMessage).join('');
        olderButton.insertAdjacentHTML('afterend',oldHtml);
        oldest=String(before.oldest_id||oldest);hasMore=!!before.has_more;
        if(!hasMore)olderButton.remove();
        else{olderButton.disabled=false;olderButton.textContent='Carregar mensagens anteriores';}
        box.scrollTop=box.scrollHeight-oldHeight;
      }catch(error){olderButton.textContent='Tentar novamente';olderButton.disabled=false;}
      finally{loadingOlder=false;}
    });
  }

  const poll=async()=>{
    if(polling||document.hidden||version!==viewVersion||!$('#msgs')?.isConnected)return;
    polling=true;
    try{
      const update=await api('/api/dm/'+encodeURIComponent(handle)+'?since='+encodeURIComponent(cursor)+'&changesSince='+encodeURIComponent(changeAt)+'&changesSinceId='+encodeURIComponent(changeId)+'&limit=50');
      if(version!==viewVersion||!$('#msgs')?.isConnected)return;
      const current=$('#msgs');
      const nearBottom=current.scrollHeight-current.scrollTop-current.clientHeight<90;
      const empty=current.querySelector('.empty');
      if(update.messages.length){
        empty?.remove();
        current.insertAdjacentHTML('beforeend',update.messages.map(renderMessage).join(''));
        cursor=String(update.latest_id||cursor);
        if(nearBottom)current.scrollTop=current.scrollHeight;
        const bubbles=$$('.bub[data-message-id]',current);
        while(bubbles.length>150){
          const removed=bubbles.shift();
          const removedId=Number(removed.dataset.messageId);
          removed.remove();
          if(removedId===Number(oldest)){
            const firstRemaining=$('.bub[data-message-id]',current);
            if(firstRemaining)oldest=String(firstRemaining.dataset.messageId);
          }
        }
      }else if(update.latest_id&&Number(update.latest_id)>Number(cursor)){
        cursor=String(update.latest_id);
      }
      (update.updates||[]).forEach(message=>{
        const existing=current.querySelector('.bub[data-message-id="'+message.id+'"]');
        if(existing)existing.outerHTML=renderMessage(message);
      });
      if(update.change_at){changeAt=String(update.change_at);changeId=String(update.change_id||changeId);}
      const readUpTo=Number(update.read_up_to_id||0);
      if(readUpTo){
        $$('.bub.me[data-message-id]',current).forEach(bubble=>{
          if(Number(bubble.dataset.messageId)<=readUpTo){
            const status=$('[data-message-status]',bubble);
            if(status)status.textContent=' · Visto';
          }
        });
      }
      const presence=$('#dm-presence');
      if(presence){presence.textContent=update.with.is_online?'· Online':'· Offline';presence.classList.toggle('dm-online',!!update.with.is_online);presence.classList.toggle('mu',!update.with.is_online);}
    }catch{}finally{polling=false;}
  };
  messageRefresh=poll;
  if(version===viewVersion)timer=setInterval(poll,8000);
}

async function forYou(_arg,version=viewVersion){
  const view=$('#view');if(!view||version!==viewVersion)return;
  view.innerHTML=head('Para você')+'<div class="loading">Carregando publicações recomendadas…</div>';
  try{
    const data=await api('/api/features/for-you');
    if(version!==viewVersion||!view.isConnected)return;
    view.innerHTML=head('Para você')+(data.items.length?data.items.map(postH).join(''):'<div class="empty">Ainda não há recomendações. Siga algumas contas e interaja com publicações.</div>');
    if(typeof scanFeed==='function')scanFeed();
  }catch(error){if(version===viewVersion&&view.isConnected)view.innerHTML=head('Para você')+'<div class="empty">'+esc(error.message)+'</div>';}
}
async function groupChat(id,version=viewVersion){
  const view=$('#view');if(!view||version!==viewVersion)return;
  const renderMessage=(m)=>{
    const body=m.deleted_at?'<i>Mensagem apagada</i>':esc(m.body||'');
    const attachment=m.has_attachment&&!m.deleted_at?'<img class="dm-attachment" loading="lazy" decoding="async" src="/api/groups/'+encodeURIComponent(id)+'/messages/'+m.id+'/image" alt="Imagem enviada">':'';
    const reactions=(m.reactions||[]).length?'<div class="dm-reactions">'+m.reactions.map(x=>'<span>'+esc(x.emoji)+'</span>').join('')+'</div>':'';
    return '<div class="bub '+(m.mine?'me':'')+'" data-message-id="'+m.id+'">'+(m.mine?'':'<b class="group-sender">'+esc(m.name)+'</b>')+body+attachment+reactions+'<small>'+ago(m.created_at)+'</small></div>';
  };
  const initial=await api('/api/groups/'+encodeURIComponent(id)+'?limit=50');
  if(version!==viewVersion||!view.isConnected)return;
  refreshNotificationBadge();
  let cursor=String(initial.latest_id||0),changeAt=String(initial.change_at||'0'),changeId=String(initial.change_id||'0'),oldest=String(initial.oldest_id||0),hasMore=!!initial.has_more;
  let polling=false,loadingOlder=false;
  const title=initial.group.name+' <span class="mu group-members-label">'+initial.members.length+' participantes</span>';
  const historyButton=hasMore?'<button type="button" class="dm-load-older" id="group-load-older">Carregar mensagens anteriores</button>':'';
  const html=initial.messages.map(renderMessage).join('');
  view.innerHTML=head(title,'#/messages')+
    '<div class="chat group-chat" data-group-id="'+esc(id)+'"><div class="msgs" id="group-msgs" aria-live="polite">'+historyButton+(html||'<div class="empty">Comece a conversa.</div>')+'</div>'+
    '<form class="send group-send" data-form="group-send" data-group="'+esc(id)+'"><label class="dm-attachment-pick">＋<input type="file" name="attachmentFile" accept="image/png,image/jpeg,image/webp" hidden></label><input class="input" name="body" maxlength="1000" autocomplete="off" placeholder="Mensagem para o grupo"><button class="btn" aria-label="Enviar">'+ic('send')+'</button></form></div>';
  const box=$('#group-msgs');if(box)box.scrollTop=box.scrollHeight;
  const older=$('#group-load-older');
  if(older)older.addEventListener('click',async()=>{
    if(loadingOlder||!hasMore||!oldest)return;
    loadingOlder=true;older.disabled=true;older.textContent='Carregando…';
    try{
      const result=await api('/api/groups/'+encodeURIComponent(id)+'?before='+encodeURIComponent(oldest)+'&limit=50');
      if(version!==viewVersion||!box?.isConnected)return;
      const oldHeight=box.scrollHeight;
      older.insertAdjacentHTML('afterend',result.messages.map(renderMessage).join(''));
      oldest=String(result.oldest_id||oldest);hasMore=!!result.has_more;
      if(!hasMore)older.remove();else{older.disabled=false;older.textContent='Carregar mensagens anteriores';}
      box.scrollTop=box.scrollHeight-oldHeight;
    }catch{older.disabled=false;older.textContent='Tentar novamente';}
    finally{loadingOlder=false;}
  });
  const poll=async()=>{
    if(polling||document.hidden||version!==viewVersion||!$('#group-msgs')?.isConnected)return;
    polling=true;
    try{
      const update=await api('/api/groups/'+encodeURIComponent(id)+'?since='+encodeURIComponent(cursor)+'&changesSince='+encodeURIComponent(changeAt)+'&changesSinceId='+encodeURIComponent(changeId)+'&limit=50');
      if(version!==viewVersion||!$('#group-msgs')?.isConnected)return;
      const current=$('#group-msgs'),nearBottom=current.scrollHeight-current.scrollTop-current.clientHeight<90;
      if(update.messages.length){
        current.querySelector('.empty')?.remove();
        current.insertAdjacentHTML('beforeend',update.messages.map(renderMessage).join(''));
        if(nearBottom)current.scrollTop=current.scrollHeight;
        const bubbles=$$('.bub[data-message-id]',current);while(bubbles.length>150)bubbles.shift().remove();
      }
      (update.updates||[]).forEach(message=>{const existing=current.querySelector('.bub[data-message-id="'+message.id+'"]');if(existing)existing.outerHTML=renderMessage(message);});
      cursor=String(update.latest_id||cursor);
      if(update.change_at){changeAt=String(update.change_at);changeId=String(update.change_id||changeId);}
    }catch{}finally{polling=false;}
  };
  messageRefresh=poll;
  if(version===viewVersion)timer=setInterval(poll,8000);
}

function commentMarkup(comment,depth=0){
  const count=value=>Number(value||0)?new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:1}).format(Number(value)):'';
  return `<article class="comment-thread ${depth?'comment-thread-reply':''}" data-comment-id="${comment.id}" style="--comment-depth:${Math.min(depth,1)}">
    ${av(comment,depth?'sm':'')}
    <div class="pb">
      <div class="ph"><a class="nm" href="#/u/${esc(comment.handle)}">${esc(comment.name)}</a><span class="mu">@${esc(comment.handle)} · ${ago(comment.created_at)}</span></div>
      <p class="tx">${mentionText(comment.body)}</p>
      <div class="comment-actions">
        ${depth?'':'<button type="button" class="comment-action" data-comment-reply="'+comment.id+'" data-comment-author="@'+esc(comment.handle)+'">Responder</button>'}
        <button type="button" class="comment-action comment-like ${comment.liked?'on':''}" data-comment-like="${comment.id}" aria-pressed="${!!comment.liked}" aria-label="Curtir comentário">${ic('heart')}<span>${count(comment.likes)}</span></button>
        <button type="button" class="comment-action comment-repost ${comment.reposted?'on':''}" data-comment-repost="${comment.id}" aria-pressed="${!!comment.reposted}" aria-label="Repostar comentário">${ic('repost')}<span>${count(comment.reposts)}</span></button>
      </div>
    </div>
  </article>`;
}
function commentsMarkup(comments){
  const ids=new Set(comments.map(comment=>String(comment.id)));
  const children=new Map(),roots=[];
  comments.forEach(comment=>{
    const parent=comment.parent_comment_id==null?null:String(comment.parent_comment_id);
    if(parent&&ids.has(parent)){
      if(!children.has(parent))children.set(parent,[]);
      children.get(parent).push(comment);
    }else roots.push(comment);
  });
  return roots.map(root=>commentMarkup(root)+((children.get(String(root.id))||[]).map(reply=>commentMarkup(reply,1)).join(''))).join('');
}
function setCommentReply(commentId,author){
  const dialogForm=$('#dlg')?.open?$('#dlg form[data-form="comment"]'):null;
  const form=dialogForm||$('#view form[data-form="detail-comment"]');
  if(!form)return;
  const hidden=$('[name="parentCommentId"]',form),context=$('[data-comment-reply-context]',form),field=$('textarea[name="body"]',form);
  if(hidden)hidden.value=String(commentId);
  if(context){context.hidden=false;context.innerHTML='Respondendo a <b>'+esc(author||'este comentário')+'</b> <button type="button" data-comment-reply-clear aria-label="Cancelar resposta">×</button>';}
  if(field){field.placeholder='Escreva sua resposta…';field.focus();}
}
function clearCommentReply(form){
  if(!form)return;
  const hidden=$('[name="parentCommentId"]',form),context=$('[data-comment-reply-context]',form),field=$('textarea[name="body"]',form);
  if(hidden)hidden.value='';
  if(context){context.hidden=true;context.textContent='';}
  if(field)field.placeholder='Escreva um comentário…';
}
async function toggleCommentAction(button,kind){
  const id=button.dataset['comment'+(kind==='like'?'Like':'Repost')];
  if(!id)return;
  button.disabled=true;
  try{
    const result=await api('/api/comments/'+encodeURIComponent(id)+'/'+kind,'POST');
    const active=kind==='like'?result.liked:result.reposted;
    const count=kind==='like'?result.likes:result.reposts;
    document.querySelectorAll('[data-comment-'+kind+'="'+CSS.escape(String(id))+'"]').forEach(node=>{
      node.classList.toggle('on',!!active);
      node.setAttribute('aria-pressed',String(!!active));
      const value=$('span',node);
      if(value)value.textContent=Number(count)?new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:1}).format(Number(count)):'';
    });
    refreshNotificationBadge();
  }finally{button.disabled=false;}
}
async function showComments(id) {
  const comments = await api(`/api/posts/${id}/comments`);
  const post = document.querySelector(`[data-comment="${id}"]`)?.closest('.post');
  const title = post?.querySelector('.tx')?.textContent || 'Comentários';
  openDlg(`<h2>Comentários</h2>
    <div class="comment-context">${esc(title)}</div>
    <div class="comment-list">${comments.length ? commentsMarkup(comments) : '<p class="mu comment-empty">Seja o primeiro a comentar.</p>'}</div>
    <form data-form="comment" data-post="${id}" class="comment-form">
      <div class="comment-reply-context" data-comment-reply-context hidden></div>
      <input type="hidden" name="parentCommentId" value="">
      <div class="mention-wrap"><textarea name="body" maxlength="280" placeholder="Escreva um comentário…" aria-autocomplete="list" required></textarea><div class="mention-menu" id="mention-suggestions-comment" role="listbox" aria-label="Contas para mencionar" hidden></div></div>
      <div class="acts"><button type="button" class="btn ghost" data-close>Fechar</button><button class="btn">Comentar</button></div>
      <div class="err" role="alert"></div>
    </form>`);
}
 
// ---------- diálogos ----------
const dlg = $('#dlg');
const openDlg = (h) => { if (!dlg || !dlg.isConnected) throw new Error('A janela de edição não está disponível. Recarregue a página.'); dlg.innerHTML = h; if (!dlg.open) dlg.showModal(); (dlg.querySelector('[autofocus]') || dlg.querySelector('input:not([type="file"]),textarea,button'))?.focus(); };
const accForm = () => openDlg(`<h2>Adicionar outra conta</h2><form data-form="newacc" novalidate>
  <label class="field"><span>Nome</span><input name="name" maxlength="40" required></label>
  <label class="field"><span>@usuário</span><input name="handle" maxlength="15" autocapitalize="none" required></label>
  <div class="err" role="alert"></div><div class="acts"><button type="button" class="btn ghost" data-close>Cancelar</button><button class="btn">Criar</button></div></form>`);
let editMediaDraft = {}, editTextDraft = {};
function passwordForm(){openDlg(`<h2>Segurança da conta</h2><p class="mu">Altere a senha usada para entrar no R. As outras sessões serão encerradas.</p><form data-form="password" novalidate><label class="field"><span>Senha atual</span><input name="currentPassword" type="password" autocomplete="current-password" required></label><label class="field"><span>Nova senha</span><input name="newPassword" type="password" minlength="8" maxlength="128" autocomplete="new-password" required></label><label class="field"><span>Confirmar nova senha</span><input name="confirmPassword" type="password" minlength="8" maxlength="128" autocomplete="new-password" required></label><div class="err" role="alert"></div><div class="acts"><button type="button" class="btn ghost" data-close>Cancelar</button><button class="btn" type="submit">Salvar nova senha</button></div></form>`)}
function deleteAccountForm(){openDlg(`<h2>Excluir conta permanentemente</h2><p class="mu">Esta ação remove seu login, perfis e dados associados, incluindo publicações, mensagens armazenadas, grupos e comunidades sob sua titularidade. Não pode ser desfeita. Confirme sua senha e, se ativou 2FA, informe o código atual.</p><form data-form="delete-account" novalidate><label class="field"><span>Senha atual</span><input name="password" type="password" autocomplete="current-password" required></label><label class="field"><span>Código 2FA (se ativado)</span><input name="totp_code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}"></label><div class="err" role="alert"></div><div class="acts"><button type="button" class="btn ghost" data-close>Cancelar</button><button class="btn danger" type="submit">Excluir definitivamente</button></div></form>`)}
function adminResetForm(){openDlg(`<h2>Redefinir senha de usuário</h2><p class="mu">Gere um link temporário para o usuário criar uma nova senha. O link expira em 30 minutos e só pode ser usado uma vez.</p><form data-form="admin-reset" novalidate><label class="field"><span>E-mail da conta</span><input name="email" type="email" autocomplete="off" required></label><div class="err" role="alert"></div><div class="acts"><button type="button" class="btn ghost" data-close>Cancelar</button><button class="btn" type="submit">Gerar link</button></div></form>`)}
async function editPostForm(id){const p=await api('/api/posts/'+encodeURIComponent(id));if(!p.is_mine)throw Error('Você só pode editar suas próprias publicações.');editPostImageState={changed:false,data:null};openDlg(`<h2>Editar publicação</h2><form data-form="edit-post" data-post="${p.id}" novalidate><label class="field"><span>Texto</span><textarea name="body" maxlength="280" rows="5">${esc(p.body||'')}</textarea></label><div class="edit-post-image-wrap">${p.has_image?`<img class="edit-post-image" src="/api/posts/${p.id}/image" alt="Imagem atual"><button type="button" class="btn ghost" data-edit-post-remove-image>Remover imagem</button>`:'<p class="mu">Sem imagem anexada.</p>'}</div><label class="field"><span>Adicionar ou substituir imagem</span><input type="file" accept="image/jpeg,image/png,image/webp" data-edit-post-image></label><div class="err" role="alert"></div><div class="acts"><button type="button" class="btn ghost" data-close>Cancelar</button><button class="btn" type="submit">Salvar alterações</button></div></form>`)}
async function editForm(preserveDraft = false) {
  const version=viewVersion, handle=cur().handle;
  if(!preserveDraft){editMediaDraft={};editTextDraft={};}
  const {account:a}=await getProfile(handle);
  if(version!==viewVersion)return;
  const name=editTextDraft.name ?? a.name ?? cur().name;
  const bio=editTextDraft.bio ?? a.bio ?? '';
  const location=editTextDraft.location ?? a.location ?? '';
  const website=editTextDraft.website ?? a.website ?? '';
  const birthDate=editTextDraft.birth_date ?? a.birth_date ?? '';
  const profileTheme=editTextDraft.profile_theme ?? a.profile_theme ?? '';
  const avatarUrl=Object.hasOwn(editMediaDraft,'avatar') ? (editMediaDraft.avatar || '') : (a.avatar_url || '');
  const bannerUrl=Object.hasOwn(editMediaDraft,'banner') ? (editMediaDraft.banner || '') : (a.banner_url || '');
  const avatarHtml=av({...a,avatar_url:avatarUrl},'lg');
  dlg.classList.add('edit-profile-dialog');
  openDlg(`<form class="edit-profile-form" id="edit-profile-form" data-form="edit" novalidate>
    <header class="edit-profile-header">
      <button type="button" class="edit-profile-cancel" data-close aria-label="Fechar">×</button>
      <div class="edit-profile-heading"><strong>Editar perfil</strong><span class="mu">Suas informações públicas</span></div>
      <button class="btn edit-profile-save" type="submit">Salvar</button>
    </header>
    <div class="edit-profile-content">
      <section class="edit-profile-media" aria-label="Fotos do perfil">
        <div class="edit-profile-banner" style="${bannerUrl ? `background-image:url('${esc(bannerUrl)}')` : ''}">
          <div class="edit-profile-banner-actions">
            <label class="edit-media-action" for="banner-file" title="Adicionar capa" aria-label="Adicionar capa">＋</label>
            <input id="banner-file" class="file-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-media="banner">
            ${bannerUrl ? '<button type="button" class="edit-media-action" data-clear-media="banner" title="Remover capa" aria-label="Remover capa">×</button>' : ''}
          </div>
          ${!bannerUrl ? '<span class="edit-banner-placeholder">Adicione uma foto de capa</span>' : ''}
        </div>
        <div class="edit-profile-avatar-row">
          <div class="edit-profile-avatar">
            ${avatarHtml}
            <label class="edit-avatar-action" for="avatar-file" title="Alterar foto de perfil" aria-label="Alterar foto de perfil">＋</label>
            <input id="avatar-file" class="file-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-media="avatar">
          </div>
          <span class="edit-media-note">JPG, PNG, WebP ou GIF · até 8 MB</span>
          ${avatarUrl ? '<button type="button" class="edit-remove-avatar" data-clear-media="avatar">Remover foto</button>' : ''}
        </div>
      </section>
      <div class="edit-profile-fields">
        <label class="edit-profile-field">
          <span>Nome</span>
          <input id="edit-name" name="name" maxlength="40" value="${esc(name)}" placeholder="Seu nome" autocomplete="name" autofocus required>
          <small class="edit-field-count"><span id="edit-name-count">${String(name).length}</span>/40</small>
        </label>
        <label class="edit-profile-field edit-bio-field">
          <span>Bio</span>
          <textarea id="edit-bio" name="bio" maxlength="160" rows="4" placeholder="Fale um pouco sobre você">${esc(bio)}</textarea>
          <small class="edit-field-count"><span id="edit-bio-count">${String(bio).length}</span>/160</small>
        </label>
        <label class="edit-profile-field">
          <span>Localização</span>
          <input name="location" maxlength="60" value="${esc(location)}" placeholder="Cidade, país">
        </label>
        <label class="edit-profile-field">
          <span>Site</span>
          <input name="website" type="url" maxlength="200" value="${esc(website)}" placeholder="https://exemplo.com">
        </label>
        <label class="edit-profile-field">
          <span>Data de nascimento</span>
          <input name="birth_date" type="date" value="${esc(birthDate ? String(birthDate).slice(0,10) : '')}">
          <small class="mu">A data não aparece publicamente no perfil.</small>
        </label>
        <label class="edit-profile-field">
          <span>Cor de destaque</span>
          <select name="profile_theme">
            <option value="" ${!profileTheme?'selected':''}>Padrão do R</option>
            <option value="#1D9BF0" ${profileTheme==='#1D9BF0'?'selected':''}>Azul</option>
            <option value="#7856FF" ${profileTheme==='#7856FF'?'selected':''}>Roxo</option>
            <option value="#00BA7C" ${profileTheme==='#00BA7C'?'selected':''}>Verde</option>
            <option value="#F91880" ${profileTheme==='#F91880'?'selected':''}>Rosa</option>
            <option value="#FF7A00" ${profileTheme==='#FF7A00'?'selected':''}>Laranja</option>
          </select>
        </label>
      </div>
      <p class="edit-profile-hint">Essas informações aparecem publicamente no seu perfil. A data de nascimento é privada.</p>
      <div class="err edit-profile-error" role="alert"></div>
    </div>
  </form>`);
}

// ---------- eventos ----------
const refreshMe = async (j) => { me = j || await api('/api/me'); shell(); route(); };
const forms = {
  forgot: async (d) => { const result=await api('/api/auth/forgot-password','POST',d); const form=$('[data-form="forgot"]'); if(form){form.innerHTML='<p class="sub">'+esc(result.message||'Se houver uma conta com esse e-mail, enviaremos um link.')+'</p><button type="button" class="btn ghost" data-auth="login">Voltar para entrar</button>';} },
  reset: async (d) => { if(d.newPassword!==d.confirmPassword)throw new Error('As senhas não coincidem.'); await api('/api/auth/reset-password','POST',{token:d.token,newPassword:d.newPassword}); history.replaceState(null,'',location.pathname+location.hash); authScreen('login'); const error=$('.err'); if(error)error.textContent='Senha redefinida. Entre com sua nova senha.'; },
  login: async (d, f) => {
    const result=await api('/api/auth/login','POST',d);
    if(result.requires_2fa){
      let field=f.querySelector('[name="totp_code"]');
      if(!field){
        const label=document.createElement('label');label.className='field';label.innerHTML='<span>Código do aplicativo autenticador</span><input name="totp_code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="000000" required>';
        f.querySelector('.err')?.before(label);field=label.querySelector('input');
      }
      field.focus();return;
    }
    return refreshMe(null);
  },
  register: async (d) => refreshMe((await api('/api/auth/register', 'POST', d), null)),
  post: async (d, f) => { const p = await api('/api/posts', 'POST', {body:d.body,images:postImagesData,location:d.location,is_sensitive:d.is_sensitive==='on',video_url:d.video_url}); if (!f.isConnected) return; f.reset(); postImageData = null; postImagesData = []; const preview = $('#post-image-preview'), previewImage = $('#post-image-preview-img'), count=$('#post-image-count'); if (preview) preview.hidden = true; if (previewImage) previewImage.removeAttribute('src'); if(count)count.textContent=''; const counter = $('#cnt'), list = $('#list'); if (counter) counter.textContent = 280; if (list?.isConnected) { list.insertAdjacentHTML('afterbegin', postH(p)); list.querySelector('.empty')?.remove(); } },
  newacc: async (d) => { dlg.close(); location.hash = '#/home'; await refreshMe(await api('/api/accounts', 'POST', d)); },
  edit: async (d) => {
    await api('/api/accounts/me', 'PATCH', d);
    if(Object.keys(editMediaDraft).length) await api('/api/accounts/me/media','PATCH',editMediaDraft);
    editMediaDraft={};editTextDraft={};
    profileCache.delete(cur().handle.toLowerCase());
    dlg.classList.remove('edit-profile-dialog');
    dlg.close();
    await refreshMe();
  },
  dmgroup: async (d) => { const handles=String(d.handles||'').split(/[\s,;]+/).map(x=>x.replace(/^@/,'')).filter(Boolean);const group=await api('/api/groups','POST',{name:d.name,handles});location.hash='#/group/'+group.id; },
  'group-send': async (d,f) => { const file=f.querySelector('[name="attachmentFile"]')?.files?.[0];if(file)d.attachment=await encodePostImage(file,900000);delete d.attachmentFile;await api('/api/groups/'+f.dataset.group+'/messages','POST',d);if(f.isConnected){f.reset();if(messageRefresh)await messageRefresh();else{clearInterval(timer);await groupChat(f.dataset.group,viewVersion);}} },
  dmgo: async (d, f) => { const h = d.handle.trim().replace(/^@/, '').toLowerCase(); await api('/api/dm/' + encodeURIComponent(h)); if (f.isConnected) location.hash = '#/messages/' + h; },
  send: async (d, f) => {
    const file=f.querySelector('[name="attachmentFile"]')?.files?.[0];
    if(file)d.attachment=await encodePostImage(file,900000);
    delete d.attachmentFile;
    await api('/api/dm/'+encodeURIComponent(f.dataset.h),'POST',d);
    window.dispatchEvent(new Event('r:dm-sent'));
    if(!f.isConnected)return;
    f.reset();
    const replyPreview=$('#dm-reply-preview');if(replyPreview){replyPreview.hidden=true;replyPreview.textContent='';}
    const replyField=$('#dm-reply-id');if(replyField)replyField.value='';
    if(messageRefresh)await messageRefresh();
    else{clearInterval(timer);await chat(f.dataset.h,viewVersion);}
  },
  comment: async (d, f) => { const id = f.dataset.post; await api(`/api/posts/${id}/comments`, 'POST', d); refreshNotificationBadge(); if (f.isConnected) { clearCommentReply(f); dlg.close(); await showComments(id); } },
  'detail-comment': async (d, f) => { const id = f.dataset.post; await api(`/api/posts/${id}/comments`, 'POST', d); refreshNotificationBadge(); if (f.isConnected) await postDetail(id, viewVersion); },
  password: async (d) => { await api('/api/auth/password','PATCH',d); dlg.close(); alert('Senha alterada. As outras sessões foram encerradas.'); },
  'delete-account': async (d) => { await api('/api/account/delete','POST',d); dlg.close(); me=null; clearInterval(notificationTimer); location.hash=''; authScreen(); alert('Conta e dados associados excluídos.'); },
  'admin-reset': async (d) => { const result=await api('/api/admin/password-reset','POST',d); const form=$('[data-form="admin-reset"]'); if(form)form.innerHTML='<p class="sub">Link criado para '+esc(result.email)+'. Expira em 30 minutos.</p><label class="field"><span>Link de redefinição</span><input type="text" readonly value="'+esc(result.resetUrl)+'" onclick="this.select()"></label><div class="acts"><button type="button" class="btn ghost" data-copy-reset>Copiar link</button><button type="button" class="btn" data-close>Concluir</button></div>'; },
  'edit-post': async (d,f) => { const id=f.dataset.post,payload={body:String(d.body||'').trim()};if(editPostImageState.changed)payload.image=editPostImageState.data;await api('/api/posts/'+encodeURIComponent(id),'PATCH',payload);editPostImageState={changed:false,data:null};dlg.close();profileCache.delete(cur().handle.toLowerCase());if(location.hash.startsWith('#/post/'))await postDetail(id,viewVersion);else if(location.hash.startsWith('#/u/'))await route();else{feedCursor=null;await loadFeedPage(false,viewVersion)} },
};
document.addEventListener('submit', async (e) => {
  const f = e.target, fn = forms[f.dataset.form]; if (!fn) return;
  e.preventDefault();
  const err = f.querySelector('.err') || $('.err'), btn = f.querySelector('.btn:not(.ghost)');
  if (err) err.textContent = ''; if (btn) btn.disabled = true;
  try { await fn(Object.fromEntries(new FormData(f)), f); } catch (x) { if (err) err.textContent = x.message; }
  if (btn) btn.disabled = false;
});

document.addEventListener('click', (e) => {
  const option = e.target.closest('[data-mention-pick]');
  if (!option) return;
  e.preventDefault();
  chooseMention(Number(option.dataset.mentionPick));
});
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.mention-wrap')) hideMentionMenu();
});
document.addEventListener('keydown', (e) => {
  const field = e.target.closest('textarea[name="body"]');
  if (!field || mentionUI.field !== field || mentionUI.menu?.hidden || !mentionUI.items.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const delta = e.key === 'ArrowDown' ? 1 : -1;
    mentionUI.index = (mentionUI.index + delta + mentionUI.items.length) % mentionUI.items.length;
    paintMentionSelection();
  } else if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault();
    chooseMention();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    hideMentionMenu();
  }
});

document.addEventListener('pointerover', (e) => { const link = e.target.closest('a[href^="#/u/"]'); if (link) prefetchProfile(decodeURIComponent(link.getAttribute('href').slice(4))); });
document.addEventListener('focusin', (e) => { const link = e.target.closest('a[href^="#/u/"]'); if (link) prefetchProfile(decodeURIComponent(link.getAttribute('href').slice(4))); });

document.addEventListener('paste', async (e) => {
  const form = e.target.closest('.composer');
  if (!form) return;
  const items = Array.from(e.clipboardData?.items || []);
  const imageItem = items.find(item => item.kind === 'file' && /^image\/(png|jpeg|webp)$/.test(item.type));
  let file = imageItem?.getAsFile() || null;
  const text = e.clipboardData?.getData('text/plain') || '';
  const dataUrl = /^data:image\/(?:png|jpeg|webp);base64,/.test(text);
  let samePostImage = false;
  try {
    const url = new URL(text, location.origin);
    samePostImage = url.origin === location.origin && /^\/api\/posts\/\d+\/image$/.test(url.pathname);
  } catch {}
  if (!file && !dataUrl && !samePostImage) return;
  e.preventDefault();
  if (!file) {
    try { file = await fileFromClipboardDataUrl(text); } catch {}
  }
  if (!file) return;
  try { await applyPostImage(file, form); }
  catch (error) { alert(error.message); }
});
document.addEventListener('copy', (e) => {
  const activeImage = document.activeElement?.matches?.('.post-image, #post-image-preview-img')
    ? document.activeElement : null;
  const inComposer = e.target.closest?.('.composer');
  const source = activeImage?.src || (inComposer ? postImageData : null);
  const active = document.activeElement;
  const selectedInputText = active && typeof active.selectionStart === 'number'
    && active.selectionStart !== active.selectionEnd;
  if (!source || selectedInputText || (window.getSelection()?.toString() || '').length) return;
  e.preventDefault();
  e.clipboardData?.setData('text/plain', source);
  e.clipboardData?.setData('text/html', '<img src="' + source + '" alt="Imagem copiada do R">');
  copyImageToClipboard(source).catch(() => {});
});
document.addEventListener('input', (e) => {
  if(e.target.form?.id==='edit-profile-form'){
    if(e.target.name==='name'){editTextDraft.name=e.target.value;const n=$('#edit-name-count');if(n)n.textContent=e.target.value.length;}
    if(e.target.name==='bio'){editTextDraft.bio=e.target.value;const n=$('#edit-bio-count');if(n)n.textContent=e.target.value.length;}
    if(['location','website','birth_date','profile_theme'].includes(e.target.name))editTextDraft[e.target.name]=e.target.value;
  }
  if (e.target.id === 'pt') { const counter = $('#cnt'); if (counter) counter.textContent = 280 - e.target.value.length; }
  if (e.target.matches('textarea[name="body"]') && ['post','comment','detail-comment'].includes(e.target.form?.dataset.form)) updateMentionSuggestions(e.target);
});
document.addEventListener('change', async (e) => {
  const editImageInput=e.target.closest('[data-edit-post-image]');
  if(editImageInput&&editImageInput.files?.[0]){try{const data=await encodePostImage(editImageInput.files[0]);editPostImageState={changed:true,data};const wrap=dlg.querySelector('.edit-post-image-wrap');if(wrap)wrap.innerHTML=`<img class="edit-post-image" src="${data}" alt="Prévia da nova imagem"><button type="button" class="btn ghost" data-edit-post-remove-image>Remover imagem</button>`;}catch(error){alert(error.message)}finally{editImageInput.value=''}return;}
  const input = e.target;
  if (input.id === 'post-image-file' && input.files?.length) {
    try { await applyPostImages(input.files, input.closest('form')); }
    catch (error) {
      postImageData = null; postImagesData = [];
      input.value = '';
      const preview = $('#post-image-preview'), image = $('#post-image-preview-img');
      if (preview) preview.hidden = true;
      if (image) image.removeAttribute('src');
      alert(error.message);
    }
    return;
  }
  if (!input.matches('[data-detail-sort]')) return; detailSort = e.target.value; const id = location.hash.split('/')[2]; try { await postDetail(id, viewVersion); } catch (error) { alert(error.message); } });
let cropState = null;
const openCropper = (file, type) => new Promise((resolve,reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(Error('Não foi possível ler a imagem.'));
  reader.onload = () => {
    const img = new Image();
    img.onerror = () => reject(Error('Imagem inválida.'));
    img.onload = () => {
      try {
        const avatar = type === 'avatar', outW = avatar ? 640 : 1800, outH = avatar ? 640 : 600;
        const previewW = avatar ? 320 : 540, previewH = avatar ? 320 : 180;
        const base = Math.max(previewW / img.width, previewH / img.height);
        cropState = { img, type, outW, outH, previewW, previewH, base, zoom: 1, x: 0, y: 0, drag: false, lastX: 0, lastY: 0, resolve };
        openDlg(`<h2>Enquadrar ${avatar ? 'foto de perfil' : 'banner'}</h2>
          <p class="mu crop-help">Arraste a imagem para escolher a área visível. Ajuste o zoom até ficar como deseja.</p>
          <div class="crop-stage ${avatar ? 'is-avatar' : 'is-banner'}"><canvas id="crop-preview" width="${previewW}" height="${previewH}"></canvas></div>
          <label class="field crop-zoom"><span>Zoom</span><input id="crop-zoom" type="range" min="1" max="3" step=".01" value="1"></label>
          <div class="crop-actions"><button type="button" class="btn ghost" data-crop-cancel>Cancelar</button><button type="button" class="btn" data-crop-save>Usar esta imagem</button></div>`);
        const canvas = $('#crop-preview'), ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) throw Error('Não foi possível abrir o editor de imagem.');
        const draw = () => {
          if (!cropState) return;
          const scale = base * cropState.zoom, w = img.width * scale, h = img.height * scale;
          const x = (previewW - w) / 2 + cropState.x, y = (previewH - h) / 2 + cropState.y;
          ctx.clearRect(0, 0, previewW, previewH); ctx.drawImage(img, x, y, w, h);
        };
        cropState.draw = draw; draw();
        canvas.addEventListener('pointerdown', ev => {
          if (!cropState) return;
          cropState.drag = true; cropState.lastX = ev.clientX; cropState.lastY = ev.clientY;
          canvas.setPointerCapture(ev.pointerId);
        });
        canvas.addEventListener('pointermove', ev => {
          if (!cropState?.drag) return;
          const rect = canvas.getBoundingClientRect(), factor = previewW / rect.width;
          const scale = base * cropState.zoom, w = img.width * scale, h = img.height * scale;
          cropState.x = Math.max(previewW - w, Math.min(0, cropState.x + (ev.clientX - cropState.lastX) * factor));
          cropState.y = Math.max(previewH - h, Math.min(0, cropState.y + (ev.clientY - cropState.lastY) * factor));
          cropState.lastX = ev.clientX; cropState.lastY = ev.clientY; draw();
        });
        canvas.addEventListener('pointerup', () => { if (cropState) cropState.drag = false; });
        canvas.addEventListener('pointercancel', () => { if (cropState) cropState.drag = false; });
        $('#crop-zoom')?.addEventListener('input', ev => {
          if (!cropState) return;
          cropState.zoom = Number(ev.target.value);
          const scale = base * cropState.zoom, w = img.width * scale, h = img.height * scale;
          cropState.x = Math.max(previewW - w, Math.min(0, cropState.x));
          cropState.y = Math.max(previewH - h, Math.min(0, cropState.y)); draw();
        });
      } catch (error) { cropState = null; reject(error); }
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
});
const finishCrop = async () => {
  if (!cropState) return;
  const s = cropState, scale = Math.max(s.outW / s.img.width, s.outH / s.img.height) * s.zoom;
  const sourceW = s.outW / scale, sourceH = s.outH / scale;
  const centerX = s.img.width / 2 - s.x / (s.base * s.zoom), centerY = s.img.height / 2 - s.y / (s.base * s.zoom);
  const sx = Math.max(0, Math.min(s.img.width - sourceW, centerX - sourceW / 2));
  const sy = Math.max(0, Math.min(s.img.height - sourceH, centerY - sourceH / 2));
  const canvas = document.createElement('canvas'); canvas.width = s.outW; canvas.height = s.outH;
  const ctx = canvas.getContext('2d'); if (!ctx) throw Error('Não foi possível processar a imagem.');
  ctx.drawImage(s.img, sx, sy, sourceW, sourceH, 0, 0, s.outW, s.outH);
  const data = canvas.toDataURL('image/webp', .84);
  if (data.length > 2800000) throw Error('A imagem ficou muito grande. Escolha outra imagem.');
  editMediaDraft[s.type]=data;
  cropState = null;
  s.resolve(true);
  await editForm(true);
};
document.addEventListener('change',async e=>{
  const input=e.target.closest('[data-media]');if(!input||!input.files?.[0])return;
  const file=input.files[0],type=input.dataset.media;
  if(input.form?.id==='edit-profile-form'){
    editTextDraft={name:$('#edit-name')?.value??'',bio:$('#edit-bio')?.value??'',location:$('[name=location]')?.value??'',website:$('[name=website]')?.value??'',birth_date:$('[name=birth_date]')?.value??'',profile_theme:$('[name=profile_theme]')?.value??''};
  }
  if(file.size>8*1024*1024){alert('A imagem deve ter no máximo 8 MB.');input.value='';return}
  if(!/^image\/(jpeg|png|webp|gif)$/.test(file.type)){alert('Formato de imagem não suportado.');input.value='';return}
  try{
    if(file.type==='image/gif'){
      const reader=new FileReader();const data=await new Promise((ok,no)=>{reader.onload=()=>ok(reader.result);reader.onerror=()=>no(Error('Não foi possível ler a imagem.'));reader.readAsDataURL(file)});
      if(data.length>2800000)throw Error('GIF muito grande. Escolha um arquivo menor.');
      editMediaDraft[type]=data;
      await editForm(true);
    }else await openCropper(file,type);
  }catch(err){alert(err.message)}finally{input.value=''}
});
document.addEventListener('click',async e=>{
  const clear=e.target.closest('[data-clear-media]');
  if(clear){
    const type=clear.dataset.clearMedia;
    editMediaDraft[type]=null;
    await editForm(true);
    return;
  }
  if(e.target.closest('[data-crop-cancel]')){
    const state=cropState;cropState=null;
    if(dlg?.open)dlg.close();
    state?.resolve(false);
    setTimeout(()=>editForm(true).catch(()=>{}),0);
  }
  if(e.target.closest('[data-crop-save]')){const b=e.target.closest('[data-crop-save]');b.disabled=true;try{await finishCrop()}catch(err){alert(err.message);b.disabled=false}}
});

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-comment-reply],[data-comment-reply-clear],[data-comment-like],[data-comment-repost],[data-n="home"],[data-auth],[data-tab],[data-load-more],[data-reload-feed],[data-like],[data-repost],[data-unrepost],[data-edit-post],[data-delete-post],[data-edit-post-remove-image],[data-bookmark],[data-share],[data-focus-reply],[data-scroll-comments],[data-remove-post-image],[data-clear-media],[data-follow-list],[data-follow-tab],[data-follow-retry],[data-follow-more],[data-follow-profile],[data-follow],[data-switch],[data-act],[data-close]');
  if (!t) {
    const card = e.target.closest('.post[data-post-id]');
    if (card && !e.target.closest('a,button,input,textarea,form')) { openPost(card.dataset.postId); return; }
    const m = $('#menu'); if (m && !m.hidden && !e.target.closest('.acc-wrap')) m.hidden = true; return;
  }
  const d = t.dataset;
  try {
    if(d.commentReply!==undefined){
      e.preventDefault();e.stopPropagation();setCommentReply(d.commentReply,d.commentAuthor);return;
    }
    if(d.commentReplyClear!==undefined){
      e.preventDefault();e.stopPropagation();clearCommentReply(t.closest('form'));return;
    }
    if(d.commentLike!==undefined){
      e.preventDefault();e.stopPropagation();await toggleCommentAction(t,'like');return;
    }
    if(d.commentRepost!==undefined){
      e.preventDefault();e.stopPropagation();await toggleCommentAction(t,'repost');return;
    }
    if(t.matches('[data-n="home"]')){
      e.preventDefault();
      homeTab='all';
      feedCursor=null;
      feedBusy=false;
      if(location.hash==='#/home')await route();
      else location.hash='#/home';
      return;
    }
    if (d.auth) authScreen(d.auth);
    else if (d.close !== undefined) { dlg.classList.remove('follow-list-dialog','edit-profile-dialog'); delete dlg.dataset.followOwner; delete dlg.dataset.followKind; dlg.close(); }
    else if (d.followProfile !== undefined) { dlg.classList.remove('follow-list-dialog'); dlg.close(); }
    else if (d.followList) openFollowList(d.followOwner,d.followList,d.followName||d.followOwner);
    else if (d.followTab) {
      const owner=d.followOwner||dlg.dataset.followOwner, name=d.followName||owner;
      openFollowList(owner,d.followTab,name);
    }
    else if (d.followRetry !== undefined) loadFollowList(dlg.dataset.followOwner,dlg.dataset.followKind,dlg.dataset.followOwner);
    else if (d.followMore !== undefined) loadFollowList(dlg.dataset.followOwner,dlg.dataset.followKind,dlg.dataset.followOwner,true);
    else if (d.removePostImage !== undefined) { postImageData = null; const input = $('#post-image-file'), preview = $('#post-image-preview'), image = $('#post-image-preview-img'); if (input) input.value = ''; if (image) image.removeAttribute('src'); if (preview) preview.hidden = true; }
    else if (d.loadMore !== undefined) await loadFeedPage(true, viewVersion);
    else if (d.reloadFeed !== undefined) { feedCursor = null; await loadFeedPage(false, viewVersion); }
    else if (d.tab) { homeTab = d.tab; route(); }
    else if (d.like) {
      const r = await api(`/api/posts/${d.like}/like`, 'POST');
      refreshNotificationBadge();
      if (t.isConnected) { t.classList.toggle('on', r.liked); t.setAttribute('aria-pressed', r.liked); const count = t.querySelector('span'); if (count) count.textContent = r.likes || ''; const stat = $('.detail-stats span:nth-child(2) b'); if (stat) stat.textContent = r.likes; }
    } else if (d.repost || d.unrepost) {
      const postId=d.repost||d.unrepost;
      const r = await api(`/api/posts/${postId}/repost`, 'POST');
      refreshNotificationBadge();
      if (t.isConnected) { t.classList.toggle('on', r.reposted); t.setAttribute('aria-pressed', r.reposted); t.setAttribute('aria-label',r.reposted?'Desfazer repost':'Repostar');t.title=r.reposted?'Desfazer repost':'Repostar';const count = t.querySelector('span'); if (count) count.textContent = r.reposts || ''; const stat = $('.detail-stats span:nth-child(1) b'); if (stat) stat.textContent = r.reposts; } if(d.unrepost&&!r.reposted)t.remove();
    } else if (d.editPost) { await editPostForm(d.editPost); }
    else if (d.deletePost) { if(!confirm('Excluir esta publicação permanentemente? Essa ação não pode ser desfeita.'))return; await api('/api/posts/'+encodeURIComponent(d.deletePost),'DELETE'); if(location.hash.startsWith('#/post/'))location.hash=postBack||'#/home';else if(location.hash.startsWith('#/u/')){profileCache.delete(cur().handle.toLowerCase());await route();}else{document.querySelectorAll(`[data-post-id="${d.deletePost}"]`).forEach(node=>node.remove());} }
    else if (d.editPostRemoveImage !== undefined) { editPostImageState={changed:true,data:null};const wrap=dlg.querySelector('.edit-post-image-wrap');if(wrap)wrap.innerHTML='<p class="mu">A imagem será removida ao salvar.</p>';const input=dlg.querySelector('[data-edit-post-image]');if(input)input.value=''; }
    else if (d.comment) { openPost(d.comment); }
    else if (d.scrollComments !== undefined) { $('#post-replies')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    else if (d.focusReply) {
      const field = $('#detail-reply');
      field?.focus();
      field?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (d.bookmark) {
      const r = await api(`/api/posts/${d.bookmark}/bookmark`, 'POST');
      if (t.isConnected) {
        t.classList.toggle('on', r.bookmarked);
        t.setAttribute('aria-pressed', r.bookmarked);
        const count = t.querySelector('span');
        if (count) count.textContent = Number(r.bookmarks) ? new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(r.bookmarks) : '';
      }
    } else if (d.share) {
      const url = new URL('/#/post/' + d.share, location.origin).href;
      try {
        if (navigator.share) await navigator.share({ title: 'Publicação', url });
        else if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url);
          t.title = 'Link copiado';
        } else window.prompt('Copie o link da publicação:', url);
      } catch (error) {
        if (error.name !== 'AbortError') window.prompt('Copie o link da publicação:', url);
      }
    } else if (d.follow) {
      const wasFollowing=t.classList.contains('on');
      const r = await api('/api/follow/' + d.follow, 'POST');
      profileCache.delete(String(d.follow).toLowerCase());
      refreshNotificationBadge();
      if (t.isConnected) { t.textContent = r.following ? 'Seguindo' : r.requested ? 'Solicitado' : 'Seguir'; t.classList.toggle('on', r.following); t.classList.toggle('requested', !!r.requested); }
      const currentProfile=(location.hash.slice(2).split('/')[0]==='u' ? decodeURIComponent(location.hash.slice(4)).toLowerCase() : '');
      const followerDelta=Number(!!r.following)-Number(wasFollowing);
      if(currentProfile===String(d.follow).toLowerCase()&&followerDelta){const count=$('#fc');if(count)count.textContent=String(Math.max(0,Number(count.textContent)+followerDelta));}
      suggestions();
    } else if (d.switch) { $('#menu').hidden = true; await refreshMe(await api('/api/accounts/switch', 'POST', { id: +d.switch })); }
    else if (d.act === 'compose') {
      if ((location.hash.slice(2).split('/')[0] || 'home') !== 'home') {
        location.hash = '#/home';
        setTimeout(() => $('#pt')?.focus(), 90);
      } else {
        $('#pt')?.focus();
        $('#pt')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
    else if (d.act === 'menu') { const m = $('#menu'); m.hidden = !m.hidden; t.setAttribute('aria-expanded', !m.hidden); }
    else if (d.act === 'newacc') { $('#menu').hidden = true; accForm(); }
    else if (d.act === 'password') { $('#menu').hidden = true; passwordForm(); }
    else if (d.act === 'delete-account') { $('#menu').hidden = true; deleteAccountForm(); }
    else if (d.act === 'admin-reset') { $('#menu').hidden = true; adminResetForm(); }
    else if (d.act === 'edit') editForm();
    else if (t.hasAttribute('data-copy-reset')) { const input=dlg.querySelector('[data-form="admin-reset"] input[readonly]'); if(input){input.select();if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(input.value);else document.execCommand('copy');t.textContent='Copiado';} }
    else if (d.act === 'logout') { await api('/api/auth/logout', 'POST'); me = null; location.hash = ''; authScreen(); }
  } catch (x) { alert(x.message); }
});
dlg.addEventListener('close', () => { dlg.classList.remove('edit-profile-dialog','follow-list-dialog'); delete dlg.dataset.followOwner; delete dlg.dataset.followKind; });
dlg.addEventListener('cancel', () => {
  if (cropState) {
    const state=cropState;cropState=null;state.resolve(false);
    setTimeout(()=>editForm(true).catch(()=>{}),0);
  } else {
    editMediaDraft={};editTextDraft={};
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { const m = $('#menu'); if (m) m.hidden = true; }
  if (e.key === 'Enter' && e.target.matches('.post[data-post-id]')) openPost(e.target.dataset.postId);
});
document.addEventListener('visibilitychange', () => {
  if(document.hidden){
    if(messageRefresh){clearInterval(timer);timer=null;}
    return;
  }
  if(me)refreshNotificationBadge();
  if(messageRefresh){
    clearInterval(timer);
    messageRefresh().catch(()=>{});
    timer=setInterval(()=>{if(messageRefresh)messageRefresh().catch(()=>{});},8000);
  }
});
window.addEventListener('hashchange', route);
(async () => { const resetToken=new URLSearchParams(location.search).get('reset'); if(resetToken){authScreen('reset');return;} try { me = await api('/api/me'); shell(); route(); } catch { authScreen(); } })();

document.addEventListener('click',event=>{
  if(!event.target.closest('[data-remove-post-image]'))return;
  postImageData=null;postImagesData=[];
  const preview=$('#post-image-preview'),image=$('#post-image-preview-img'),count=$('#post-image-count'),input=$('#post-image-file');
  if(preview)preview.hidden=true;if(image)image.removeAttribute('src');if(count)count.textContent='';if(input)input.value='';
});
