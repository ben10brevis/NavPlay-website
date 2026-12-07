/* NavPlay Web — independent browser client for user-supplied media addons.
 * Addon transport follows the public Stremio addon protocol. See NOTICE.md.
 */
(() => {
  'use strict';
  const $ = (s, root=document) => root.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const store = {
    get(key, fallback) { try { const v=localStorage.getItem('navplay:'+key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem('navplay:'+key, JSON.stringify(value)); } catch { toast('Could not save browser storage.','error'); } }
  };
  const state = {
    addons: store.get('addons', []), watchlist: store.get('watchlist', []),
    theme: store.get('theme', 'midnight'), catalogs: [], currentMeta: null,
    activeStreams: [], route: 'home', searchTimer: null, tmdbItems: []
  };
  const view = $('#view'), modalRoot = $('#modal-root');
  const titleCase = s => String(s||'').replace(/[-_]/g,' ').replace(/\b\w/g, x=>x.toUpperCase());
  function toast(message, type='') {
    const node=document.createElement('div'); node.className='toast '+type; node.textContent=message;
    $('#toast-root').append(node); setTimeout(()=>node.remove(),3400);
  }
  function updateCounts() {
    $('#watch-count').textContent=state.watchlist.length||'';
    $('#addon-count').textContent=state.addons.length||'';
    $('#addon-status').textContent=state.addons.length ? state.addons.length+' source'+(state.addons.length===1?'':'s')+' connected' : 'No addons yet';
  }
  function routeName() {
    const r=(location.hash||'#home').slice(1).split('?')[0];
    return ['home','discover','search','watchlist','addons','settings'].includes(r) ? r : 'home';
  }
  function setActiveNav(route) {
    document.querySelectorAll('[data-route]').forEach(a=>a.classList.toggle('active',a.dataset.route===route));
    const labels={home:'Home',discover:'Discover',search:'Search',watchlist:'Watchlist',addons:'Addons',settings:'Settings'};
    $('#breadcrumb').innerHTML='Your space <span>/</span> '+labels[route];
  }
  function imageUrl(item) { return item?.poster || item?.posterShape || item?.background || ''; }
  function card(item) {
    const id=String(item.id||''); const saved=state.watchlist.some(x=>x.id===id);
    const poster=imageUrl(item);
    return `<article class="media-card" data-item="${esc(id)}" data-type="${esc(item.type||'movie')}">
      <div class="poster">${poster?'<img loading="lazy" src="'+esc(poster)+'" alt="" onerror="this.style.display=\'none\'">':'<div class="poster-placeholder">'+esc(item.name||'Untitled')+'</div>'}
      <span class="poster-badge">${esc((item.type||'movie').toUpperCase())}</span>
      <button class="poster-save" data-save="${esc(id)}" title="Save to watchlist">${saved?'♥':'♡'}</button></div>
      <div class="media-title" title="${esc(item.name||'Untitled')}">${esc(item.name||'Untitled')}</div>
      <div class="media-meta">${esc(item.releaseInfo||item.year||'')}${item.imdbRating?' · ★ '+esc(item.imdbRating):''}</div>
    </article>`;
  }
  function empty(title, description, action='') {
    return `<div class="empty-state"><b>${esc(title)}</b><p>${esc(description)}</p>${action}</div>`;
  }
  function bindCards(root=view) {
    root.querySelectorAll('[data-item]').forEach(el=>el.addEventListener('click',e=>{
      if(e.target.closest('[data-save]')) return;
      el.dataset.item.startsWith('tmdb:') ? openTmdbDetails(el.dataset.item.slice(5)) : openDetails(el.dataset.item,el.dataset.type);
    }));
    root.querySelectorAll('[data-save]').forEach(btn=>btn.addEventListener('click',e=>{
      e.stopPropagation(); const id=btn.dataset.save;
      const rawTmdb=state.tmdbItems.find(x=>'tmdb:'+x.id===id); const item=(rawTmdb?normalizeTmdb(rawTmdb):null) || state.catalogs.flatMap(c=>c.metas||[]).find(x=>String(x.id)===id) || state.currentMeta;
      if(state.watchlist.some(x=>x.id===id)) state.watchlist=state.watchlist.filter(x=>x.id!==id);
      else if(item) state.watchlist.push({...item,id});
      else { toast('Open this title first to save it.'); return; }
      store.set('watchlist',state.watchlist); btn.textContent=state.watchlist.some(x=>x.id===id)?'♥':'♡'; updateCounts();
    }));
  }
  function normalizeBase(url) {
    let u=url.trim(); if(!/^https?:\/\//i.test(u)) u='https://'+u;
    const parsed=new URL(u);
    if(!['http:','https:'].includes(parsed.protocol)) throw new Error('Only HTTP and HTTPS addon URLs are supported.');
    return parsed.href.replace(/\/$/,'');
  }
  function manifestUrl(base) {
    const u=new URL(base);
    if(!u.pathname.endsWith('/manifest.json')) u.pathname=u.pathname.replace(/\/$/,'')+'/manifest.json';
    return u.href;
  }
  async function fetchJson(url) {
    const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),15000);
    try {
      const response=await fetch(url,{signal:controller.signal,headers:{Accept:'application/json'}});
      if(!response.ok) throw new Error('HTTP '+response.status+' from addon');
      return await response.json();
    } catch(e) {
      if(e.name==='AbortError') throw new Error('Request timed out. Check the addon URL and availability.');
      if(e instanceof TypeError) throw new Error('Could not reach this addon. It may be offline or block browser CORS requests.');
      throw e;
    } finally { clearTimeout(timer); }
  }
  async function loadManifest(input) {
    const base=normalizeBase(input); const url=manifestUrl(base);
    const manifest=await fetchJson(url);
    if(!manifest || !manifest.id || !manifest.name || !Array.isArray(manifest.resources)) throw new Error('This does not look like a valid Stremio-compatible addon manifest.');
    return {url,base,manifest,enabled:true,addedAt:Date.now()};
  }
  function endpoint(addon, resource, type, id, extra={}) {
    const u=new URL(addon.url);
    const suffix='/'+encodeURIComponent(resource)+'/'+encodeURIComponent(type)+'/'+encodeURIComponent(id)+'.json';
    u.pathname=u.pathname.replace(/\/manifest\.json$/,'').replace(/\/$/,'')+suffix;
    Object.entries(extra).forEach(([k,v])=>{if(v!==undefined&&v!==null&&v!=='')u.searchParams.set('extra_'+k,String(v));});
    return u.href;
  }
  function supports(addon, resource, type) {
    const resources=addon.manifest.resources||[];
    const entry=resources.find(r=>(typeof r==='string'?r:r.name)===resource);
    if(!entry) return false;
    const types=typeof entry==='object'&&entry.types ? entry.types : addon.manifest.types;
    return !types?.length || types.includes(type);
  }
  async function requestAll(resource,type,id,extra={}) {
    const relevant=state.addons.filter(a=>a.enabled!==false&&supports(a,resource,type));
    const results=await Promise.allSettled(relevant.map(async addon=>{
      const data=await fetchJson(endpoint(addon,resource,type,id,extra));
      return {addon,data};
    }));
    return results.filter(r=>r.status==='fulfilled').map(r=>r.value);
  }

  function tmdbKey() { return store.get('tmdbApiKey','').trim(); }
  async function tmdbFetch(path) {
    const key=tmdbKey();
    if(!key) throw new Error('Add your TMDB API key in Settings to load movie discovery.');
    const url=new URL('https://api.themoviedb.org/3/'+path.replace(/^\//,''));
    url.searchParams.set('api_key',key);
    const response=await fetch(url.href,{headers:{Accept:'application/json'}});
    if(!response.ok) throw new Error('TMDB request failed (HTTP '+response.status+'). Check the API key in Settings.');
    return response.json();
  }
  const tmdbPoster = path => path ? 'https://image.tmdb.org/t/p/w500'+path : '';
  const tmdbBackdrop = path => path ? 'https://image.tmdb.org/t/p/w1280'+path : '';
  function normalizeTmdb(item) {
    return {id:'tmdb:'+item.id,type:'movie',name:item.title||item.original_title||'Untitled',poster:tmdbPoster(item.poster_path),background:tmdbBackdrop(item.backdrop_path),releaseInfo:(item.release_date||'').slice(0,4),year:(item.release_date||'').slice(0,4),imdbRating:item.vote_average?Number(item.vote_average).toFixed(1):'',description:item.overview||'',genres:[],_tmdbId:item.id};
  }
  function tmdbCard(item) {
    const m=normalizeTmdb(item), saved=state.watchlist.some(x=>String(x.id)===m.id);
    return `<article class="media-card" data-item="${esc(m.id)}" data-type="movie"><div class="poster">${m.poster?'<img loading="lazy" src="'+esc(m.poster)+'" alt="" onerror="this.style.display=\'none\'">':'<div class="poster-placeholder">'+esc(m.name)+'</div>'}<span class="poster-badge">MOVIE</span><button class="poster-save" data-save="${esc(m.id)}" title="Save to watchlist">${saved?'♥':'♡'}</button></div><div class="media-title" title="${esc(m.name)}">${esc(m.name)}</div><div class="media-meta">${esc(m.year)}${m.imdbRating?' · ★ '+esc(m.imdbRating):''}</div></article>`;
  }
  function bindTmdbCards(root=view) {
    root.querySelectorAll('[data-item^="tmdb:"]').forEach(el=>el.addEventListener('click',e=>{
      if(e.target.closest('[data-save]')) return;
      openTmdbDetails(el.dataset.item.slice(5));
    }));
    root.querySelectorAll('[data-save^="tmdb:"]').forEach(btn=>btn.addEventListener('click',e=>{
      e.stopPropagation(); const id=btn.dataset.save;
      const item=state.tmdbItems.find(x=>'tmdb:'+x.id===id);
      if(state.watchlist.some(x=>String(x.id)===id)) state.watchlist=state.watchlist.filter(x=>String(x.id)!==id);
      else if(item) state.watchlist.push(normalizeTmdb(item));
      store.set('watchlist',state.watchlist); btn.textContent=state.watchlist.some(x=>String(x.id)===id)?'♥':'♡'; updateCounts();
    }));
  }
  async function tmdbRow(title,path) {
    const data=await tmdbFetch(path); const items=(data.results||[]).filter(x=>x.poster_path);
    state.tmdbItems.push(...items);
    return `<section class="tmdb-section"><div class="section-head"><div><h2>${esc(title)}</h2><p>Powered by TMDB</p></div></div><div class="poster-rail">${items.slice(0,18).map(tmdbCard).join('')||empty('No titles yet','TMDB returned no results for this row.')}</div></section>`;
  }
  async function openTmdbDetails(id) {
    view.innerHTML=empty('Loading movie…','Fetching movie details from TMDB.');
    try {
      const data=await tmdbFetch('movie/'+encodeURIComponent(id)+'?append_to_response=external_ids');
      const meta=normalizeTmdb(data);
      meta.id='tmdb:'+data.id; meta.genres=(data.genres||[]).map(g=>g.name);
      meta.releaseInfo=data.release_date||meta.releaseInfo;
      meta.description=data.overview||'No overview available.';
      meta._tmdbId=data.id; state.currentMeta=meta;
      view.innerHTML=`<div class="detail-layout tmdb-detail"><div>${meta.poster?'<img class="detail-poster" src="'+esc(meta.poster)+'" alt="">':'<div class="poster poster-placeholder">No artwork</div>'}</div><div class="detail-content"><div class="eyebrow">TMDB · INDIAN & WORLD CINEMA</div><h1>${esc(meta.name)}</h1><div class="detail-tags"><span class="tag">${esc(meta.releaseInfo||'')}</span>${meta.imdbRating?'<span class="tag">★ '+esc(meta.imdbRating)+'</span>':''}<span class="tag">${esc(data.original_language||'').toUpperCase()}</span>${meta.genres.slice(0,4).map(g=>'<span class="tag">'+esc(g)+'</span>').join('')}</div><p>${esc(meta.description)}</p><div class="hero-actions"><button class="button primary" id="load-streams">▶ Find streams in addons</button><button class="button secondary" id="detail-save">${state.watchlist.some(x=>String(x.id)===meta.id)?'♥ Saved':'♡ Add to watchlist'}</button></div><p class="hint">Addon lookup uses the TMDB ID format <b>tmdb:${esc(data.id)}</b>. Results depend on addon support and availability.</p><div id="streams-area"></div></div></div>`;
      $('#detail-save').onclick=()=>{if(state.watchlist.some(x=>String(x.id)===meta.id))state.watchlist=state.watchlist.filter(x=>String(x.id)!==meta.id);else state.watchlist.push({...meta});store.set('watchlist',state.watchlist);updateCounts();$('#detail-save').textContent=state.watchlist.some(x=>String(x.id)===meta.id)?'♥ Saved':'♡ Add to watchlist';};
      $('#load-streams').onclick=()=>loadStreams(meta);
    } catch(e) { view.innerHTML=empty('Could not load movie',e.message); }
  }

  function getCatalogs() {
    return state.addons.filter(a=>a.enabled!==false).flatMap(addon=>(addon.manifest.catalogs||[]).map(c=>({addon,c})));
  }
  async function loadCatalogs(search='') {
    const catalogs=getCatalogs(); state.catalogs=[];
    if(!catalogs.length) return [];
    const jobs=catalogs.map(async ({addon,c})=>{
      const extra={};
      (c.extra||[]).forEach(x=>{if(x.isRequired&&x.name!=='search') extra[x.name]=x.options?.[0]||'';});
      if(search && (c.extra||[]).some(x=>x.name==='search')) extra.search=search;
      else if(search) return null;
      const result=await fetchJson(endpoint(addon,'catalog',c.type,c.id,extra));
      return {addon,c,metas:result.metas||[]};
    });
    const results=await Promise.allSettled(jobs);
    state.catalogs=results.filter(x=>x.status==='fulfilled'&&x.value).map(x=>x.value);
    return state.catalogs;
  }
  function catalogMarkup(catalogs) {
    if(!catalogs.length) return empty('Nothing to show yet','Connect an addon that provides catalogs. Your library will appear here.','<button class="button primary" data-open-add>＋ Add your first addon</button>');
    return catalogs.map(c=>`<section><div class="section-head"><div><h2>${esc(c.c.name)}</h2><p>${esc(c.addon.manifest.name)} · ${esc(c.c.type)}</p></div></div><div class="media-grid">${c.metas.length?c.metas.map(card).join(''):empty('No titles returned','This catalog is currently empty.')}</div></section>`).join('');
  }
  async function renderHome() {
    state.tmdbItems=[];
    view.innerHTML=`<section class="hero tmdb-hero"><div class="hero-content"><div class="eyebrow">TELUGU FIRST · PAN-INDIA CINEMA</div><h1>Every story.<br>One screen.</h1><p>Discover Telugu, Tamil, Hindi, Malayalam, Kannada and movies from around the world — then find streams through your compatible addons.</p><div class="hero-actions"><a class="button primary" href="#search">Search all movies ↗</a><button class="button secondary" data-open-add>＋ Add a source</button></div></div><div class="hero-orb"></div></section><div id="tmdb-home"><div class="empty-state"><b>Loading your cinema</b><p>Fetching Pan-India movie discovery…</p></div></div><div id="home-catalogs"></div>`;
    if(tmdbKey()) {
      try {
        const rows=await Promise.all([
          tmdbRow('Trending in India','trending/movie/week?region=IN'),
          tmdbRow('Telugu cinema','discover/movie?with_origin_country=IN&with_original_language=te&sort_by=popularity.desc&region=IN'),
          tmdbRow('Tamil cinema','discover/movie?with_origin_country=IN&with_original_language=ta&sort_by=popularity.desc&region=IN'),
          tmdbRow('Hindi cinema','discover/movie?with_origin_country=IN&with_original_language=hi&sort_by=popularity.desc&region=IN'),
          tmdbRow('Malayalam cinema','discover/movie?with_origin_country=IN&with_original_language=ml&sort_by=popularity.desc&region=IN'),
          tmdbRow('Kannada cinema','discover/movie?with_origin_country=IN&with_original_language=kn&sort_by=popularity.desc&region=IN'),
          tmdbRow('Top rated Indian movies','discover/movie?with_origin_country=IN&sort_by=vote_average.desc&vote_count.gte=100&region=IN'),
          tmdbRow('Upcoming movies','movie/upcoming?region=IN')
        ]);
        $('#tmdb-home').innerHTML=rows.join(''); bindCards($('#tmdb-home'));
      } catch(e) { $('#tmdb-home').innerHTML=empty('TMDB is not connected',e.message,'<a class="button primary" href="#settings">Add API key in Settings</a>'); }
    } else {
      $('#tmdb-home').innerHTML=empty('Connect TMDB to explore movies','Add your TMDB API key in Settings. It stays in this browser only.','<a class="button primary" href="#settings">Open Settings</a>');
    }
    $('#home-catalogs').innerHTML='<div class="section-head"><div><h2>Your addon library</h2><p>Catalogs from your connected sources</p></div></div>'+catalogMarkup(await loadCatalogs());
    bindCards($('#home-catalogs'));
  }
  async function renderDiscover() {
    view.innerHTML=`<div class="page-heading"><div><div class="eyebrow">FIND YOUR NEXT FAVOURITE</div><h1 class="page-title">Discover</h1><p class="page-subtitle">Explore catalogs provided by your installed addons.</p></div><button class="button secondary" data-open-add>＋ Add source</button></div><div id="discover-catalogs">${empty('Loading your catalogs','Fetching catalog lists from enabled addons…')}</div>`;
    $('#discover-catalogs').innerHTML=catalogMarkup(await loadCatalogs()); bindCards();
  }
  async function renderSearch() {
    view.innerHTML=`<div class="page-heading"><div><div class="eyebrow">FIND SOMETHING GOOD</div><h1 class="page-title">Search all movies</h1><p class="page-subtitle">Search TMDB's global movie catalogue and your connected addon catalogs.</p></div></div><div class="search-bar"><input id="search-input" class="field" placeholder="Search any movie title…" autocomplete="off"><button id="search-submit" class="button primary">Search</button></div><div id="search-results"></div>`;
    $('#search-input').addEventListener('keydown',e=>{if(e.key==='Enter') runSearch();});
    $('#search-submit').addEventListener('click',runSearch);
    if(state.lastSearch){$('#search-input').value=state.lastSearch;runSearch();}
    else if(!tmdbKey()) $('#search-results').innerHTML=empty('TMDB search is ready to connect','Add your API key in Settings to search the full movie catalogue.','<a class="button primary" href="#settings">Open Settings</a>');
  }
  async function runSearch() {
    const q=$('#search-input')?.value.trim(); if(!q)return; state.lastSearch=q;
    const target=$('#search-results'); target.innerHTML=empty('Searching…','Searching TMDB and connected addons.');
    const sections=[];
    try {
      if(tmdbKey()) {
        const data=await tmdbFetch('search/movie?query='+encodeURIComponent(q)+'&include_adult=false&region=IN');
        state.tmdbItems=data.results||[];
        sections.push('<section><div class="section-head"><div><h2>Movies from TMDB</h2><p>'+state.tmdbItems.length+' result(s)</p></div></div><div class="media-grid">'+(state.tmdbItems.map(tmdbCard).join('')||empty('No TMDB matches','Try another title.'))+'</div></section>');
      }
    } catch(e) { sections.push(empty('TMDB search failed',e.message)); }
    try {
      const results=await loadCatalogs(q);
      const metas=results.flatMap(c=>c.metas.map(m=>({...m,_addon:c.addon.manifest.name})));
      sections.push('<section><div class="section-head"><div><h2>Addon results</h2><p>From your connected sources</p></div></div><div class="media-grid">'+(metas.map(card).join('')||empty('No addon matches','No search-enabled addon returned a match.'))+'</div></section>');
    } catch(e) { sections.push(empty('Addon search unavailable',e.message)); }
    target.innerHTML=sections.join('')||empty('No results','Nothing matched your search.');
    bindCards(target);
  }
  function renderWatchlist() {
    view.innerHTML=`<div class="page-heading"><div><div class="eyebrow">YOUR PERSONAL COLLECTION</div><h1 class="page-title">Watchlist</h1><p class="page-subtitle">Saved in this browser on this device.</p></div></div><div class="media-grid">${state.watchlist.length?state.watchlist.map(card).join(''):empty('Your watchlist is waiting','Tap the heart on any title to keep it close.')}</div>`;
    bindCards();
  }
  function renderAddons() {
    view.innerHTML=`<div class="page-heading"><div><div class="eyebrow">MAKE IT YOURS</div><h1 class="page-title">Addons</h1><p class="page-subtitle">Connect compatible sources using their manifest URL.</p></div><button class="button primary" data-open-add>＋ Add addon</button></div><div class="notice">NavPlay runs addon requests directly in your browser. Addons must allow CORS and use HTTPS when this site is served over HTTPS. Only install sources you trust.</div><div class="addon-list">${state.addons.length?state.addons.map((a,i)=>`<article class="addon-item"><div class="addon-icon">${esc((a.manifest.name||'A').slice(0,1).toUpperCase())}</div><div class="addon-info"><b>${esc(a.manifest.name)}</b><p>${esc(a.url)}</p><p>${esc(a.manifest.description||'No description provided')}</p></div><span class="pill">${a.enabled===false?'Disabled':'Connected'}</span><div class="addon-actions"><button class="button secondary" data-toggle-addon="${i}">${a.enabled===false?'Enable':'Disable'}</button><button class="button danger" data-remove-addon="${i}">Remove</button></div></article>`).join(''):empty('No addons connected','Add a compatible manifest URL to populate NavPlay with catalogs and streams.','<button class="button primary" data-open-add>＋ Add addon</button>')}</div><div class="section-head"><div><h2>Compatibility notes</h2><p>What works in the browser</p></div></div><div class="settings-grid"><div class="setting-card"><h3>Stremio protocol</h3><p>Manifest, catalog, metadata and stream requests are supported. Addon subtitle tracks can be attached when returned by the addon.</p></div><div class="setting-card"><h3>Browser playback</h3><p>MP4/WebM and browser-native formats work where supported. HLS and MPEG-DASH use browser playback libraries. Codec and DRM support depend on your browser.</p></div><div class="setting-card"><h3>Native plugins</h3><p>Android/iOS Nuvio scraper plugins, QuickJS native modules and MPV integrations cannot run directly inside a static web page.</p></div><div class="setting-card"><h3>Privacy</h3><p>Your addon URLs, watchlist and preferences stay in this browser's local storage. Requests go directly from your browser to each addon.</p></div></div>`;
    view.querySelectorAll('[data-toggle-addon]').forEach(b=>b.onclick=()=>{const a=state.addons[+b.dataset.toggleAddon];a.enabled=a.enabled===false;store.set('addons',state.addons);updateCounts();renderAddons();});
    view.querySelectorAll('[data-remove-addon]').forEach(b=>b.onclick=()=>{state.addons.splice(+b.dataset.removeAddon,1);store.set('addons',state.addons);updateCounts();renderAddons();});
  }
  function renderSettings() {
    view.innerHTML=`<div class="page-heading"><div><div class="eyebrow">TUNE YOUR SPACE</div><h1 class="page-title">Settings</h1><p class="page-subtitle">Your preferences and API key are stored locally in this browser.</p></div></div><div class="settings-grid"><div class="setting-card tmdb-settings"><h3>TMDB movie discovery</h3><p>Connect TMDB to show Telugu-first Pan-India movie rows and search the full movie catalogue.</p><label class="field-label" for="tmdb-key">TMDB API key (v3)</label><div class="form-row"><input id="tmdb-key" class="field" type="password" autocomplete="off" placeholder="Paste your TMDB API key"><button class="button primary" id="save-tmdb-key">Save key</button></div><p class="hint">Stored only in this browser's local storage. It is not sent to GitHub or included in the website files. Browser-side API keys can be seen by the person using the browser and in outgoing requests; use a temporary testing key.</p><div class="hero-actions"><button class="button secondary" id="test-tmdb">Test connection</button><button class="button secondary" id="remove-tmdb-key">Remove key</button></div><p class="hint" id="tmdb-status">${tmdbKey()?'A key is saved in this browser.':'No API key saved.'}</p></div><div class="setting-card"><h3>Appearance</h3><p>NavPlay's dark glass interface is designed for low-light viewing.</p><label class="toggle-row">Use reduced motion <input id="reduce-motion" type="checkbox"></label></div><div class="setting-card"><h3>Library data</h3><p>Clear locally stored addons, watchlist and preferences from this browser.</p><button class="button danger" id="clear-data">Clear local data</button></div><div class="setting-card"><h3>Playback</h3><p>Playback is handled by your browser. External HLS/DASH libraries load from jsDelivr when needed.</p><label class="toggle-row">Autoplay next episode <input id="autoplay-next" type="checkbox" disabled></label><p class="hint">Episode autoplay is not enabled yet; this control is reserved for a future release.</p></div><div class="setting-card"><h3>About NavPlay</h3><p>Independent community web client. Not affiliated with NuvioMedia, Stremio or any addon provider.</p><button class="button secondary" id="show-legal">Legal & acknowledgements</button></div></div>`;
    $('#tmdb-key').value=tmdbKey();
    $('#save-tmdb-key').onclick=()=>{const key=$('#tmdb-key').value.trim();if(!key){toast('Paste a TMDB API key first.','error');return;}store.set('tmdbApiKey',key);$('#tmdb-status').textContent='Key saved in this browser. Reload Home to load movie rows.';toast('TMDB key saved locally.');};
    $('#test-tmdb').onclick=async()=>{try{await tmdbFetch('configuration');$('#tmdb-status').textContent='Connection successful — TMDB API key is valid.';toast('TMDB connected.');}catch(e){$('#tmdb-status').textContent=e.message;toast('TMDB connection failed.','error');}};
    $('#remove-tmdb-key').onclick=()=>{localStorage.removeItem('navplay:tmdbApiKey');$('#tmdb-key').value='';$('#tmdb-status').textContent='TMDB key removed from this browser.';toast('TMDB key removed.');};
    $('#reduce-motion').checked=store.get('reduceMotion',false);
    $('#reduce-motion').onchange=e=>{store.set('reduceMotion',e.target.checked);document.documentElement.style.scrollBehavior=e.target.checked?'auto':'smooth';};
    $('#clear-data').onclick=()=>confirmAction('Clear all NavPlay data from this browser? This removes addon URLs and your watchlist.',()=>{['addons','watchlist','theme','reduceMotion','tmdbApiKey'].forEach(k=>localStorage.removeItem('navplay:'+k));state.addons=[];state.watchlist=[];updateCounts();renderSettings();toast('Local data cleared.');});
    $('#show-legal').onclick=showLegal;
  }
  async function openDetails(id,type) {
    view.innerHTML=empty('Loading title…','Fetching metadata and stream availability.');
    const results=await requestAll('meta',type,id);
    let meta=results.map(x=>x.data.meta).find(Boolean);
    if(!meta) meta=state.catalogs.flatMap(c=>c.metas||[]).find(m=>String(m.id)===String(id));
    if(!meta){view.innerHTML=empty('Details unavailable','No connected addon returned metadata for this title.');return;}
    state.currentMeta=meta;
    const poster=imageUrl(meta);
    view.innerHTML=`<div class="detail-layout"><div>${poster?'<img class="detail-poster" src="'+esc(poster)+'" alt="">':'<div class="poster poster-placeholder">No artwork</div>'}</div><div class="detail-content"><div class="eyebrow">${esc((meta.type||type).toUpperCase())} · NAVPLAY LIBRARY</div><h1>${esc(meta.name||'Untitled')}</h1><div class="detail-tags"><span class="tag">${esc(meta.releaseInfo||meta.year||'')}</span>${meta.imdbRating?'<span class="tag">★ '+esc(meta.imdbRating)+'</span>':''}${(meta.genres||[]).slice(0,3).map(g=>'<span class="tag">'+esc(g)+'</span>').join('')}</div><p>${esc(meta.description||'No description was provided by the metadata addon.')}</p><div class="hero-actions"><button class="button primary" id="load-streams">▶ Find streams</button><button class="button secondary" id="detail-save">${state.watchlist.some(x=>x.id===String(meta.id))?'♥ Saved':'♡ Add to watchlist'}</button></div><div id="episodes-area"></div><div id="streams-area"></div></div></div>`;
    $('#detail-save').onclick=()=>{const key=String(meta.id);if(state.watchlist.some(x=>x.id===key))state.watchlist=state.watchlist.filter(x=>x.id!==key);else state.watchlist.push({...meta,id:key});store.set('watchlist',state.watchlist);updateCounts();$('#detail-save').textContent=state.watchlist.some(x=>x.id===key)?'♥ Saved':'♡ Add to watchlist';};
    $('#load-streams').onclick=()=>loadStreams(meta);
    if(Array.isArray(meta.videos)&&meta.videos.length){const ep=$('#episodes-area');ep.innerHTML='<div class="section-head"><div><h2>Episodes</h2><p>'+meta.videos.length+' episode(s)</p></div></div><div class="stream-list">'+meta.videos.map((v,i)=>'<div class="stream-row"><div><b>'+esc(v.title||v.name||('Episode '+(v.episode||i+1)))+'</b><small>'+(v.season?'Season '+esc(v.season)+' · ':'')+'Episode '+esc(v.episode||i+1)+'</small></div><button class="button secondary" data-episode="'+esc(v.id)+'">Choose</button></div>').join('')+'</div>';ep.querySelectorAll('[data-episode]').forEach(btn=>btn.onclick=()=>{const v=meta.videos.find(x=>String(x.id)===btn.dataset.episode);if(v)loadStreams({...meta,id:v.id,name:v.title||v.name||meta.name});});}
  }
  async function loadStreams(meta) {
    const area=$('#streams-area'); if(!area)return;
    area.innerHTML='<div class="section-head"><div><h2>Available streams</h2><p>Checking enabled addons…</p></div></div>';
    const type=meta.type||'movie'; let id=meta.id;
    const results=await requestAll('stream',type,id);
    state.activeStreams=results.flatMap(x=>(x.data.streams||[]).map(s=>({...s,_addon:x.addon.manifest.name})));
    if(!state.activeStreams.length){area.innerHTML=empty('No streams returned','Your enabled addons did not provide a browser-playable stream for this title.');return;}
    area.innerHTML='<div class="section-head"><div><h2>Available streams</h2><p>'+state.activeStreams.length+' option(s) from your addons</p></div></div><div class="stream-list">'+state.activeStreams.map((s,i)=>`<div class="stream-row"><div><b>${esc(s.name||s.title||s.description||'Stream '+(i+1))}</b><small>${esc(s._addon)} · ${esc(s.behaviorHints?.videoSize?Math.round(s.behaviorHints.videoSize/1048576)+' MB':'External source')}</small></div><button class="button primary" data-play-stream="${i}">Play ↗</button></div>`).join('')+'</div>';
    area.querySelectorAll('[data-play-stream]').forEach(b=>b.onclick=()=>playStream(state.activeStreams[+b.dataset.playStream],meta));
  }
  async function playStream(stream,meta) {
    const url=stream.url || stream.externalUrl;
    if(!url){toast('This stream is not a direct browser URL (for example, torrent or native engine source).','error');return;}
    let parsed;try{parsed=new URL(url);}catch{toast('Invalid stream URL.','error');return;}
    if(!['http:','https:','blob:'].includes(parsed.protocol)){toast('This stream protocol is not supported in the browser.','error');return;}
    const root=document.createElement('div');root.className='player-backdrop';
    root.innerHTML=`<div class="player-shell"><div class="player-top"><b>${esc(meta.name||'Now playing')} · ${esc(stream.name||stream.title||stream._addon||'Stream')}</b><button class="close-button" aria-label="Close">✕</button></div><div class="video-wrap"><video controls playsinline preload="metadata"></video><div class="player-error"><div><b>Playback could not start</b><p class="player-note"></p></div></div></div><p class="player-note">If playback fails, check the source format, browser codec support and provider CORS policy. NavPlay does not proxy or host this media.</p></div>`;
    document.body.append(root); const video=$('video',root); const err=$('.player-error',root);
    const close=()=>{try{video.pause();}catch{};if(video._hls)video._hls.destroy();if(video._dash)video._dash.reset();root.remove();};
    $('.close-button',root).onclick=close; root.addEventListener('click',e=>{if(e.target===root)close();});
    const fail=msg=>{err.classList.add('show');$('.player-note',err).textContent=msg;};
    const mime=String(stream.behaviorHints?.mimeType||stream.mimeType||'').toLowerCase();
    const ext=parsed.pathname.toLowerCase();
    const isHls=ext.endsWith('.m3u8')||mime.includes('mpegurl')||mime.includes('x-mpegurl');
    const isDash=ext.endsWith('.mpd')||mime.includes('dash+xml');
    const mediaError=()=>{
      const code=video.error?.code;
      const reasons={
        1:'Playback was cancelled.',
        2:'Network error while downloading the media. The host may be unavailable or blocking this request.',
        3:'The browser could not decode this media. The video/audio codec may be unsupported.',
        4:'The browser does not support this media source or its format.'
      };
      fail(reasons[code]||'The browser could not play this source. It may be unsupported or blocked by the media host.');
    };
    video.addEventListener('error',mediaError);
    video.addEventListener('loadedmetadata',()=>err.classList.remove('show'),{once:true});
    try {
      if(isHls && window.Hls?.isSupported()) {
        const h=new Hls({enableWorker:true});
        video._hls=h;
        h.on(Hls.Events.ERROR,(_,data)=>{
          if(data.fatal) {
            const detail=data.details||data.type||'unknown HLS error';
            fail('HLS '+(data.type||'error')+': '+detail+'. The stream host may require CORS headers.');
          }
        });
        h.loadSource(url); h.attachMedia(video);
      } else if(isHls && video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src=url; video.load();
      } else if(isDash && window.dashjs) {
        const d=dashjs.MediaPlayer().create(); video._dash=d;
        d.on(dashjs.MediaPlayer.events.ERROR,e=>fail('DASH playback error: '+(e?.event?.message||e?.error?.message||'source or network failure')+'.'));
        d.initialize(video,url,false);
      } else {
        video.src=url; video.load();
      }
      const subtitleResults=await requestAll('subtitles',meta.type||'movie',meta.id);
      const addonSubtitles=subtitleResults.flatMap(x=>x.data.subtitles||[]);
      addonSubtitles.forEach((sub,i)=>{
        if(sub.url){
          const track=document.createElement('track');track.kind='subtitles';
          track.label=sub.lang||sub.label||'Subtitle '+(i+1);
          track.srclang=sub.lang||'und';track.src=sub.url;video.append(track);
        }
      });
      const attemptPlay=()=>video.play().catch(e=>{
        if(e?.name==='NotAllowedError') toast('Press Play on the video — your browser requires a user gesture.','');
        else if(e?.name!=='AbortError') fail('Could not start playback: '+(e?.message||e.name||'unknown error'));
      });
      if(video.readyState>=1) attemptPlay();
      else video.addEventListener('loadedmetadata',attemptPlay,{once:true});
    } catch(e){fail(e.message||'Unexpected player error.');}
  }
  function openModal(title,body,onSubmit) {
    modalRoot.innerHTML=`<div class="modal-backdrop"><div class="modal-card"><div class="modal-head"><h2>${esc(title)}</h2><button class="close-button" data-close>✕</button></div>${body}</div></div>`;
    $('[data-close]',modalRoot).onclick=()=>modalRoot.innerHTML='';
    $('.modal-backdrop',modalRoot).onclick=e=>{if(e.target.classList.contains('modal-backdrop'))modalRoot.innerHTML='';};
    if(onSubmit) onSubmit(modalRoot);
  }
  function addAddonModal() {
    openModal('Connect an addon',`<form id="addon-form"><div class="form-group"><label class="field-label" for="addon-url">Addon manifest URL</label><input id="addon-url" class="field" type="url" placeholder="https://example.com/manifest.json" required><p class="hint">Paste a complete manifest URL or the addon base URL. NavPlay will validate the manifest before saving it.</p></div><div class="notice">Only add sources you trust. Addon providers may receive your requests and IP address. NavPlay stores the URL locally and does not operate a media proxy.</div><div class="modal-actions"><button type="button" class="button secondary" data-close>Cancel</button><button class="button primary" type="submit">Connect addon</button></div></form>`,root=>{
      $('#addon-form',root).onsubmit=async e=>{e.preventDefault();const btn=$('button[type=submit]',root);btn.disabled=true;btn.textContent='Checking…';
        try{const addon=await loadManifest($('#addon-url',root).value);if(state.addons.some(a=>a.url===addon.url))throw new Error('This addon is already connected.');state.addons.push(addon);store.set('addons',state.addons);updateCounts();modalRoot.innerHTML='';toast('Connected '+addon.manifest.name);if(state.route==='addons')renderAddons();else location.hash='#discover';}
        catch(err){toast(err.message,'error');btn.disabled=false;btn.textContent='Connect addon';}
      };
    });
  }
  function confirmAction(message,action){openModal('Please confirm',`<p class="page-subtitle">${esc(message)}</p><div class="modal-actions"><button class="button secondary" data-close>Cancel</button><button class="button danger" id="confirm-go">Confirm</button></div>`,root=>{$('#confirm-go',root).onclick=()=>{modalRoot.innerHTML='';action();};});}
  function showLegal() {
    openModal('About NavPlay',`<p class="page-subtitle">NavPlay is an independent, browser-based media interface. It is not affiliated with or endorsed by NuvioMedia, Stremio, TMDB or any addon provider.</p><div class="notice"><b>Open-source acknowledgement</b><br>NavPlay is inspired by the user-facing media-library and addon concepts of Nuvio Mobile. The original Nuvio Mobile project is maintained by NuvioMedia and is licensed under GPL-3.0. This repository contains an independent browser implementation and does not bundle the native Kotlin/MPV application.</div><p class="hint">This software is provided as-is, without warranty. Use only media sources and content you are authorized to access. See the repository's LICENSE and NOTICE files.</p><div class="modal-actions"><button class="button primary" data-close>Got it</button></div>`);
  }
  async function render() {
    state.route=routeName(); setActiveNav(state.route); updateCounts();
    const renderers={home:renderHome,discover:renderDiscover,search:renderSearch,watchlist:renderWatchlist,addons:renderAddons,settings:renderSettings};
    await renderers[state.route]();
    view.querySelectorAll('[data-open-add]').forEach(b=>b.onclick=addAddonModal);
  }
  window.addEventListener('hashchange',render);
  $('#quick-add').onclick=addAddonModal; $('#quick-search').onclick=()=>location.hash='#search';
  $('#about-button').onclick=showLegal;
  document.querySelectorAll('.mobile-nav [data-route]').forEach(a=>a.addEventListener('click',()=>{document.querySelectorAll('.mobile-nav [data-route]').forEach(n=>n.classList.toggle('active',n===a));}));
  updateCounts(); render();
  if('serviceWorker' in navigator && location.protocol.startsWith('http')) window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
})();