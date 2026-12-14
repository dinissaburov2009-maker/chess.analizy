/* Автотест силы: партии без доски, теми же функциями, что играет соперник (maiaMove, Stockfish) */
(()=>{
const OP=['e4 e5 Nf3 Nc6','e4 c5 Nf3 d6','e4 e6 d4 d5','e4 c6 d4 d5','d4 d5 c4 e6','d4 Nf6 c4 g6','c4 e5 Nc3 Nf6','Nf3 d5 g3 Nf6'];
const SF=[1350,1500,1650,1800,1950,2100,2300,2500];
const KEYS=['eng','ml','mt','mh','elo'],nets={};
let stop=false,busy=false,fast=true,report='';

let pgns=[];
const spec=v=>{const [t,k]=v.split(':');
  if(t=='sf')return{n:'Stockfish '+k,eng:'sf',elo:+k};
  if(t=='my')return{...Object.fromEntries(KEYS.map(x=>[x,PC[x]])),n:'Мои настройки'};
  return{...PRE[+k],n:PRE[+k].n}};

async function move(s,g,fen){
  if(!await lvEnsure())throw new Error('Stockfish не загрузился');
  const w=LV.w;
  if(fast)w.postMessage=c=>Worker.prototype.postMessage.call(w,String(c).replace(/^go movetime (\d+)/,(m,t)=>'go movetime '+Math.max(100,Math.round(t*.3))));
  try{return await think(s,g,fen)}finally{delete w.postMessage}
}
async function think(s,g,fen){
  if(s.eng=='sf'){
    await lvIdle();LV.w.postMessage('setoption name Clear Hash');
    const e=s.elo>=3190?0:s.elo;await lvOpts(1,e);
    const to=setTimeout(()=>{if(LV.busy&&LV.w)LV.w.postMessage('stop')},eloMs(e)+5000);
    const u=await lvSearch(fen,'go movetime '+eloMs(e));clearTimeout(to);return normU(u,fen)}
  const old=Object.fromEntries(KEYS.map(x=>[x,PC[x]]));
  try{
    for(const x of ['eng','ml','mt','mh'])PC[x]=s[x];
    if(nets[s.ml]){MA.net=nets[s.ml];MA.lvl=s.ml}
    else{const n=await maEnsure();if(!n)throw new Error('Maia '+s.ml+' не загрузилась');nets[s.ml]=n}
    return await maiaMove(fen,g,g.i,()=>!stop);
  }finally{Object.assign(PC,old)}
}

const material=f=>[...f.split(' ')[0]].reduce((s,ch)=>s+({p:1,n:3,b:3,r:5,q:9}[ch.toLowerCase()]||0)*(ch<'a'?1:-1),0);

const PH=['дебют','миттельшп.','эндшпиль'];
const blank=()=>({n:0,acc:0,cp:0,best:0,bl:0,mi:0,ina:0,ph:[[0,0],[0,0],[0,0]]});
const win=cp=>100/(1+Math.exp(-.00368208*cp));
async function evalPos(fen){
  const c=new Chess(fen),tw=c.turn()=='w'?1:-1;
  if(c.in_checkmate())return{sc:-tw*1000};
  if(c.game_over())return{sc:0};
  await lvIdle();await lvOpts(1,0);let sc=0;
  const u=await lvSearch(fen,'go movetime 150',l=>{const m=l.match(/ score (cp|mate) (-?\d+)/);if(m&&!/bound/.test(l))sc=scOf(m,tw)});
  return{sc:Math.max(-1000,Math.min(1000,sc)),u:normU(u,fen)};
}
// T[0] — тестируемый, T[1] — соперник
async function analyse(gm,aWhite,T,say){
  let prev=await evalPos(gm.f[gm.o]);
  for(let k=gm.o;k<gm.m.length;k++){
    if(stop)return;say(k+1-gm.o,gm.m.length-gm.o);
    const next=await evalPos(gm.f[k+1]),f=gm.f[k],w=f.split(' ')[1]=='w',d=w?1:-1;
    const x=T[w==aWhite?0:1],drop=Math.max(0,d*(win(prev.sc)-win(next.sc)));
    const acc=Math.max(0,Math.min(100,103.1668*Math.exp(-.04354*drop)-3.1669));
    const big=(f.split(' ')[0].match(/[nbrq]/gi)||[]).length,ph=big<=6?2:k<20?0:1;
    x.n++;x.acc+=acc;x.cp+=Math.max(0,d*(prev.sc-next.sc));x.ph[ph][0]+=acc;x.ph[ph][1]++;
    if(prev.u==gm.m[k])x.best++;
    if(drop>=30)x.bl++;else if(drop>=20)x.mi++;else if(drop>=10)x.ina++;
    prev=next;
  }
}
function addTime(T,gm,aWhite){
  T.forEach((x,k)=>{const c=(k==0)==aWhite?'w':'b',t=gm.tm[c];
    x.ts=(x.ts||0)+t.s;x.tn=(x.tn||0)+t.n;x.left=(x.left||0)+Math.max(0,gm.clk[c])/1000;x.flag=(x.flag||0)+t.flag});
}
function table(T,games){
  const [a,b]=T;if(!a.n||!b.n)return'';
  const row=(n,f)=>'\n'+n.padEnd(13)+String(f(a)).padStart(7)+String(f(b)).padStart(9);
  const per=v=>(v/games).toFixed(1);
  return '\n'+' '.repeat(15)+'тест сопер.'+
    row('Точность %',x=>(x.acc/x.n).toFixed(1))+
    row('Потеря, сп',x=>Math.round(x.cp/x.n))+
    row('Лучший ход %',x=>Math.round(x.best/x.n*100))+
    row('Зевки/парт.',x=>per(x.bl))+
    row('Ошибки/парт.',x=>per(x.mi))+
    row('Неточн./парт',x=>per(x.ina))+
    (a.tn?row('Сек. на ход',x=>(x.ts/x.tn).toFixed(1))+
      row('Остаток, сек',x=>Math.round(x.left/games))+
      row('Флаги',x=>x.flag):'')+
    PH.map((p,i)=>row(p+' %',x=>x.ph[i][1]?(x.ph[i][0]/x.ph[i][1]).toFixed(1):'—')).join('');
}

// сколько бот «думал бы» в партии с часами (та же thinkSec, что в приложении; ждать не нужно)
function virtSec(s,g,fen,u,tc,clk){
  const oG=G,oTc=PC.tc;
  try{PC.tc=tc;G={mv:g.mv,fen:g.fen,R:[],ck:clk,seed:g.seed,elo:s.eng=='sf'?s.elo:s.ml};
    return thinkSec(g.i,fen,{pv:[u],sc:0},1,[],G.elo)}
  finally{G=oG;PC.tc=oTc}
}
let tc='0';

async function game(a,b,aWhite,op,say){
  const c=new Chess(),g={fen:[c.fen()],mv:[],i:0,seed:String(Math.random())};
  const push=m=>{g.mv.push(m);g.fen.push(c.fen());g.i++};
  const m2u=m=>m.from+m.to+(m.promotion||''),uci=[];
  for(const san of op.split(' ')){const m=c.move(san);uci.push(m2u(m));push(m)}
  const [,base,inc]=TCS[tc],clk={w:base*1000,b:base*1000},tm={w:{s:0,n:0,flag:0},b:{s:0,n:0,flag:0}};
  const o=uci.length,end=res=>({res,clk,tm,f:g.fen,m:uci,o,pgn:`[White "${aWhite?a.n:b.n}"]\n[Black "${aWhite?b.n:a.n}"]\n[TimeControl "${base?base+'+'+inc:'-'}"]\n[Result "${res==.5?'1/2-1/2':(res==1)==aWhite?'1-0':'0-1'}"]\n\n${c.pgn()}`});
  let lead=0;
  while(!c.game_over()&&g.i<240){
    if(stop)return null;
    const s=(c.turn()=='w')==aWhite?a:b,u=await move(s,g,c.fen());
    if(stop)return null;
    const side=c.turn(),fen=c.fen(),sec=base&&u?virtSec(s,g,fen,u,tc,clk):0;
    if(base){clk[side]-=sec*1000;tm[side].s+=sec;tm[side].n++;
      if(clk[side]<=0){tm[side].flag=1;return end((side=='b')==aWhite?1:0)}
      clk[side]+=inc*1000}
    const m=u&&c.move({from:u.slice(0,2),to:u.slice(2,4),promotion:u[4]||'q'});
    if(!m)throw new Error(s.n+' не сделал ход');
    uci.push(m2u(m));push(m);say(Math.ceil(g.i/2));
    if(fast){const d=material(c.fen());lead=Math.abs(d)>=6?lead+1:0;
      if(lead>=10&&!c.game_over())return end((d>0)==aWhite?1:0)}
  }
  if(!c.in_checkmate())return end(.5);
  return end((c.turn()=='b')==aWhite?1:0);
}

const diff=p=>Math.round(400*Math.log10(p/(1-p)));
function line(name,r,sfElo){
  const n=r.w+r.d+r.l;if(!n)return'';
  const s=(r.w+r.d/2)/n,cl=p=>Math.max(.5/n,Math.min(1-.5/n,p));
  const v=(r.w*(1-s)**2+r.d*(.5-s)**2+r.l*s*s)/n,se=1.96*Math.sqrt(Math.max(v,.05)/n);
  const f=p=>(sfElo?sfElo+diff(cl(p)):diff(cl(p)));
  const sign=x=>x>0?'+'+x:x;
  return `${name}: +${r.w} =${r.d} −${r.l} (${Math.round(s*100)}%)\n  `+
    (sfElo?`оценка ≈${f(s)} по шкале Stockfish (разброс ${f(s-se)}…${f(s+se)})`
          :`разница ≈${sign(f(s))} Эло (разброс ${sign(f(s-se))}…${sign(f(s+se))})`);
}

async function run(player,list){ // list: [[соперник, партий]]
  if(busy)return;busy=true;stop=false;report='';fast=$('at-fast').checked;tc=$('at-tc').value;
  const out=$('at-out'),st=$('at-st');$('at-stop').hidden=false;
  let wake;try{wake=await navigator.wakeLock.request('screen')}catch(e){}
  const a=spec(player),total=list.reduce((s,x)=>s+x[1],0),done=[];let k=0;pgns=[];
  try{
    lvStop();
    for(const [v,n] of list){
      const b=spec(v),r={w:0,d:0,l:0},T=[blank(),blank()];let cnt=0,tab='';
      for(let j=0;j<n&&!stop;j++){
        k++;
        await lvIdleSafe();if(LV.w)LV.w.postMessage('ucinewgame');
        const gm=await game(a,b,j%2==0,OP[(j>>1)%OP.length],mv=>st.textContent=`Партия ${k} из ${total} · ${b.n} · ход ${mv}`);
        if(!gm)break;
        const res=gm.res;pgns.push(gm.pgn);
        await analyse(gm,j%2==0,T,(x,y)=>st.textContent=`Разбор партии ${k}: ход ${x} из ${y}`);
        if(!stop){cnt++;if(tc!='0')addTime(T,gm,j%2==0);tab=table(T,cnt)}
        r[res==1?'w':res==0?'l':'d']++;
        const cur=line(b.n,r,b.eng=='sf'?b.elo:0)+tab;
        report=`Тестируем: ${a.n}, ${TCS[tc][0]}${fast?' (быстрый режим)':''}\n\n`+done.concat(cur).join('\n\n');out.textContent=report;
      }
      done.push(line(b.n,r,b.eng=='sf'?b.elo:0)+tab);
      if(stop)break;
    }
    st.textContent=stop?'Остановлено':'Готово';
  }catch(e){st.textContent='Ошибка: '+(e&&e.message||e)}
  if(report)try{localStorage.setItem('ca_at',report)}catch(e){}
  try{wake&&wake.release()}catch(e){}
  $('at-stop').hidden=true;busy=false;
}
async function lvIdleSafe(){if(LV.w)await lvIdle()}

const css=document.createElement('style');
css.textContent=`#at{position:fixed;inset:0;z-index:999;background:var(--bg);color:var(--t);overflow:auto;padding:14px 14px calc(14px + env(safe-area-inset-bottom))}
#at[hidden]{display:none}#at>div{max-width:520px;margin:auto;display:grid;gap:10px}
#at button,#at select,#at input{font:inherit;color:var(--t);background:var(--p2);border:1px solid var(--line);border-radius:10px;padding:11px;width:100%;box-sizing:border-box}
#at h3,#at h4{margin:4px 0}#at label{display:grid;gap:4px;color:var(--m)}#at pre{font-size:13px;overflow-x:auto;white-space:pre-wrap;background:var(--p);padding:10px;border-radius:10px;margin:0}
#at .go{background:var(--g);border:0;font-weight:700}`;
document.head.appendChild(css);

const opts=PRE.map((p,i)=>`<option value="pre:${i}">${p.n}</option>`).join('')+'<option value="my">Мои настройки</option>';
const sfo=SF.map(e=>`<option value="sf:${e}">Stockfish ${e}</option>`).join('');
const club='pre:1',kms='pre:2';
const QUICK=[
  ['Быстрый: против КМС, 6 партий',[[kms,6]]],
  ['Против моих настроек, 10 партий',[['my',10]]],
  ['Лесенка Stockfish 1500 / 1800 / 2100, по 6',[['sf:1500',6],['sf:1800',6],['sf:2100',6]]],
  ['Точный: Stockfish 1800, 30 партий',[['sf:1800',30]]]];

const box=document.createElement('div');box.id='at';box.hidden=true;
box.innerHTML=`<div><button id="at-x">Закрыть</button><h3>Автотест</h3>
<label>Кого тестируем<select id="at-a">${opts}${sfo}</select></label>
<label style="display:flex;gap:10px;align-items:center"><input id="at-fast" type="checkbox" checked style="width:auto">Быстрый режим</label>
<label>Режим (контроль времени)<select id="at-tc">${Object.entries(TCS).map(([k,v])=>`<option value="${k}">${v[0]}</option>`).join('')}</select></label>
<h4>Обычные тесты</h4>${QUICK.map((q,i)=>`<button data-q="${i}">${q[0]}</button>`).join('')}
<h4>Свой тест</h4>
<label>Соперник<select id="at-b">${opts}${sfo}</select></label>
<label>Партий<input id="at-n" type="number" min="1" max="200" value="10" inputmode="numeric"></label>
<button class="go" id="at-run">Запустить свой тест</button>
<div id="at-st">В быстром режиме партия идёт быстрее, но оценка чуть грубее. Не сворачивайте приложение.</div>
<button id="at-stop" hidden>Остановить</button>
<pre id="at-out"></pre><button id="at-copy">Скопировать результат</button><button id="at-pgn">Скопировать партии (PGN)</button></div>`;
document.body.appendChild(box);
$('at-a').value=club;$('at-b').value=kms;
try{$('at-out').textContent=localStorage.getItem('ca_at')||''}catch(e){}

box.onclick=e=>{const b=e.target.closest('button');if(!b)return;
  if(b.dataset.q)run($('at-a').value,QUICK[b.dataset.q][1]);
  else if(b.id=='at-run')run($('at-a').value,[[$('at-b').value,Math.max(1,Math.min(200,+$('at-n').value||10))]]);
  else if(b.id=='at-stop'){stop=true;$('at-st').textContent='Останавливаю…'}
  else if(b.id=='at-x'){if(busy)stop=true;box.hidden=true;if(!busy)lvSync()}
  else if(b.id=='at-pgn')navigator.clipboard.writeText(pgns.join('\n\n')).then(()=>b.textContent='Скопировано');
  else if(b.id=='at-copy')navigator.clipboard.writeText($('at-out').textContent).then(()=>b.textContent='Скопировано')};

const open=document.createElement('button');open.type='button';open.className='btn big';open.textContent='Автотест';open.style.marginTop='8px';
open.onclick=()=>box.hidden=false;
$('go').parentNode.appendChild(open);
})();
