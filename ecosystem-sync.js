/* Ecosistema Pessoal: sync opt-in, optimistic revisions, offline-first. */
(() => {
  const cfg=window.ecosystemAdapter;
  if(!cfg)return;
  const URL_PROJECT='https://dbwmbpzngrjlicmhmjew.supabase.co';
  const PUBLIC_KEY='sb_publishable__lW0rvXGNqQlDM4F1u6ThQ_f-BEyqA2';
  const META='ecosistema-sync-v1:'+cfg.app;
  const panel=document.createElement('details');
  panel.className=cfg.app==='calio'?'card':'elite-panel';
  panel.innerHTML='<summary style="cursor:pointer;font-weight:700">☁ Conta e sincronização</summary><p data-role="status" role="status" aria-live="polite">A iniciar…</p><div data-role="auth"><label>Email<input data-role="email" type="email" autocomplete="email" placeholder="O teu email"></label><label>Palavra-passe<input data-role="password" type="password" autocomplete="current-password" placeholder="Palavra-passe da conta"></label><div style="display:flex;flex-wrap:wrap;gap:8px"><button type="button" data-role="login">Entrar</button><button type="button" data-role="signup">Criar conta</button></div></div><div data-role="sync" hidden><div style="display:flex;flex-wrap:wrap;gap:8px"><button type="button" data-role="activate">Ativar sincronização</button><button type="button" data-role="now">Sincronizar agora</button><button type="button" data-role="logout">Terminar sessão</button></div><div data-role="conflict" hidden><p>As cópias local e remota são diferentes. Exporta uma cópia antes de escolher qual conservar.</p><div style="display:flex;flex-wrap:wrap;gap:8px"><button type="button" data-role="local">Manter neste dispositivo</button><button type="button" data-role="cloud">Usar dados da nuvem</button></div></div></div><small>Os dados continuam neste dispositivo, mesmo sem internet ou após terminar sessão. Nunca mudes de conta num dispositivo partilhado sem salvaguardar e limpar os dados locais.</small>';
  cfg.mount(panel);
  const el=k=>panel.querySelector('[data-role="'+k+'"]');
  const status=s=>el('status').textContent=s;
  let client,session=null,busy=false,conflict=false,initializing=false;
  const meta=()=>{try{return JSON.parse(localStorage.getItem(META))||null}catch{return null}};
  const record=(owner,revision,hash)=>localStorage.setItem(META,JSON.stringify({owner,revision,hash}));
  const stable=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
  async function digest(v){
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stable(v)));
    return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  }
  const snapshot=()=>JSON.parse(JSON.stringify(cfg.read()));
  const uid=()=>session?.user?.id;
  function refreshUI(){
    const m=meta(),id=uid();
    el('auth').hidden=!!id;el('sync').hidden=!id;
    el('activate').hidden=!!m;
    el('now').hidden=!m;
    el('conflict').hidden=!conflict||!id||(m&&m.owner!==id);
    if(!id)status(navigator.onLine?'Sem conta ligada. Os dados ficam neste dispositivo.':'Offline. Os dados ficam neste dispositivo.');
    else if(m&&m.owner!==id)status('Este dispositivo contém dados associados a outra conta. A sincronização está bloqueada para evitar misturas.');
    else if(!m)status('Sessão iniciada. Ativa a sincronização para escolher a cópia inicial.');
  }
  function changedConflict(message){
    conflict=true;refreshUI();status(message||'Conflito: as duas cópias foram alteradas. Escolhe qual conservar.');
  }
  async function send(id,local,hash,remote){
    let result;
    if(remote){
      result=await client.from('app_data').update({data:local,revision:remote.revision+1,updated_at:new Date().toISOString()}).eq('user_id',id).eq('app',cfg.app).eq('revision',remote.revision).select('revision').maybeSingle();
    }else{
      result=await client.from('app_data').insert({user_id:id,app:cfg.app,data:local,revision:1}).select('revision').single();
    }
    if(result.error)throw result.error;
    if(!result.data){changedConflict('A nuvem mudou durante a gravação. Sincroniza novamente.');return}
    if(uid()!==id)return;
    record(id,result.data.revision,hash);conflict=false;refreshUI();status('Sincronizado · '+new Date().toLocaleTimeString('pt-PT'));
  }
  async function acceptRemote(id,remote,remoteHash,localHash,explicit){
    if(uid()!==id)return;
    if(await digest(snapshot())!==localHash){changedConflict('Os dados locais mudaram durante a sincronização. Tenta novamente.');return}
    if(!explicit&&cfg.editing?.()){status('Há uma alteração pendente na nuvem. Fecha o editor para sincronizar.');return}
    // Keep an immediately preceding copy on this device before replacing.
    localStorage.setItem(META+':recovery',JSON.stringify({savedAt:new Date().toISOString(),data:snapshot()}));
    await cfg.apply(remote.data);
    record(id,remote.revision,remoteHash);conflict=false;refreshUI();status('Dados da nuvem recebidos · '+new Date().toLocaleTimeString('pt-PT'));
  }
  async function sync(mode='auto'){
    if(busy||!client||!uid())return;
    if(!navigator.onLine){status('Offline. As alterações ficam neste dispositivo.');return}
    const id=uid(),m=meta();
    if(m&&m.owner!==id){refreshUI();return}
    if(!m&&mode==='auto')return;
    if(conflict&&mode==='auto')return;
    busy=true;
    try{
      status('A verificar as cópias…');
      const local=snapshot(),hash=await digest(local);
      const {data:remote,error}=await client.from('app_data').select('data,revision').eq('user_id',id).eq('app',cfg.app).maybeSingle();
      if(error)throw error;
      if(uid()!==id)return;
      if(await digest(snapshot())!==hash){status('Dados locais alterados. A sincronização será repetida.');return}
      if(!remote){
        if(m){changedConflict('O registo remoto não existe. Confirma para guardar a cópia local novamente.');if(mode!=='local')return}
        if(mode==='cloud'){changedConflict('Não existe uma cópia na nuvem.');return}
        if(!m&&mode!=='local'&&!confirm('Guardar os dados atuais nesta conta Supabase e ativar a sincronização automática?')){refreshUI();return}
        await send(id,local,hash,null);return;
      }
      const remoteHash=await digest(remote.data);
      if(hash===remoteHash){record(id,remote.revision,hash);conflict=false;refreshUI();status('Sincronizado · '+new Date().toLocaleTimeString('pt-PT'));return}
      if(mode==='local'){
        if(!confirm('Substituir a cópia na nuvem pelos dados atuais deste dispositivo? Confirma que guardaste a outra cópia.'))return;
        await send(id,local,hash,remote);return;
      }
      if(mode==='cloud'){
        if(!confirm('Substituir os dados deste dispositivo pela cópia da nuvem? Confirma que guardaste a cópia local.'))return;
        await acceptRemote(id,remote,remoteHash,hash,true);return;
      }
      if(!m){changedConflict('Já existe uma cópia nesta conta. Escolhe qual conservar.');return}
      if(m.hash===hash){await acceptRemote(id,remote,remoteHash,hash,false);return}
      if(m.hash===remoteHash){
        if(cfg.isEmpty?.(local)&&!cfg.isEmpty?.(remote.data)){changedConflict('Os dados locais parecem vazios. A cópia da nuvem foi protegida. Escolhe qual conservar.');return}
        await send(id,local,hash,remote);return
      }
      changedConflict();
    }catch(e){status('Não sincronizado: '+(e.message||'erro de ligação')+'. Os dados locais foram mantidos.');}
    finally{busy=false}
  }
  const setSession=s=>{session=s;conflict=false;refreshUI();if(session&&meta()?.owner===uid())sync()};
  async function login(signup){
    if(!client)return;
    const email=el('email').value.trim(),password=el('password').value;
    if(!email||!password){status('Preenche o email e a palavra-passe.');return}
    if(busy)return;busy=true;
    try{
      const payload={email,password};
      const r=signup?await client.auth.signUp({...payload,options:{emailRedirectTo:location.origin+location.pathname}}):await client.auth.signInWithPassword(payload);
      if(r.error)throw r.error;
      el('password').value='';
      if(r.data.session)setSession(r.data.session);
      else status('Conta criada. Confirma o email e depois entra.');
    }catch(e){status('Não foi possível entrar: '+e.message)}
    finally{busy=false;if(uid()&&meta()?.owner===uid())sync()}
  }
  el('login').onclick=()=>login(false);el('signup').onclick=()=>login(true);
  el('activate').onclick=()=>sync('activate');el('now').onclick=()=>sync('manual');
  el('local').onclick=()=>sync('local');el('cloud').onclick=()=>sync('cloud');
  el('logout').onclick=async()=>{
    if(!client||busy)return;
    if(!confirm('Terminar a sessão nas duas aplicações neste navegador? Os dados locais serão mantidos.'))return;
    busy=true;try{const {error}=await client.auth.signOut({scope:'local'});if(error)throw error;setSession(null)}catch(e){status(e.message)}finally{busy=false}
  };
  async function init(){
    if(client||initializing)return;
    if(!navigator.onLine){status('Offline. A conta fica disponível quando voltares a ter internet.');return}
    initializing=true;
    try{
      if(!window.supabase?.createClient){
        await new Promise((resolve,reject)=>{
          const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';s.onload=resolve;s.onerror=()=>{s.remove();reject(new Error('Biblioteca indisponível'))};document.head.append(s);
        });
      }
      client=window.supabase.createClient(URL_PROJECT,PUBLIC_KEY,{auth:{storageKey:'ecosistema-pessoal-auth-v1',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
      const {data,error}=await client.auth.getSession();if(error)throw error;
      setSession(data.session);
      client.auth.onAuthStateChange((_event,s)=>setTimeout(()=>{if(uid()!==s?.user?.id)setSession(s);else session=s},0));
    }catch(e){client=null;status('Conta indisponível: '+e.message+'. Podes continuar localmente.')}finally{initializing=false}
  }
  init();window.addEventListener('online',()=>{if(client)sync();else init()});
  window.addEventListener('offline',()=>status('Offline. As alterações ficam neste dispositivo.'));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){if(client)sync();else init()}});
  setInterval(()=>{if(!document.hidden){if(client)sync();else if(navigator.onLine)init()}},15000);
})();
