/* timer.js — часы партии, таймер на ход на доске, время ходов по данным людей (times.json) */
'use strict';
const TCS={'0':['Без часов',0,0,'rapid'],'1+0':['Пуля 1+0',60,0,'bullet'],'2+1':['Пуля 2+1',120,1,'bullet'],'3+0':['Блиц 3+0',180,0,'blitz'],'3+2':['Блиц 3+2',180,2,'blitz'],'5+0':['Блиц 5+0',300,0,'blitz'],'10+0':['Рапид 10+0',600,0,'rapid'],'15+10':['Рапид 15+10',900,10,'rapid']};
let TIMES=null;fetch('times.json').then(r=>r.ok?r.json():null).then(j=>{TIMES=j}).catch(()=>{});
const tcNow=()=>TCS[PC.tc]||TCS['0'];

function thinkSec(i,fen,ln,k,lines,elo){ // сколько «думать» над ходом
  const [,base,inc,ctl]=tcNow(),u=ln.pv[0],ch=new Chess(fen),n=ch.moves().length,
    m=ch.move({from:u.slice(0,2),to:u.slice(2,4),promotion:u[4]||'q'});
  if(!m)return 3;
  const left=base&&G.ck?G.ck[m.color]/1000:0,low=base&&left<Math.max(15,base*.15),jt=jit(fen+u);
  let t=null;
  if(TIMES){
    const last=G.mv[i-1],kind=n==1?'o':last&&last.captured&&m.captured&&last.to==m.to?'r':m.captured?'c':/[+#]/.test(m.san)?'h':'q',
      num=+fen.split(' ')[5],ph=num<=8?'a':num<=30?'b':'c',lv=Math.max(1100,Math.min(1900,Math.round((elo||1900)/100)*100)),p=ctl+'|'+lv,
      v=TIMES[[p,kind,ph,n<=25?0:1,low?1:0].join('|')]||TIMES[[p,kind,ph].join('|')]||TIMES[p];
    if(v)t=jt<.5?v[0]+(v[1]-v[0])*jt*2:v[1]+(v[2]-v[1])*(jt-.5)*2;
  }
  if(t===null){t=hardSec(i,fen,ln,k,lines,elo)*(ctl=='bullet'?.15:ctl=='blitz'?.45:1);if(low)t*=.4}
  if(base)t=Math.min(t,left/(low?20:10)+inc*.7);
  return Math.max(.3,Math.min(40,t));
}
function botMs(i,fen,u,t0){ // пауза бота перед ходом
  if(PC.wait===false){G.botEnd=0;return 0}
  const ms=thinkSec(i,fen,{pv:[u],sc:0},1,[],G.elo)*1000;G.botEnd=t0+ms;return ms;
}

/* ---- часы ---- */
function ckSync(){
  const [,base,inc]=tcNow();
  if(G.ck===undefined){G.ck=base?{w:base*1000,b:base*1000,at:Date.now(),inc:inc*1000,hist:[],top:G.fen[0]}:null;if(G.ck)G.ck.hist[0]={fen:G.fen[0],w:base*1000,b:base*1000}}
  const c=G.ck;if(!c)return;
  const now=Date.now(),n=G.mv.length,top=G.fen[n],spent=now-c.at;c.at=now;
  const prev=c.top.split(' ')[1];
  if(!G.resign&&n>0&&!new Chess(c.top).game_over())c[prev]=Math.max(0,c[prev]-spent);
  if(top!==c.top){
    const h=c.hist[n];
    if(h&&h.fen===top){c.w=h.w;c.b=h.b} // отмена хода
    else{const mover=top.split(' ')[1]=='w'?'b':'w';c[mover]+=c.inc;c.hist[n]={fen:top,w:c.w,b:c.b}}
    c.top=top;
  }
  const side=top.split(' ')[1];
  if(!G.resign&&c[side]<=0&&!new Chess(top).game_over()){G.resign=side=='w'?'0-1':'1-0';G.flag=side;lvStop();pdraw(false)}
}
const ckFmt=ms=>{const s=ms/1000;return s<20?s.toFixed(1):Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0')};
function ckPaint(){
  for(const [id,col] of [['pTop',G.fl?'w':'b'],['pBot',G.fl?'b':'w']]){
    const box=$(id);let e=box.querySelector('.ck-t');
    if(!G.ck){if(e)e.remove();continue}
    if(!e){e=document.createElement('b');e.className='ck-t';box.append(e)}
    e.textContent=ckFmt(G.ck[col]);e.classList.toggle('low',G.ck[col]<20000);
  }
}
/* ---- таймер на доске ---- */
function tmrPaint(){
  const e=$('tmr'),fen=G.fen[G.i],ch=new Chess(fen);let txt='',done=false;
  if(!G.resign&&!ch.game_over()&&!PS.promo){
    if(G.mode=='eng'&&ch.turn()!=G.me){
      if(G.think&&G.botEnd>Date.now())txt='⏱ соперник '+((G.botEnd-Date.now())/1000).toFixed(1)+' с';
    }else if(hint&&sideOk()){
      const x=target();
      if(!x){const why=$('st').textContent;txt='⏳ '+(Date.now()-stuckAt>4000&&why?why.slice(0,34):'ищу ход… '+((Date.now()-G.hT0)/1000).toFixed(1)+' с')}
      else{const left=(x.dl-(Date.now()-G.hT0))/1000,mv=PC.hide&&left>0?'':' · '+san1(fen,x.u)+(x.book?' · дебют':'');
        done=left<=0;txt=(done?'✓ ходи':'⏱ '+left.toFixed(1)+' из '+(x.dl/1000).toFixed(1)+' с')+mv}
    }
  }
  e.textContent=txt;e.hidden=!txt;e.classList.toggle('go',done);
}
let stuckKey='',stuckAt=0,stuckSt='',stuckN=0;
for(const c of 'wb')for(const p of 'pnbrqk'){const im=new Image();im.src='pieces/'+c+p+'.svg'} // фигуры грузим заранее
async function maiaOnly(){ // Stockfish не отвечает: ход подсказывает одна Maia
  const g=G,i=g.i,fen=g.fen[i],net=await maEnsure();if(!net||G!==g||g.i!==i||g.R[i])return;
  const l=Maia.predict(net,g.fen.slice(0,i+1),maLegal(fen)).moves.slice(0,3).map(m=>({pv:[m.uci],sc:0,mp:m.p,d:0,dl:0}));
  l[0].dl=thinkSec(i,fen,l[0],0,l,g.elo)*1000;g.R[i]={sc:0,l};pdraw(false);
}
setInterval(()=>{
  if(!G||!G.play){const e=$('tmr');if(e)e.hidden=true;return}
  ckSync();ckPaint();tmrPaint();
  const t=target(),lk=G.fen[G.i]+(shown(t)?t.u:'');
  if(lk!==litKey){litKey=lk;$('arr').innerHTML=hintParts().ar}
  // страховка: нет подсказки — через 8 с спрашиваем Maia, после 30 с тишины перезапускаем движок
  const need=hint&&!G.resign&&sideOk()&&!G.R[G.i]&&!new Chess(G.fen[G.i]).game_over(),key=need?G.fen[G.i]:'',st=$('st').textContent;
  if(key!==stuckKey){stuckKey=key;stuckAt=Date.now();stuckSt=st;stuckN=0}
  else if(key){
    const t=Date.now()-stuckAt;
    if(PC.eng!='sf'&&stuckN==0&&t>8000){stuckN=1;maiaOnly()}
    if(st!==stuckSt){stuckSt=st;stuckAt=Date.now()} // идёт загрузка — не мешаем
    else if(t>30000){stuckAt=Date.now();stuckN=0;lvKill();lvSync()}
  }
},100);

/* ---- дебюты: запасные ветки и перестановки ходов ---- */
const OPX={"Итальянская партия":["e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O Re1 d6 a4","e4 e5 Nf3 Nc6 Bc4 Be7 d4 d6 h3 Nf6 Nc3 O-O O-O","e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7 O-O O-O","e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7 h3 h6 Nbd2"],"Испанская партия (Руй Лопес)":["e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5 d4 Qc7","e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8 Kxd8 Nc3","e4 e5 Nf3 Nc6 Bb5 a6 Ba4 d6 c3 Bd7 d4 Nf6 O-O Be7"],"Шотландская партия":["e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6 c3 Nge7 Bc4"],"Венская партия":["e4 e5 Nc3 Nc6 Bc4 Nf6 d3 Bc5 f4 d6 Nf3","e4 e5 Nc3 Bc5 Nf3 d6 d4 exd4 Nxd4"],"Королевский гамбит":["e4 e5 f4 d5 exd5 exf4 Nf3 Nf6 Bc4 Nxd5 O-O","e4 e5 f4 Bc5 Nf3 d6 Nc3 Nf6 Bc4"],"Ферзевый гамбит":["d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4","d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6","d4 Nf6 c4 e6 Nf3 d5 Nc3 Be7 Bg5 O-O e3"],"Лондонская система":["d4 Nf6 Bf4 g6 e3 Bg7 Nf3 d6 h3 O-O Be2","d4 d5 Bf4 c5 e3 Nc6 c3 Nf6 Nd2 e6 Ngf3"],"Сицилианская: Найдорф":["e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6","e4 c5 Nc3 d6 Nf3 Nf6 d4 cxd4 Nxd4 a6","e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 cxd4 d6","e4 c5 Nf3 d6 Bb5 Bd7 Bxd7 Qxd7 O-O Nc6"],"Сицилианская: Дракон":["e4 c5 Nc3 d6 Nf3 Nf6 d4 cxd4 Nxd4 g6","e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 cxd4 d6"],"Французская защита":["e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 c4","e4 e6 d4 d5 Nd2 c5 exd5 exd5 Ngf3 Nc6","e4 e6 d4 d5 exd5 exd5 Nf3 Bd6 Bd3 Ne7"],"Защита Каро-Канн":["e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3","e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Be7","e4 c6 d4 d5 Nd2 dxe4 Nxe4 Bf5 Ng3 Bg6"],"Скандинавская защита":["e4 d5 exd5 Qxd5 Nf3 Nf6 d4 c6 Be2 Bf5"],"Русская партия (Петров)":["e4 e5 Nf3 Nf6 d4 Nxe4 Bd3 d5 Nxe5 Nd7 Nxd7 Bxd7"],"Ферзевый гамбит: отказанный":["d4 d5 Nf3 Nf6 c4 e6 Nc3 Be7 Bf4 O-O e3 c5"],"Славянская защита":["d4 d5 c4 c6 Nc3 Nf6 e3 e6 Nf3 Nbd7","d4 d5 c4 c6 cxd5 cxd5 Nc3 Nf6 Bf4 Nc6 e3 Bf5"],"Староиндийская защита":["d4 Nf6 c4 g6 Nf3 Bg7 g3 O-O Bg2 d6 O-O Nbd7","d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 e5"],"Защита Нимцовича":["d4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3 Qxc3 b6","d4 Nf6 c4 e6 Nf3 b6 g3 Ba6 b3 Bb4"]};
const posKey=f=>f.split(' ').slice(0,3).join(' '),opMaps=new Map();
function opMap(o){
  let m=opMaps.get(o);if(m)return m;m=new Map();
  for(const l of [o.l,...(OPX[o.n]||[]).map(s=>s.split(' '))]){const c=new Chess();
    for(const san of l){const k=posKey(c.fen());if(!c.move(san,{sloppy:true}))break;if(!m.has(k))m.set(k,san)}}
  opMaps.set(o,m);return m;
}
const bookMain=bookMove;
bookMove=function(s,i){
  const a=bookMain(s,i);if(a)return a;
  const o=lineFor(s);if(!o)return null;
  const ch=new Chess(G.fen[i]);if(ch.turn()!=s)return null;
  const san=opMap(o).get(posKey(G.fen[i]));return san?ch.move(san,{sloppy:true}):null;
};
/* ---- названный ход горит голубым ---- */
function target(){
  if(!G||!G.play||!hint||PS.promo||G.resign||!sideOk())return null;
  const fen=G.fen[G.i],ch=new Chess(fen);if(ch.game_over())return null;
  const om=bookMove(ch.turn(),G.i),x=G.R[G.i]&&G.R[G.i].l&&G.R[G.i].l[0];
  if(om){const u=om.from+om.to+(om.promotion||'');return{u,book:true,dl:thinkSec(G.i,fen,{pv:[u],sc:0},0,[],G.elo)*1000}}
  return x?{u:x.pv[0],dl:x.dl}:null;
}
const shown=t=>t&&(!PC.hide||Date.now()-G.hT0>=t.dl);
const hintBase=hintParts;
hintParts=function(){ // не больше двух ходов: что сыграть (дебют / Maia) и лучший ход Stockfish
  if(!hint||!sideOk()||G.resign||new Chess(G.fen[G.i]).game_over())return hintBase();
  const t=target(),fen=G.fen[G.i],note=x=>({ar:'',L:'<span style="color:var(--m)">'+x+'</span>'});
  if(!t)return note('Движок думает…');
  if(!shown(t))return note('Ход появится после таймера');
  const l=(G.R[G.i]&&G.R[G.i].l)||[],mine=l.find(x=>x.pv[0]===t.u),sf=PC.eng!='sf'?l.find(x=>x.best):null,two=sf&&sf.pv[0]!==t.u;
  const sq=q=>{const [x,y]=xy(q);return `<rect x="${x*10}" y="${y*10}" width="10" height="10" fill="${col}" fill-opacity=".55"/>`};
  const row=(tag,col,u,extra)=>`<div><b style="background:${col}">${tag}</b><span>${san1(fen,u)}${extra}</span></div>`;
  const pct=mine&&mine.mp!=null?' <small>· '+Math.round(mine.mp*100)+'%</small>':'';
  const col='#38c6f4'; // названный ход всегда голубой
  let L=row(t.book?'Дебют':PC.eng!='sf'?'Maia':'Ход',col,t.u,pct+(sf&&!two?' <small>· он же лучший SF</small>':''));
  if(two)L+=row('SF '+fmt(sf.sc),'#fff',sf.pv[0],'');
  return{ar:sq(t.u.slice(0,2))+sq(t.u.slice(2,4))+(two?arrow(sf.pv[0],'#c9a24b'):'')+arrow(t.u,col),L};
};
let litKey='';

/* ---- настройки ---- */
(function(){
  const st=document.createElement('style');
  st.textContent='#tmr{position:absolute;left:50%;top:4px;transform:translateX(-50%);z-index:5;background:#000c;color:#fff;font:700 14px system-ui;padding:4px 10px;border-radius:20px;pointer-events:none;white-space:nowrap;opacity:.9}#tmr.go{background:#5d8a34}.ck-t{margin-left:auto;background:#1b1a18;padding:2px 10px;border-radius:5px;font:700 18px ui-monospace,monospace}.ck-t.low{background:#a33}';
  document.head.append(st);
  const t=document.createElement('div');t.id='tmr';t.hidden=true;$('board').append(t);
  const card=document.createElement('div');card.className='card';
  card.innerHTML='<div class="gl-h" style="margin:0"><b>Часы и таймер</b></div><div class="chips" id="s-tc"></div><label class="ck"><input type="checkbox" id="owait"><span>Бот ждёт «человеческое» время перед ходом</span></label><label class="ck"><input type="checkbox" id="ohide"><span>Показывать подсказку только после таймера</span></label>';
  $('pgo').parentNode.before(card);
  const paint=()=>{$('s-tc').innerHTML=Object.entries(TCS).map(([k,v])=>`<button class="chip${(PC.tc||'0')==k?' on':''}" data-v="${k}">${v[0]}</button>`).join('');$('owait').checked=PC.wait!==false;$('ohide').checked=!!PC.hide};
  $('s-tc').onclick=e=>{const b=e.target.closest('[data-v]');if(b){PC.tc=b.dataset.v;savePC();paint()}};
  $('owait').onchange=()=>{PC.wait=$('owait').checked;savePC()};
  $('ohide').onchange=()=>{PC.hide=$('ohide').checked;savePC()};
  paint();
})();
