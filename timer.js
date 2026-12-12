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
      const r=G.R[G.i],x=r&&r.l&&r.l[0];
      if(!x)txt='⏳ ищу ход…';
      else{const left=(x.dl-(Date.now()-G.hT0))/1000,mv=PC.hide&&left>0?'':' · '+san1(fen,x.pv[0]);
        done=left<=0;txt=(done?'✓ ходи':'⏱ '+left.toFixed(1)+' с')+mv}
    }
  }
  e.textContent=txt;e.hidden=!txt;e.classList.toggle('go',done);
}
let stuckKey='',stuckAt=0;
setInterval(()=>{
  if(!G||!G.play){const e=$('tmr');if(e)e.hidden=true;return}
  ckSync();ckPaint();tmrPaint();
  // страховка: если подсказка не появилась за 15 с, запускаем поиск заново
  const need=hint&&!G.resign&&sideOk()&&!G.R[G.i]&&!new Chess(G.fen[G.i]).game_over(),key=need?G.fen[G.i]:'';
  if(key!==stuckKey){stuckKey=key;stuckAt=Date.now()}else if(key&&Date.now()-stuckAt>15000){stuckAt=Date.now();lvSync()}
},100);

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
