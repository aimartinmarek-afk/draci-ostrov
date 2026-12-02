"use strict";
// Online hra: hvězda přes WebRTC (PeerJS). Hostitel počítá příšery, každý klient svého hrdinu.
const NET=(()=>{
  const LIB='https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
    SRI='sha384-nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR';
  const PREFIX='draci-ostrov-v1-',MAX=8,DEF={r:7,top:24,heavy:true};
  const N={raf:0,on:false,host:false,id:'',players:{},wins:0,duel:null,ask:null,busy:false};
  let peer=null,conns={},up=null,sendT=0,sprites={},pend=null,tags={};

  // ---------- pomocné ----------
  const fin=(v,d=0)=>typeof v==='number'&&isFinite(v)?v:d;
  const cl=(v,a,b,d=a)=>clamp(fin(v,d),a,b);
  const isCol=c=>typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c);
  const own=(o,k)=>typeof k==='string'&&Object.prototype.hasOwnProperty.call(o,k);
  const okId=s=>typeof s==='string'&&s.length<80&&!['__proto__','constructor','prototype'].includes(s);
  const el=id=>document.getElementById(id);
  function loadLib(){return window.Peer?Promise.resolve():new Promise((ok,no)=>{const s=document.createElement('script');s.src=LIB;s.integrity=SRI;s.crossOrigin='anonymous';
    s.onload=ok;s.onerror=()=>{s.remove();no(new Error('lib'));};document.head.appendChild(s);});}

  // ---------- čištění přijatých dat ----------
  function cleanP(d){
    if(!d||!own(CLS,d.cls)||!own(RACES,d.race))return null;
    return{name:String(d.name||'?').slice(0,14),cls:d.cls,race:d.race,x:cl(d.x,0,WW),y:cl(d.y,0,WH),face:d.face<0?-1:1,
      state:own(STATES,d.state)||d.state==='dead'?d.state:'move',t:cl(d.t,0,60),moving:!!d.moving,hidden:!!d.hidden,aim:fin(d.aim),
      hp:cl(d.hp,0,9999),maxHp:cl(d.maxHp,1,9999,100),level:cl(d.level,1,999)|0,wins:cl(d.wins,0,9999)|0,duel:!!d.duel,blink:!!d.blink,
      need:SPAWNTAB.some(s=>s[0]===d.need)?d.need:null};}
  function cleanFx(e,pid){
    if(!e||!['arc','line','ring','nova','spin','tail'].includes(e.type))return null;
    const m=cl(e.max,0.05,1.5),o={type:e.type,pid,remote:true,life:m,max:m};
    for(const k of ['x','y','x1','y1','x2','y2','h','a'])o[k]=fin(e[k]);
    o.sp=cl(e.sp,0,8);o.r=cl(e.r,1,100);o.w=cl(e.w,1,8);o.dirn=e.dirn<0?-1:1;o.r0=cl(e.r0,0,120);o.r1=cl(e.r1,0,120);
    o.col=isCol(e.col)?e.col:'#ffffff';o.col2=isCol(e.col2)?e.col2:'#6fd0ff';
    o.cols=Array.isArray(e.cols)?e.cols.filter(isCol).slice(0,5):[];if(!o.cols.length)o.cols=['#ffffff'];if(o.type==='nova')o.set=new Set();
    return o;}
  function cleanProj(p,fromHost){
    if(!p)return null;const enemy=p.owner==='e';
    if(enemy&&!fromHost)return null;
    const types=enemy?['lob','orb','arrowE']:['wave','bolt','pfire','arrow','barrow'];
    if(!types.includes(p.type))return null;
    const o={owner:enemy?'e':'r',type:p.type,hit:new Set()};
    for(const k of ['x','y','sx','sy','tx','ty'])o[k]=cl(p[k],-50,WW+50);
    o.z=cl(p.z,0,300);o.sz=cl(p.sz,0,300);o.vx=cl(p.vx,-500,500,0);o.vy=cl(p.vy,-500,500,0);o.life=cl(p.life,0,4);o.t=0;o.dur=cl(p.dur,0.2,3,1);o.dmg=cl(p.dmg,0,60);o.r=cl(p.r,0,20);o.pierce=!!p.pierce;
    return o;}
  function cleanZone(z){
    if(!z||!['meteors','rain'].includes(z.type))return null;
    const o={type:z.type,remote:true,x:cl(z.x,0,WW),y:cl(z.y,0,WH)};
    if(z.type==='meteors'){o.n=10;o.next=0.35;}else{o.r=44;o.t=0;o.dur=3;o.tick=0;}
    return o;}

  // ---------- posílání ----------
  const raw=(c,m)=>{try{if(c&&c.open)c.send(m);}catch(e){}};
  function bcast(m,except){for(const k in conns)if(k!==except&&conns[k].ready)raw(conns[k],m);}
  function rel(to,m){ // zpráva jinému hráči ('*' = všem)
    if(!N.on)return;
    if(N.host){if(to==='*')bcast({t:'rel',from:N.id,m});else if(conns[to])raw(conns[to],{t:'rel',from:N.id,m});}
    else raw(up,{t:'rel',to,m});}

  // ---------- hráči ----------
  function setPlayer(id,d){
    const c=cleanP(d);if(!c||!okId(id)||id===N.id)return;
    let r=N.players[id];
    if(!r){r=N.players[id]={id,type:'player',remote:true,def:DEF,z:0,vxs:0,vys:0,inv:0,hurtT:0,deadT:0,hurtCd:0,anim:0,flash:0,dead:false,x:c.x,y:c.y};toast(c.name+' vstoupil do hry','#9fe8ff');}
    if(r.state!==c.state||Math.abs(r.t-c.t)>0.25)r.t=c.t;
    if(c.state==='dead'&&r.state!=='dead')r.deadT=0;
    if(r.hp!==undefined&&c.hp<r.hp-0.5)r.hurtT=0.1;
    const {x,y,t,...rest}=c;Object.assign(r,rest);r.tx=x;r.ty=y;
    if(Math.hypot(r.x-x,r.y-y)>120){r.x=x;r.y=y;}
    const k=c.cls+c.race;if(!sprites[k])sprites[k]=buildHero(c.cls,c.race);r.spr=sprites[k];}
  function dropPlayer(id){
    const r=N.players[id];if(!r)return;delete N.players[id];toast(r.name+' odešel','#ff9a9a');
    if(tags[id]){tags[id].remove();delete tags[id];}
    if(N.duel&&N.duel.id===id)endDuel('left');if(N.ask&&N.ask.id===id)clearAsk();if(pend===id)pend=null;}
  const meState=()=>({id:N.id,name:P.name,cls:P.cls,race:P.race,x:P.x,y:P.y,face:P.face,state:P.state,t:P.t,moving:P.moving,hidden:P.hidden,aim:P.aim,
    hp:P.hp,maxHp:P.maxHp,level:P.level,wins:N.wins,duel:!!N.duel,need:(q=>q&&Q.st==='active'&&q.kill!=='dragon'?q.kill:null)(QUESTS[Q.i])});

  // ---------- společná místnost ----------
  // Kdo otevře odkaz, zkusí místnost založit. Když už běží, připojí se. Po odchodu hostitele se to zopakuje.
  const ROOM=(location.hash.slice(1).toLowerCase().replace(/[^a-z0-9]/g,'')||'lipova').slice(0,20);
  let roomN=1,fails=0,lastSnap=0,retryT=null,info='Připojuji se…';
  const roomId=()=>PREFIX+ROOM+'-'+roomN;
  function cleanup(){N.on=false;N.host=false;conns={};up=null;const p=peer;peer=null;if(p)try{p.destroy();}catch(e){}}
  function retry(ms,txt){cleanup();N.busy=false;if(txt)info=txt;panel();clearTimeout(retryT);retryT=setTimeout(auto,ms+Math.random()*600);}
  async function auto(){
    if(N.on||N.busy)return;N.busy=true;info='Připojuji se…';panel();
    try{await loadLib();}catch(e){return retry(10000,'Bez internetu – hraješ sám');}
    tryHost();}
  function tryHost(){
    const my=peer=new Peer(roomId());
    my.on('open',()=>{if(peer!==my||N.on)return;N.busy=false;N.on=true;N.host=true;N.id='h';fails=0;panel();});
    my.on('connection',accept);
    my.on('disconnected',()=>{if(peer===my&&N.on)setTimeout(()=>{if(peer===my&&my.disconnected&&!my.destroyed)try{my.reconnect();}catch(e){}},1500);});
    my.on('error',e=>{if(peer!==my)return;
      if(N.on){if(e.type==='unavailable-id')lost();return;}
      if(e.type==='unavailable-id'){cleanup();tryJoin();}else retry(8000,e.type==='browser-incompatible'?'Prohlížeč neumí online hru':'Server neodpovídá – hraješ sám');});}
  function tryJoin(){
    const my=peer=new Peer();
    const tm=setTimeout(()=>{if(peer===my&&!N.on){if(++fails>=2){fails=0;roomN=roomN%6+1;}retry(500);}},9000);
    const stop=()=>clearTimeout(tm);
    my.on('error',e=>{if(peer!==my||N.on)return;stop();retry(e.type==='peer-unavailable'?600:6000);});
    my.on('open',()=>{if(peer!==my||up)return;const c=up=my.connect(roomId(),{reliable:true,serialization:'json'});
      c.on('open',()=>raw(c,{t:'hello',v:1}));
      c.on('data',m=>{try{if(up!==c||!m)return;
        if(m.t==='full'){stop();fails=0;roomN=roomN%6+1;retry(200);return;}
        if(m.t==='welcome'&&!N.on){stop();if(!okId(m.id))return;N.busy=false;N.on=true;N.host=false;N.id=m.id;fails=0;lastSnap=performance.now();
          enemies=[];dragon=null;proj=proj.filter(p=>p.owner==='p');panel();return;}
        if(N.on)fromHost(m);}catch(e){console.warn(e);}});
      const bye=()=>{if(up===c&&N.on)lost();};c.on('close',bye);c.on('error',bye);});}
  function accept(c){
    const id=c.peer;if(!okId(id)){c.close();return;}
    c.on('open',()=>{if(conns[id]||Object.keys(conns).length>=MAX-1){raw(c,{t:'full'});setTimeout(()=>c.close(),300);return;}
      conns[id]=c;c.ready=false;c.budget=0;c.seen=performance.now();});
    c.on('data',m=>{try{if(conns[id]===c){c.seen=performance.now();fromClient(id,c,m);}}catch(e){console.warn(e);}});
    c.on('close',()=>kick(id,c));c.on('error',()=>kick(id,c));}
  function kick(id,c){if(conns[id]!==c)return;delete conns[id];dropPlayer(id);bcast({t:'bye',id});try{c.close();}catch(e){}}
  // spojení spadlo: příšery zůstanou a místnost převezme ten, kdo je první
  function lost(){for(const id in N.players)dropPlayer(id);cleanup();N.busy=false;roomN=1;
    proj=proj.filter(p=>p.owner==='p');if(!enemies.length)populate();else if(!dragon)dragonTimer=120;
    for(const e of enemies){EID=Math.max(EID,e.id);if(e.type==='dragon'&&e.hp<e.max*0.5)e.phase=2;}
    retry(300);}
  setInterval(()=>{const t=performance.now();if(!N.on)return;
    if(N.host){for(const id in conns)if(t-conns[id].seen>15000)kick(id,conns[id]);if(peer&&peer.destroyed)lost();}
    else if(t-lastSnap>10000)lost();},3000);
  addEventListener('pagehide',()=>{if(peer)try{peer.destroy();}catch(e){}});
  addEventListener('pageshow',e=>{if(e.persisted)location.reload();});

  // ---------- zprávy ----------
  function fromClient(id,c,m){
    if(!m||typeof m!=='object')return;
    if(c.budget++>120)return; // ochrana proti zahlcení (nuluje se každou vteřinu)
    if(m.t==='hello'){if(m.v!==1)return;c.ready=true;raw(c,{t:'welcome',id});return;}
    if(!c.ready)return;
    if(m.t==='st')setPlayer(id,m.p);
    else if(m.t==='hit'){const e=enemies.find(e=>e.id===m.id);if(!e||!N.players[id]||!canHit(e))return;
      applyHit(e,cl(m.dmg,1,600),{kb:cl(m.kb,0,300),ang:fin(m.ang),slow:cl(m.slow,0,3)});}
    else if(m.t==='rel'&&m.m&&N.players[id]){
      if(m.to===N.id)relIn(id,m.m,false);
      else if(m.to==='*'){bcast({t:'rel',from:id,m:m.m},id);relIn(id,m.m,false);}
      else if(okId(m.to)&&conns[m.to])raw(conns[m.to],{t:'rel',from:id,m:m.m});}}
  function fromHost(m){
    if(m.t==='snap'){lastSnap=performance.now();snapIn(m);}
    else if(m.t==='bye')dropPlayer(m.id);
    else if(m.t==='kill'){const e=enemies.find(e=>e.id===m.id);if(e){enemies=enemies.filter(x=>x!==e);if(e===dragon)dragon=null;deathLocal(e);}}
    else if(m.t==='hurt')hurtPlayer(cl(m.dmg,0,60),fin(m.x),fin(m.y),cl(m.kb,0,300));
    else if(m.t==='rel'&&m.m&&okId(m.from))relIn(m.from,m.m,m.from==='h');}
  function relIn(from,m,isHost){
    const r=N.players[from];
    if(m.k==='fx'){
      if(Array.isArray(m.f))for(const e of m.f.slice(0,12)){const o=cleanFx(e,from);if(o)fx.push(o);}
      if(Array.isArray(m.p))for(const e of m.p.slice(0,30)){const o=cleanProj(e,isHost);if(o)proj.push(o);}
      if(Array.isArray(m.z))for(const e of m.z.slice(0,2)){const o=cleanZone(e);if(o)zones.push(o);}
      return;}
    if(!r)return;
    if(m.k==='chat')chatAdd(r.name,String(m.s||'').slice(0,120));
    else if(m.k==='req'){if(N.duel||N.ask||P.state==='dead'||game==='select')rel(from,{k:'no'});else setAsk(from,r);}
    else if(m.k==='no'){if(pend===from){pend=null;toast(r.name+' souboj odmítl','#ff9a9a');}}
    else if(m.k==='acc'){if(pend===from&&!N.duel&&P.state!=='dead'){pend=null;rel(from,{k:'go'});startDuel(from,-1);}else rel(from,{k:'no'});}
    else if(m.k==='go'){if(N.accepted===from&&!N.duel)startDuel(from,1);N.accepted=null;}
    else if(m.k==='pvp')pvpIn(from,m);
    else if(m.k==='lost'){if(N.duel&&N.duel.id===from&&N.duel.ph==='fight')endDuel('win');}
    else if(m.k==='res'){const l=m.l===N.id?P:N.players[okId(m.l)?m.l:''];if(l)chatAdd('',`⚔ ${r.name} porazil hráče ${l.name}`);}}

  // ---------- stav světa ----------
  const ES=e=>{const o=[e.id,e.type,Math.round(e.x*10)/10,Math.round(e.y*10)/10,Math.round(e.z*10)/10,Math.round(e.hp),e.state,Math.round(e.t*100)/100,e.face,e.slowT>0?1:0,e.moving?1:0,Math.round(e.wait*100)/100];
    if(e.type==='dragon')o.push(e.engaged?1:0,e.mouth?1:0,Math.round(e.ang*100)/100);return o;};
  const ESTATES=['move','hop','rest','wind','swing','draw','swoop','up','slam','sleep','return','roar','idle','breath','fireballs','dive','stun','rise','tail','nova','dying'];
  function snapIn(m){
    if(Array.isArray(m.ps)){const seen={};for(const d of m.ps.slice(0,MAX)){if(!d||!okId(d.id))continue;seen[d.id]=1;setPlayer(d.id,d);}
      for(const id in N.players)if(!seen[id])dropPlayer(id);}
    if(!Array.isArray(m.es))return;const seen=new Set();
    for(const a of m.es.slice(0,60)){
      if(!Array.isArray(a)||!own(EDEF,a[1])||!ESTATES.includes(a[6]))continue;seen.add(a[0]);
      let e=enemies.find(e=>e.id===a[0]);
      if(!e){e=a[1]==='dragon'?(spawnDragon(),dragon):spawnEnemy(a[1],fin(a[2]),fin(a[3]));e.id=a[0];}
      if(e.type!==a[1])continue;
      e.nx=cl(a[2],0,WW);e.ny=cl(a[3],0,WH);e.nz=cl(a[4],-5,400);if(Math.hypot(e.nx-e.x,e.ny-e.y)>100){e.x=e.nx;e.y=e.ny;}
      e.hp=fin(a[5]);if(e.state!==a[6]||Math.abs(e.t-fin(a[7]))>0.25){
        if(e.state!==a[6]&&e.type==='dragon'){if(a[6]==='roar'){sfx('roar');addShake(4);banner('IGNIS ŘVE!');}if(a[6]==='stun'){sfx('boom');addShake(6);}if(a[6]==='dying')banner('IGNIS PADL!');}
        if(e.state!==a[6]&&a[6]==='slam'&&gdist(P.x,P.y,e.x,e.y)<200){sfx('stomp');addShake(4);}
        e.state=a[6];e.t=fin(a[7]);}
      e.face=a[8]<0?-1:1;e.slowT=a[9]?0.2:0;e.moving=!!a[10];e.wait=fin(a[11],1);
      if(e.type==='dragon'){e.engaged=!!a[12];e.mouth=!!a[13];e.ang=fin(a[14]);}}
    for(const e of enemies)if(!seen.has(e.id)&&e===dragon)dragon=null;
    enemies=enemies.filter(e=>seen.has(e.id));}
  function updReplicas(dt){
    for(const e of enemies){const k=Math.min(1,dt*14);if(e.nx!==undefined){e.x=lerp(e.x,e.nx,k);e.y=lerp(e.y,e.ny,k);e.z=lerp(e.z,e.nz,Math.min(1,dt*20));}
      e.t+=dt;e.anim+=dt;e.flash=Math.max(0,e.flash-dt);
      if(e.type!=='dragon')continue;
      e.jit=e.state==='dying'?Math.round(rnd(-2,2)):0;
      if(e.state==='sleep')e.flap=4;else if(!['stun','dying'].includes(e.state))e.flap+=dt*9;
      if(e.state==='breath'&&e.t>0.7&&e.t<2.3)breathFire(e);
      if(e.state==='dying'&&Math.random()<0.3)for(let i=0;i<6;i++)part({x:e.x+rnd(-24,24),y:e.y,z:e.z+rnd(4,40),vx:rnd(-60,60),vz:rnd(-30,60),life:0.5,kind:'fire',s:2,drag:3});}}
  let budT=0;
  function tick(dt){
    if(!N.on){return;}
    for(const id in N.players){const r=N.players[id],k=Math.min(1,dt*14),ox=r.x,oy=r.y;
      r.x=lerp(r.x,r.tx,k);r.y=lerp(r.y,r.ty,k);r.vxs=lerp(r.vxs,(r.x-ox)/dt,0.2);r.vys=lerp(r.vys,(r.y-oy)/dt,0.2);
      r.t+=dt;r.anim+=dt;r.hurtT=Math.max(0,r.hurtT-dt);r.hurtCd=Math.max(0,r.hurtCd-dt);r.flash=Math.max(0,r.flash-dt);if(r.state==='dead')r.deadT+=dt;}
    budT+=dt;if(budT>1){budT=0;for(const k in conns)conns[k].budget=0;}
    sendT-=dt;if(sendT<=0){sendT=1/15;
      if(N.host){const ps=[meState(),...Object.values(N.players).map(r=>({id:r.id,name:r.name,cls:r.cls,race:r.race,x:r.tx,y:r.ty,face:r.face,state:r.state,t:r.t,moving:r.moving,hidden:r.hidden,aim:r.aim,hp:r.hp,maxHp:r.maxHp,level:r.level,wins:r.wins,duel:r.duel}))];
        bcast({t:'snap',ps,es:enemies.map(ES)});}
      else raw(up,{t:'st',p:meState()});}
    duelTick(dt);panelT-=dt;if(panelT<=0){panelT=0.5;panel();}}
  // nové efekty vzniklé mezi značkou a teď pošle ostatním jako obraz
  const mark=()=>[fx.length,proj.length,zones.length];
  function sendNew(k){
    if(!N.on)return;const strip=o=>{const c={...o};delete c.set;delete c.hit;return c;};
    const f=fx.slice(k[0]).filter(e=>!e.remote).map(strip),p=proj.slice(k[1]).filter(e=>e.type!=='meteor').map(strip),z=zones.slice(k[2]).map(strip);
    if(f.length||p.length||z.length)rel('*',{k:'fx',f,p,z});}

  // cíl pro příšeru: nejbližší živý hráč mimo souboj
  const alivePl=()=>[P,...Object.values(N.players)].filter(p=>p.state!=='dead'&&!(p.remote?p.duel:N.duel));
  function target(e){
    if(!N.on)return P;let b=null,bd=1e9;for(const p of alivePl()){const d=gdist(p.x,p.y,e.x,e.y);if(d<bd){bd=d;b=p;}}
    return b||{x:SPAWN.x,y:SPAWN.y,state:'dead',vxs:0,vys:0,remote:true,id:'',hurtCd:9};}
  function hurtRemote(r,dmg,sx,sy,kb){if(!conns[r.id]||r.hurtCd>0)return;r.hurtCd=0.3;raw(conns[r.id],{t:'hurt',dmg,x:sx,y:sy,kb});}
  function aoe(x,y,r,dmg,kb){ // plošný útok příšery zasáhne všechny
    const cur=P;for(const p of N.on?[N.me,...Object.values(N.players)]:[P]){if(p.state==='dead'||gdist(p.x,p.y,x,y)>=r)continue;P=p;hurtPlayer(dmg,x,y,kb);}P=cur;}
  const killed=e=>{if(N.on&&N.host)bcast({t:'kill',id:e.id});};
  const sendHit=(e,dmg,o)=>raw(up,{t:'hit',id:e.id,dmg,kb:o.kb||0,ang:o.ang||0,slow:o.slow||0});

  // ---------- souboje ----------
  function setAsk(id,r){N.ask={id,t:15};const d=el('ask');d.textContent=`${r.name} (úr. ${r.level}) tě vyzývá na souboj!  Y = přijmout · N = odmítnout`;d.classList.remove('hide');sfx('loot');}
  function clearAsk(){N.ask=null;el('ask').classList.add('hide');}
  function answer(yes){if(!N.ask)return;const id=N.ask.id;clearAsk();if(yes&&P.state!=='dead'){N.accepted=id;rel(id,{k:'acc'});}else rel(id,{k:'no'});}
  function challenge(r){
    if(N.duel)return;if(r.duel){toast(r.name+' už bojuje','#ff9a9a');return;}
    if(r.state==='dead')return;pend=r.id;rel(r.id,{k:'req'});toast('Výzva odeslána: '+r.name,'#ffd84a');const id=r.id;setTimeout(()=>{if(pend===id)pend=null;},16000);}
  function startDuel(id,side){
    const r=N.players[id];if(!r)return;clearAsk();pend=null;if(game==='inv')closeInv();if(game==='dlg')closeDlg();
    N.duel={id,ph:'count',t:3.5,last:9};
    P.hidden=false;P.ult=null;dark=0;setP('move');P.x=ARENA.x+side*36;P.y=ARENA.y;P.face=-side;P.dir={x:-side,y:0};P.hp=P.maxHp;P.slowT=0;for(const k in P.cds)P.cds[k]=0;
    proj=proj.filter(p=>p.owner!=='p');zones=zones.filter(z=>z.remote);cam.x=clamp(P.x-W/2,0,WW-W);cam.y=clamp(P.y-H/2,0,WH-H);}
  function duelTick(dt){
    if(N.ask){N.ask.t-=dt;if(N.ask.t<=0)answer(false);}
    const d=N.duel;if(!d)return;d.t-=dt;
    if(d.ph==='count'){const n=Math.ceil(d.t-0.5);if(n!==d.last&&n>0){d.last=n;banner(String(n));sfx('coin');}
      if(d.t<=0.5){d.ph='fight';d.t=120;banner('BOJUJ!');sfx('heavy');}}
    else if(d.t<=0)endDuel('draw');}
  function endDuel(res){
    const d=N.duel;if(!d)return;N.duel=null;P.hidden=false;P.ult=null;dark=0;setP('move');P.hp=P.maxHp;P.inv=2;P.slowT=0;
    if(res==='win'){N.wins++;banner('VÍTĚZSTVÍ!');sfx('loot');rel('*',{k:'res',l:d.id});const r=N.players[d.id];if(r)chatAdd('',`⚔ ${P.name} porazil hráče ${r.name}`);}
    else if(res==='lose'){banner('PROHRA');sfx('boom');}
    else if(res==='draw')banner('REMÍZA');else toast('Souboj skončil – soupeř odešel','#ff9a9a');}
  // zásah soupeře: poškození počítá útočník, příjemce ho omezí a ověří
  function pvpOut(r,dmg,o){rel(r.id,{k:'pvp',dmg:dmg*(P.state==='ult'?0.25:0.45),kb:o.kb||0,ang:o.ang||0,slow:o.slow||0,heavy:!!o.heavy});}
  function pvpIn(from,m){
    const d=N.duel;if(!d||d.id!==from||d.ph!=='fight'||['dash','aroll','mblink','ult'].includes(P.state))return;
    const dmg=cl(m.dmg,1,40);P.hp-=dmg;P.hurtT=0.12;flashR=0.2;sfx('hurt');addShake(2);num(P.x,P.y-28,Math.round(dmg),'#ff5050');
    sparks(P.x,P.y,10,8,['#ff5050','#ffffff','#a01020']);if(m.slow)P.slowT=cl(m.slow,0,2.5);
    if(P.hp<=0){P.hp=1;rel(from,{k:'lost'});endDuel('lose');return;}
    if(m.heavy){const a=fin(m.ang),k=cl(m.kb,0,200);P.kx=Math.cos(a)*k;P.ky=Math.sin(a)*k;setP('hurt');}}
  const locked=()=>!!(N.duel&&N.duel.ph==='count');
  const foes=()=>{const d=N.duel;if(!d)return enemies;const r=N.players[d.id];return d.ph==='fight'&&r&&r.state!=='dead'&&!r.hidden?[r]:[];};
  function bound(){if(!N.duel)return;const dx=P.x-ARENA.x,dy=(P.y-ARENA.y)/YR,l=Math.hypot(dx,dy);if(l>54){P.x=ARENA.x+dx/l*54;P.y=ARENA.y+dy/l*54*YR;}}

  // ---------- chat, panel, jmenovky ----------
  function chatAdd(who,txt){const d=document.createElement('div');if(who){const b=document.createElement('b');b.textContent=who+': ';d.appendChild(b);}d.appendChild(document.createTextNode(txt));
    const c=el('chat');c.appendChild(d);while(c.children.length>6)c.firstChild.remove();setTimeout(()=>d.remove(),15000);}
  function openChat(){if(!N.on)return;for(const k in keys)keys[k]=false;const i=el('chatin');i.classList.remove('hide');i.focus();}
  function closeChat(send){const i=el('chatin'),s=i.value.trim();i.value='';i.classList.add('hide');i.blur();if(send&&s){rel('*',{k:'chat',s});chatAdd(P.name,s);}}
  let panelT=0;
  function panel(){const p=el('net');p.classList.remove('hide');p.textContent='';
    const add=(t,c)=>{const d=document.createElement('div');d.textContent=t;if(c)d.style.color=c;p.appendChild(d);};
    if(!N.on||!P){add(info,'#ffd84a');return;}
    add(`Společný ostrov${roomN>1?' '+roomN:''} · hráčů ${1+Object.keys(N.players).length}`,'#ffd84a');add(`${P.name} · úr. ${P.level} · ⚔ ${N.wins}`,'#7ef08a');
    for(const r of Object.values(N.players))add(`${r.name} · úr. ${r.level} · ⚔ ${r.wins}`);
    add('Enter = chat · T u hráče = souboj','#8a7a9a');}
  function drawTags(){const s=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s'))||1;
    for(const id in N.players){const r=N.players[id];let t=tags[id];if(!t){t=tags[id]=document.createElement('div');t.className='tag';el('hud').appendChild(t);}
      const x=r.x-cam.x,y=r.y-cam.y-32,vis=N.on&&!r.hidden&&x>0&&x<W&&y>0&&y<H;t.style.display=vis?'':'none';if(!vis)continue;
      t.textContent=r.name;t.style.left=x*s+'px';t.style.top=y*s+'px';t.style.color=N.duel&&N.duel.id===id?'#ff8a8a':'#9fe8ff';}}
  function drawRemote(r){ // dočasně prohodí lokálního hrdinu, aby se použila stejná kresba
    const p=P,h=HERO[r.cls];P=r;HERO[r.cls]=r.spr;try{drawPlayer();}finally{P=p;HERO[r.cls]=h;}
    if(r.hidden||r.state==='dead')return;const bx=Math.round(r.x-8),by=Math.round(r.y-29);ctx.fillStyle='#140c1c';ctx.fillRect(bx-1,by-1,18,4);ctx.fillStyle='#5a1a1a';ctx.fillRect(bx,by,16,2);
    ctx.fillStyle=N.duel&&N.duel.id===r.id?'#ff4a3a':'#5ad06a';ctx.fillRect(bx,by,Math.ceil(16*clamp(r.hp/r.maxHp,0,1)),2);}
  function near(){let b=null,bd=24;if(N.on&&!N.duel)for(const r of Object.values(N.players)){const d=gdist(P.x,P.y,r.x,r.y);if(r.state!=='dead'&&d<bd){bd=d;b=r;}}return b;}
  function need(){for(const r of Object.values(N.players))if(r.need)return r.need;return null;}

  // skrytá záložka hostitele nesmí zastavit svět ostatním
  try{const w=new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),33)'])));w.onmessage=()=>{if(N.on&&performance.now()-N.raf>200)step(performance.now(),false);};}catch(e){}
  addEventListener('blur',()=>{for(const k in keys)keys[k]=false;});
  return Object.assign(N,{auto,tick,mark,sendNew,target,hurtRemote,aoe,killed,sendHit,challenge,answer,pvpOut,locked,foes,bound,openChat,closeChat,drawTags,drawRemote,near,need,updReplicas});
})();
