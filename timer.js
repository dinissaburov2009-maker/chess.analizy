/* timer.js — часы партии, таймер на ход на доске, время ходов по данным людей (times.json) */
'use strict';
const TCS={'0':['Без часов',0,0,'rapid'],'1+0':['Пуля 1+0',60,0,'bullet'],'2+1':['Пуля 2+1',120,1,'bullet'],'3+0':['Блиц 3+0',180,0,'blitz'],'3+2':['Блиц 3+2',180,2,'blitz'],'5+0':['Блиц 5+0',300,0,'blitz'],'10+0':['Рапид 10+0',600,0,'rapid'],'15+10':['Рапид 15+10',900,10,'rapid']};
let TIMES=null;fetch('times.json').then(r=>r.ok?r.json():null).then(j=>{TIMES=j}).catch(()=>{});
const tcNow=()=>TCS[PC.tc]||TCS['0'];

/* Распределение времени хода: v — 3 значения (старый формат: низ, середина, верх) или 9 перцентилей tmQP (новый, с «хвостом» долгих раздумий) */
const tmQP=[.02,.1,.25,.4,.5,.6,.75,.9,.98];
function tmQuant(v,u){
  if(v.length<9)return u<.5?v[0]+(v[1]-v[0])*u*2:v[1]+(v[2]-v[1])*(u-.5)*2;
  if(u<=tmQP[0])return v[0];
  if(u>=tmQP[8])return v[8]+(v[8]-v[7])*1.5*(u-tmQP[8])/(1-tmQP[8]); // редкий хвост: чуть дольше 98-го перцентиля
  let k=1;while(k<8&&u>tmQP[k])k++;
  return v[k-1]+(v[k]-v[k-1])*(u-tmQP[k-1])/(tmQP[k]-tmQP[k-1]);
}
const planned=(i,u,ln)=>!!(ln.fromPlan||(G.plan&&G.plan.at===i&&G.plan.u&&G.plan.u[0]===u)); // ход продолжает задуманный план (G.plan={at:индекс позиции,u:[uci,…]})
const cpc=v=>Math.max(-1000,Math.min(1000,v||0));
/* Манера игры по уровню: любитель нервный и неровный, часто тратит время зря и паникует в конце;
   клубный игрок ровнее; сильный игрок и мастер быстрее на очевидном, держат темп и распределяют часы. */
const PROF_A=[1000,1400,1800,2200,2800],PROF={
  sig:[.22,.17,.13,.1,.08],  // случайный разброс времени
  sm:[.2,.3,.4,.5,.55],      // насколько ход тянется к времени предыдущего
  dst:[2.2,1.6,1,.7,.5],     // частота «зависаний»
  sur:[1.5,1.25,1,.8,.6],    // пауза после неожиданного хода соперника
  cap:[1.5,1.25,1,.85,.75],  // потолок паузы относительно остатка на часах
  pan:[1.3,1.15,1,.9,.8],    // резкость ускорения в последней минуте (больше — ходит быстрее и хаотичнее)
  obv:[1.25,1.1,1,.85,.7],   // очевидные ходы: взятие в ответ, шах, единственный ход
  bk:[1.8,1.4,1,.8,.6]};     // теория: ход «из головы»
/* Реальная сила игрока для темпа. Для Maia+Stockfish её задаёт порог ошибки (RTAB в index.html), а не номер сети Maia: Maia 1900 с порогом 72 играет на ≈2000 Chess.com.
   Статистика times.json — с Lichess, где рейтинги выше: tmLICH — поправка Chess.com → Lichess. */
const tmRT=[[1000,260],[1200,200],[1500,140],[1800,95],[2000,75],[2200,35]],tmLICH=200;
function tmElo(elo){
  if(elo===0)return 2800;
  if(PC.rating==null&&PC.eng=='hyb'&&PC.mh>0){const h=PC.mh;
    if(h>=tmRT[0][1])return tmRT[0][0];
    if(h<=tmRT[5][1])return Math.min(2600,2200+(tmRT[5][1]-h)*8);
    for(let k=0;k<5;k++)if(h<=tmRT[k][1]&&h>=tmRT[k+1][1]){const f=(tmRT[k][1]-h)/(tmRT[k][1]-tmRT[k+1][1]);return tmRT[k][0]+f*(tmRT[k+1][0]-tmRT[k][0])}}
  return elo||1600}
function prof(lv){const a=PROF_A;let k=1;while(k<a.length-1&&lv>a[k])k++;const f=Math.max(0,Math.min(1,(lv-a[k-1])/(a[k]-a[k-1]))),o={};
  for(const key in PROF)o[key]=PROF[key][k-1]+(PROF[key][k]-PROF[key][k-1])*f;return o}
/* v1gaz — темп агрессора: быстро играет инициативу, шахи и жертвы «на вдохновении» (иногда смакует жертву паузой), дольше думает, когда стоит хуже или позиция запутана;
   разгоняется после серии шахов и взятий, изредка торопится или залипает. Возвращает множитель времени. */
function v1gBookMs(){ // пауза v1gaz в известной теории: по режиму, с разбросом
  if(typeof isV1gaz!='function'||!isV1gaz()||typeof tcNow!='function')return 450+Math.random()*350;
  const c=tcNow()[1]?tcNow()[3]:'rapid',r=Math.random(),q=r*r; // чаще быстро, изредка задумывается
  return c=='bullet'?120+500*q:c=='blitz'?250+900*q:400+1800*q}
function v1gTime(i,fen,m,ln,lines,gap,hardMid,ctl){
  const sd=G.seed||'',r1=jit(fen+m.from+m.to+'v1a'+sd+i),r2=jit(fen+m.from+m.to+'v1b'+sd+i),
    chk=/[+#]/.test(m.san),forcing=!!m.captured||chk,own=j=>{const x=G.mv[j];return !!x&&(!!x.captured||/[+#]/.test(x.san))},
    evR=lines&&lines[0]&&lines[0].sc!=null?lines[0].sc:(G.R[i-1]&&G.R[i-1].l&&G.R[i-1].l.length?G.R[i-1].sc:null),
    ev=evR!=null?(m.color=='w'?1:-1)*cpc(evR):0;
  let k=ctl=='bullet'?.9:.78,sac=false; // в пуле статистика уже быстрая — не ускоряем вдвойнеtry{sac=isSac(fen,m.from+m.to+(m.promotion||''),2)}catch(e){}
  if(chk)k*=.82;else if(m.captured)k*=.9;
  if(sac)k*=r1<.65?.55:1.7; // жертва: чаще «вижу — играю», иногда смакует паузой
  if(i<24&&(/[kq]/.test(m.flags||'')||('nb'.includes(m.piece)&&+m.from[1]==(m.color=='w'?1:8))))k*=.85; // развитие и рокировка — на автомате
  if(!forcing&&!sac){
    if(ev<=-120)k*=1.3; // стоит хуже и нет атаки: ищет контригру, защищаться не любит
    if('nbrq'.includes(m.piece)&&(m.color=='w'?+m.to[1]<+m.from[1]:+m.to[1]>+m.from[1]))k*=1.2; // отход — думает дольше
  }
  if(ev>=250)k*=.8; // перевес — добивает быстро
  if(ln.doubt||hardMid)k*=1.25; // запутанная позиция
  if(own(i-2)&&own(i-4))k*=.85;else if(own(i-2))k*=.93; // «разогнался» после серии острых ходов
  if(ctl=='rapid'&&(ln.doubt||hardMid||ev<=-120||sac))k*=1.3; // рапид: в критический момент думает глубже
  if(ctl=='bullet'&&forcing&&!sac)k*=.85; // пуля: шахи и взятия — почти рефлекс
  if(r2<.05)k*=.5;else if(r2>.965)k*=1.8; // порыв: сыграл мгновенно / залип
  return Math.max(.35,Math.min(2.2,k));
}
function thinkSec(i,fen,ln,k,lines,elo){ // сколько «думать» над ходом
  const [,base,inc,ctl]=tcNow(),u=ln.pv[0],ch=new Chess(fen),ch0=new Chess(fen),n=ch.moves().length,
    m=ch.move({from:u.slice(0,2),to:u.slice(2,4),promotion:u[4]||'q'});
  if(!m)return 3;
  const E=tmElo(elo),P=prof(E),V1G=typeof isV1gaz=='function'&&isV1gaz();
  if(bookHas(i,m.san))return Math.max(.12,.3*P.bk*(V1G?.8:1)*(.7+.6*jit(fen+u+'bk'+(G.seed||'')+i))); // теория: ход «из головы», без статистики
  const left=base&&G.ck?G.ck[m.color]/1000:0,thr=Math.max(25,base*.2),low=base&&left<Math.max(15,base*.15),
    rush=base&&G.ck?Math.max(0,Math.min(1,left/thr)):1, // 1 — времени вдоволь, к 0 — цейтнот
    jt=jit(fen+u+(G.seed||'')),last=G.mv[i-1],recap=!!(last&&last.captured&&m.captured&&last.to==m.to),pl=planned(i,u,ln);
  if(n==1||/#/.test(m.san))return .4+.5*jt; // единственный ход и мат в 1 — мгновенно, что бы ни говорила статистика
  let t=null,fromStat=false;
  if(TIMES){
    const kind=n==1?'o':recap?'r':m.captured?'c':/[+#]/.test(m.san)?'h':'q',
      num=+fen.split(' ')[5],ph=num<=8?'a':num<=30?'b':'c',LR=TIMES._lv||[1100,1900],lv=Math.max(LR[0],Math.min(LR[1],Math.round((elo===0?LR[1]:E+tmLICH)/100)*100)),p=ctl+'|'+lv,
      v=TIMES[[p,kind,ph,n<=25?0:1,low?1:0].join('|')]||TIMES[[p,kind,ph].join('|')]||TIMES[p];
    if(v){t=tmQuant(v,jt);fromStat=true;
      const res=TIMES._res!=null?TIMES._res:1; // шаг данных: 1 — целые секунды (старый файл, выгрузка Lichess), 0.01 — сотые доли
      if(res>=1){const dq=jit(fen+u+'dq'+(G.seed||'')+i);t=t<.5?.15+.65*dq:Math.max(.2,t+(dq-.5)*res)} // целая секунда на деле от 0,5 до 1,5: размазываем внутри
    }
  }
  if(t===null)t=hardSec(i,fen,ln,k,lines,elo)*(ctl=='bullet'?.15:ctl=='blitz'?.45:1);
  if(pl){t*=.4;t=Math.min(t,ctl=='bullet'?1:ctl=='blitz'?2.2:4)} // продолжение плана: думать почти не нужно
  if(recap)t=Math.min(t,ctl=='bullet'?.6:ctl=='blitz'?1.2:2); // очевидный ответный размен
  else if(!pl&&!low&&(ctl=='blitz'||ctl=='rapid')&&lines&&lines[0]&&G.R[i-1]&&G.R[i-1].l&&G.R[i-1].l.length&&Math.abs(cpc(lines[0].sc)-cpc(G.R[i-1].sc))>=150)
    t+=(ctl=='blitz'?.7:1.4)*(.5+jt); // оценка резко сдвинулась — пауза, чтобы «осмотреться»
  t*=fromStat?(low?.7+.3*rush:.55+.45*rush):.3+.7*rush; // плавное ускорение в цейтноте
  const gap=lines&&lines[1]?Math.abs(cpc(lines[0].sc)-cpc(lines[1].sc)):null,num=+fen.split(' ')[5],
    hardMid=gap!=null&&gap<=30&&num>10&&num<=35&&fen.split(' ')[0].replace(/[^a-zA-Z]/g,'').length>10;
  if(!recap&&!pl){
    if(jt>.87&&!low&&(ln.doubt||hardMid))t*=2+.8*jit(fen+'tail'+(G.seed||'')); // человеческая развилка: редкая долгая пауза
    else if(jt<.35&&!ln.doubt&&!/\+/.test(m.san)&&!(gap>=150))t*=.72; // «поток»: спокойные ходы сериями
  }
  { // «живой» слой: нормальный шум, память партии, сюрпризы, шахи, редкие провалы внимания (всё стабильно для позиции)
    const sd=G.seed||'',a=Math.max(.001,jit(fen+u+'z1'+sd+i)),z=Math.sqrt(-2*Math.log(a))*Math.cos(6.2832*jit(fen+u+'z2'+sd+i)),
      lv=E,sig=P.sig*(fromStat?.6:1)*(V1G?1.25:1),pt=G.tt&&G.tt[i-2],
      lu=last?last.from+last.to+(last.promotion||''):'',pr=G.R[i-1],
      surprise=!!(lu&&pr&&pr.l&&pr.l.length>=2&&!pr.l.some(x=>x.pv&&x.pv[0]===lu)); // соперник сыграл не то, что ждали
    if(!pl&&!recap)t*=Math.exp(sig*Math.max(-1.6,Math.min(1.6,z)));
    if(pt!=null&&!pl&&!recap&&!(ln.doubt&&n>18)){t=t*(1-P.sm)+pt*P.sm;t=Math.max(pt/2.5,Math.min(pt*2.5,t))} // темп партии: соседние ходы похожи по времени, резкие скачки только на развилках
    if(surprise&&!pl&&!low&&!recap)t+=(ctl=='bullet'?.5:ctl=='blitz'?1.5:3.5)*(.6+jt)*P.sur; // неожиданный ход соперника: надо перестроиться
    if(PC.eng=='hyb'&&!pl){const st=PC.style,pcs=fen.split(' ')[0].replace(/[^a-zA-Z]/g,'').length; // сильная сторона: в ней думает быстрее
      if((st=='tact'&&(m.captured||/[+#]/.test(m.san)))||(st=='end'&&pcs<=12)||(st=='opn'&&(+fen.split(' ')[5])<=12))t*=.8}
    if(recap||n<=2)t*=P.obv; // очевидный ход: мастер делает его мгновенно, любитель сверяется
    if(!recap&&ch0.in_check())t*=.65; // шах: варианты ограничены
    if(!pl&&!recap&&!low&&ctl!='bullet'&&n>8&&(ln.doubt||n>24)&&jit(fen+'dst'+sd)<(ctl=='blitz'?.012:.025)*P.dst*(G.moodDst==null?1:G.moodDst))t=Math.max(t,(ctl=='blitz'?5:10)+(ctl=='blitz'?5:15)*jit(fen+'dst2'+sd)); // отвлёкся или завис
  }
  if(V1G&&!pl&&!recap&&!low)t*=v1gTime(i,fen,m,ln,lines,gap,hardMid,ctl);
  let hardT=0; // отдельная пауза: не входит в темп партии, чтобы не замедлять следующие ходы
  // подсказки: над жертвой и трудным единственным ходом человек думает дольше (не в цейтноте и не всегда)
  if(k===0&&lines&&lines.length&&!pl&&!recap&&!low&&ctl!='bullet'&&!/#/.test(m.san)){
    const sac=isSac(fen,u,2),only=!m.captured&&!/[+#]/.test(m.san)&&gap!=null&&gap>=150&&num>8;
    if(sac||only){const r=jit(fen+u+'hard'+(G.seed||'')),q=ctl=='blitz'?.45:1;
      if(r>(V1G?.6:.2)){ // в 20% случаев ход «виден сразу» (у v1gaz — в 60%)
        const think=((sac?4:3)+(sac?5:4)*jit(fen+u+'hard2'+(G.seed||'')))*q*(ln.mp>=.6?.5:1)*(V1G?.6:1);
        hardT=think}}
  }
  { // факторы позиции и партии (после «живого слоя»; не трогают план, размен и единственный ход)
    if(!pl&&!recap&&n>1){
      // 1. оценка: при явном перевесе человек доигрывает быстрее, в тяжёлой позиции ищет защиту
      const evR=lines&&lines[0]&&lines[0].sc!=null?lines[0].sc:(G.R[i-1]&&G.R[i-1].l&&G.R[i-1].l.length?G.R[i-1].sc:null);
      if(evR!=null&&!low){const ev=(m.color=='w'?1:-1)*cpc(evR);
        if(ev>=500)t*=.8;else if(ev>=250)t*=.92;else if(ev<=-400)t*=1.12;else if(ev<=-150)t*=1.05}
      // 2. выход из теории: первый ход «своей головой» после книги требует паузы
      if(i>=2&&G.mv[i-2]&&bookHas(i-2,G.mv[i-2].san))t*=ctl=='rapid'?1.5:ctl=='blitz'?1.3:1.12;
      // 3. рокировка — почти автоматический ход
      if(/[kq]/.test(m.flags||''))t*=.7;
      // 4. много легальных ходов — чуть дольше выбирать, мало — быстрее
      t*=.92+.16*Math.min(1,n/45);
      // 5. темп соперника: человек невольно подстраивается под скорость партнёра
      const mt=G.mtm;
      if(mt){let os=0,oc=0;for(let j=i-1;j>=0&&oc<4;j-=2)if(mt[j]!=null){os+=mt[j];oc++}
        if(oc>=2){const f=Math.max(.88,Math.min(1.12,.92+.08*Math.min(3,(os/oc)/Math.max(.4,t))));t*=1+(f-1)*(ctl=='rapid'?.5:1)}}
    }
  }
  t*=G.moodSpd||1;
  if(base&&G.ck){ // часы: честная доля времени на ход, сравнение с часами соперника, последняя минута
    const mn=+fen.split(' ')[5]||1,exp=Math.max(14,44-mn),opp=G.ck[m.color=='w'?'b':'w']/1000,
      fair=left/exp+inc*.8,adv=Math.max(.4,Math.min(2.5,left/Math.max(1,opp))),sd2=G.seed||'';
    if(!pl&&!recap&&!low)t*=.85+.15*adv; // времени больше, чем у соперника, — думаем спокойнее; меньше — торопимся
    t=Math.min(t,fair*(3.2+2.2*jt)*P.cap+.5); // самая долгая пауза — несколько «честных долей» остатка, не больше
    if(left<60){const q=Math.max(0,left)/60;t*=.3+.7*Math.pow(q,P.pan); // последняя минута: чем меньше времени, тем быстрее
      if(left<20&&!(ln.doubt&&jt>.8))t=Math.min(t,.15+.9*jit(fen+u+'lm'+sd2+i)+left/30+inc*.4); // почти мгновенные ходы, редкая заминка на развилке
      if(left<8)t=Math.min(t,.12+.5*jt+inc*.3)}}
  { // очевидный ход: ответный размен или явно лучшее взятие (не жертва) — пауза короткая, но живая
    let obvC=recap;
    if(!obvC&&m.captured&&gap!=null&&gap>=120){let sx=false;try{sx=isSac(fen,u,2)}catch(e){}obvC=!sx}
    if(obvC&&!pl){const cap=(ctl=='bullet'?.6:ctl=='blitz'?1.2:2.2)*(.7+.6*jt);t=Math.min(t,cap)}
  }
  if(base)t=Math.min(t,left/(10+10*(1-rush))+inc*.7);
  if(m.promotion)t=Math.min(t,1);
  t=Math.max(base&&G.ck&&left<20?.1:ctl=='bullet'?.15:.3,Math.min(40,t));if(!G.tt)G.tt={};if(k===0||G.tt[i]==null)G.tt[i]=t;
  return hardT>t?Math.max(t,base?Math.min(hardT,left/15):hardT):t;
}
function botMs(i,fen,u,t0){ // пауза бота перед ходом
  if(PC.wait===false){G.botEnd=0;return 0}
  const ms=thinkSec(i,fen,{pv:[u],sc:0},1,[],G.elo)*1000;G.botT0=t0;G.botEnd=t0+ms;return ms;
}

/* ---- часы ---- */
function ckSync(){
  const [,base,inc]=tcNow();
  if(G.ck===undefined){G.ck=base?{w:base*1000,b:base*1000,at:Date.now(),mark:Date.now(),inc:inc*1000,hist:[],top:G.fen[0]}:null;if(G.ck)G.ck.hist[0]={fen:G.fen[0],w:base*1000,b:base*1000}}
  const c=G.ck;if(!c)return;
  const now=Date.now(),n=G.mv.length,top=G.fen[n],spent=now-c.at;c.at=now;
  const prev=c.top.split(' ')[1];
  if(!G.resign&&n>0&&!new Chess(c.top).game_over())c[prev]=Math.max(0,c[prev]-spent);
  if(top!==c.top){
    const h=c.hist[n];
    if(h&&h.fen===top){c.w=h.w;c.b=h.b;c.mark=now} // отмена хода
    else{if(!G.mtm)G.mtm=[];G.mtm[n-1]=(now-(c.mark||now))/1000;c.mark=now; // сколько думал сделавший ход
      const mover=top.split(' ')[1]=='w'?'b':'w';c[mover]+=c.inc;c.hist[n]={fen:top,w:c.w,b:c.b}}
    c.top=top;
  }
  const side=top.split(' ')[1];
  // время вышло: партию НЕ завершаем — только отмечаем флаг, итог выбирает игрок
  if(!G.resign&&!G.timeUp&&c[side]<=0&&!new Chess(top).game_over()){G.timeUp=side;G.flagHide=false}
  if(G.timeUp&&c[G.timeUp]>0)G.timeUp=null; // отмена хода вернула время
}
/* плашка «время вышло»: не перекрывает доску, партию можно доигрывать */
function flagPaint(){
  let e=document.getElementById('flagm');
  const show=!!(G&&G.play&&G.timeUp&&!G.flagHide&&!G.resign&&!gameOver(G.fen[G.mv.length])&&!document.getElementById('endm'));
  if(!show){if(e)e.remove();return}
  if(!e){e=document.createElement('div');e.id='flagm';
    e.style.cssText='position:fixed;left:8px;right:8px;top:calc(env(safe-area-inset-top,0px) + 8px);max-width:420px;margin:0 auto;z-index:900;display:flex;gap:8px;align-items:center;padding:10px 12px;border-radius:12px;background:var(--p);border:2px solid #e5484d;box-shadow:0 6px 20px #0008';
    e.innerHTML='<span style="flex:1;font-weight:700"></span><button class="chip" data-f="res">Итог</button><button class="chip" data-f="x" aria-label="Скрыть">✕</button>';
    e.onclick=ev=>{const f=ev.target.dataset.f;if(f=='res')showManual();else if(f=='x')G.flagHide=true;flagPaint()};
    document.body.append(e)}
  const txt='⏰ Время вышло '+(G.timeUp==G.me?'у вас':'у соперника')+'. Партия идёт';
  if(e.firstChild.textContent!==txt)e.firstChild.textContent=txt;
}
const ckFmt=ms=>{const s=ms/1000;return s<20?s.toFixed(1):Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0')};
const CK_ICON='<svg viewBox="0 0 20 20" width="17" height="17"><circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 10V5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
function ckPaint(){
  const top=G.fen[G.mv.length],run=G.ck&&!G.resign&&!gameOver(top)?top.split(' ')[1]:'';
  for(const [id,col] of [['pTop',G.fl?'w':'b'],['pBot',G.fl?'b':'w']]){
    const box=$(id);let e=box.querySelector('.ck-t');
    if(!G.ck){if(e)e.remove();continue}
    if(!e){e=document.createElement('b');e.innerHTML=CK_ICON+'<span></span>';box.append(e)}
    const ms=G.ck[col],on=run===col;
    e.className='ck-t '+col+(on?' on':'')+(ms<20000?' low':'');
    e.lastChild.textContent=ckFmt(ms);
    e.querySelector('path').setAttribute('transform','rotate('+(Math.ceil(ms/1000)%4)*90+' 10 10)');
  }
}
/* pdraw переписывает строки игроков: сразу возвращаем часы, чтобы они не мигали и доска не прыгала */
const pdrawBase=pdraw;
pdraw=function(anim){pdrawBase(anim);if(G&&G.play){ckSync();ckPaint()}};
/* ---- таймер на доске ---- */
function tmrPaint(){
  const e=$('tmr');if(!e)return;const fen=G.fen[G.i],ch=chLite(fen);let txt='',done=false,p=0,rest=0;
  if(!G.resign&&!ch.game_over()&&!PS.promo){
    if(G.mode=='eng'&&ch.turn()!=G.me){
      if(G.think&&G.botEnd>Date.now()){txt='⏱ соперник '+((G.botEnd-Date.now())/1000).toFixed(1)+' с';p=1-(G.botEnd-Date.now())/Math.max(1,G.botEnd-G.botT0)}
    }else if(hint&&sideOk()){
      const x=target();
      if(!x){const why=$('st').textContent;txt='⏳ '+(Date.now()-stuckAt>4000&&why?why.slice(0,34):'ищу ход… '+((Date.now()-G.hT0)/1000).toFixed(1)+' с')}
      else{const left=(x.dl-(Date.now()-G.hT0))/1000,mv=PC.hide&&left>0?'':' '+sanC(fen,x.u);
        done=left<=0;rest=Math.max(0,left);p=1-rest*1000/Math.max(1,x.dl);txt=(done?'✓':'⏱ '+left.toFixed(1)+' с')+mv}
    }
  }
  e.textContent=txt;e.hidden=!txt;e.classList.toggle('go',done);
  p=Math.round(Math.max(0,Math.min(1,p))*100)+'%';e.style.setProperty('--p',p);e.style.setProperty('--s',parseFloat(p)/100);
  const bar=$('hpg'),cnt=$('hcnt'),ph=$('hph'); // прогресс в #lines обновляем на месте, чтобы кнопка не перерисовывалась
  if(bar)bar.style.width=p;if(cnt)cnt.textContent=p+' · ещё '+rest.toFixed(1)+' с';if(ph&&G.phase)ph.textContent=G.phase;
}
let stuckKey='',stuckAt=0,stuckSt='',stuckN=0;
for(const c of 'wb')for(const p of 'pnbrqk'){const im=new Image();im.src='pieces/'+c+p+'.svg'} // фигуры грузим заранее
async function maiaOnly(){ // Stockfish не отвечает: ход подсказывает одна Maia
  const g=G,i=g.i,fen=g.fen[i],net=await maEnsure();if(!net||G!==g||g.i!==i||g.R[i])return;
  const l=Maia.predict(net,g.fen.slice(0,i+1),maLegal(fen)).moves.slice(0,3).map(m=>({pv:[m.uci],sc:0,mp:m.p,d:0,dl:0}));
  if(!l.length)return;const doubt=l[0].mp<.35||(!!l[1]&&l[0].mp-l[1].mp<.1);l.forEach(x=>x.doubt=doubt);
  try{l[0].dl=thinkSec(i,fen,l[0],0,l,g.elo)*1000}catch(e){l[0].dl=3000;window.__dbg&&__dbg('thinkSec: '+(e&&e.message))}
  g.R[i]={sc:0,l};pdraw(false);
}
setInterval(()=>{
  if(!G||!G.play){const e=$('tmr');if(e)e.hidden=true;flagPaint();return}
  ckSync();ckPaint();flagPaint();
  const t=target(),lk=G.fen[G.i]+(shown(t)?t.u:'');
  if(lk!==litKey){litKey=lk;const h=hintParts();$('arr').innerHTML=h.ar;$('lines').innerHTML=h.L}
  // страховка: нет подсказки — через 8 с спрашиваем Maia, после 30 с тишины перезапускаем движок
  const need=hint&&!G.resign&&sideOk()&&!G.R[G.i]&&!gameOver(G.fen[G.i]),key=need?G.fen[G.i]:'',st=$('st').textContent;
  if(key!==stuckKey){stuckKey=key;stuckAt=Date.now();stuckSt=st;stuckN=0}
  else if(key){
    const t=Date.now()-stuckAt;
    if(PC.eng!='sf'&&stuckN==0&&t>8000){stuckN=1;maiaOnly()}
    if(st!==stuckSt){stuckSt=st;stuckAt=Date.now()} // идёт загрузка — не мешаем
    else if(t>30000){stuckAt=Date.now();stuckN=0;lvKill();lvSync()}
  }
},100);

/* ---- дебюты: запасные ветки и перестановки ходов ---- */
const OPX={
"Итальянская партия":[
 "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7 h3 h6 Nbd2",
 "e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O Re1 d6 a4",
 "e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 c3 d6 O-O O-O Re1 a6 Bb3 Ba7 h3 h6 Nbd2",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 a6 O-O d6 Bb3 Ba7 h3 O-O Re1",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4 Nc3 Nxe4 O-O Bxc3 bxc3 d5",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Qe7 d3 Nf6 O-O d6 Nbd2 O-O",
 "e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5 c6 dxc6 bxc6 Be2 h6 Nf3 e4 Ne5 Bd6",
 "e4 e5 Nf3 Nc6 Bc4 Nf6 d4 exd4 O-O Nxe4 Re1 d5 Bxd5 Qxd5 Nc3 Qa5",
 "e4 e5 Nf3 Nc6 Bc4 Be7 d4 d6 h3 Nf6 Nc3 O-O O-O",
 "e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7 O-O O-O"
],
"Испанская партия (Руй Лопес)":[
 "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5 d4 Qc7",
 "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O c3 d6 h3 Na5 Bc2 c5 d4 Qc7 Nbd2 cxd4 cxd4 Nc6",
 "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O c3 d5 exd5 Nxd5 Nxe5 Nxe5 Rxe5 c6 d4 Bd6 Re1 Qh4",
 "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O a4 b4 d3 d6 c3 bxc3 Nxc3 Na5 Ba2 Be6",
 "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 d6 c3 Bd7 d4 Nf6 O-O Be7 Re1 O-O Nbd2 Re8 Bc2 Bf8",
 "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Nxe4 d4 b5 Bb3 d5 dxe5 Be6 Nbd2 Nc5 c3 Be7",
 "e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O f6 d4 exd4 Nxd4 c5 Nb3 Qxd1 Rxd1 Bg4",
 "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8 Kxd8 Nc3",
 "e4 e5 Nf3 Nc6 Bb5 Nf6 d3 Bc5 c3 O-O O-O d6 Nbd2 Ne7 Nc4 Ng6"
],
"Шотландская партия":[
 "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7 Qe2 Nd5 c4 Ba6 b3 g6 f4 Bb7",
 "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Be3 Qf6 c3 Nge7 Bc4",
 "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Nxc6 Qf6 Qd2 dxc6 Nc3 Be6 Na4 Bb6 Nxb6 axb6",
 "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nc3 Bb4 Nxc6 bxc6 Bd3 d5 exd5 cxd5 O-O O-O Bg5 c6",
 "e4 e5 Nf3 Nc6 d4 exd4 Bc4 Nf6 e5 d5 Bb5 Ne4 Nxd4 Bd7 Bxc6 bxc6 O-O Be7",
 "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bb4 c3 Bc5 Be3 Qf6 Nxc6 Qxc6 Nd2 Nf6",
 "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 Bd3 d5 exd5 cxd5 O-O Be7 c4 O-O",
 "e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Qh4 Nc3 Bb4 Be2 Nf6 Nxc6 bxc6 O-O O-O"
],
"Венская партия":[
 "e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7 d4 O-O Bd3 f5 exf6 Bxf6 O-O Nc6",
 "e4 e5 Nc3 Nc6 Bc4 Nf6 d3 Bc5 f4 d6 Nf3",
 "e4 e5 Nc3 Bc5 Nf3 d6 d4 exd4 Nxd4",
 "e4 e5 Nc3 Nc6 f4 exf4 Nf3 g5 h4 g4 Ng5 h6 Nxf7 Kxf7 d4 d6",
 "e4 e5 Nc3 Nf6 g3 d5 exd5 Nxd5 Bg2 Nxc3 bxc3 Bd6 Ne2 O-O O-O Nc6",
 "e4 e5 Nc3 Nf6 f4 exf4 e5 Qe7 Qe2 Ng8 Nf3 g5 d4 g4 Nh4",
 "e4 e5 Nc3 Nf6 Bc4 Nxe4 Nxe4 d5 Bxd5 Qxd5 Nc3 Qa5 Nf3 Nc6",
 "e4 e5 Nc3 Nf6 Nf3 Nc6 Bb5 Bb4 O-O O-O d3 Bxc3 bxc3 d6 Bg5 Ne7"
],
"Королевский гамбит":[
 "e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5 Nf6 Bc4 d5 exd5 Bd6 d4 Nh5",
 "e4 e5 f4 d5 exd5 exf4 Nf3 Nf6 Bc4 Nxd5 O-O",
 "e4 e5 f4 Bc5 Nf3 d6 Nc3 Nf6 Bc4",
 "e4 e5 f4 exf4 Nf3 d6 Bc4 h6 d4 g5 h4 Bg7 Nc3 c6 hxg5 hxg5 Rxh8 Bxh8",
 "e4 e5 f4 exf4 Nf3 Be7 Bc4 Nf6 e5 Ng4 O-O Nxe5 Nxe5 d6 Nf3 Bg4",
 "e4 e5 f4 exf4 Nf3 g5 Bc4 g4 O-O gxf3 Qxf3 Qf6 e5 Qxe5 Bxf7 Kxf7 d4 Qxd4",
 "e4 e5 f4 exf4 Nf3 g5 Bc4 Bg7 O-O d6 c3 h6 d4 Nc6 Qd3 Nge7",
 "e4 e5 f4 d5 exd5 e4 d3 Nf6 dxe4 Nxe4 Nf3 Bc5 Qe2 Bf5 Nc3 Qe7"
],
"Ферзевый гамбит":[
 "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 Nbd7 Rc1 c6 Bd3 dxc4 Bxc4 Nd5",
 "d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4",
 "d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6",
 "d4 Nf6 c4 e6 Nf3 d5 Nc3 Be7 Bg5 O-O e3",
 "d4 d5 c4 e6 Nc3 Be7 Nf3 Nf6 Bg5 h6 Bh4 O-O e3 Ne4 Bxe7 Qxe7 Rc1 c6",
 "d4 d5 c4 e6 Nc3 Nf6 Bg5 Nbd7 e3 c6 Nf3 Qa5 Nd2 Bb4 Qc2 O-O",
 "d4 d5 c4 e6 Nc3 c6 Nf3 Nf6 e3 Nbd7 Bd3 dxc4 Bxc4 b5 Bd3 a6 e4 c5",
 "d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 Be7 e3 O-O Bd3 Nbd7 Qc2 Re8 Nge2 Nf8",
 "d4 d5 c4 e6 Nc3 Nf6 Nf3 c5 cxd5 Nxd5 e4 Nxc3 bxc3 cxd4 cxd4 Bb4 Bd2 Bxd2 Qxd2 O-O",
 "d4 d5 c4 dxc4 e3 Nf6 Bxc4 e6 Nf3 c5 O-O a6 Qe2 b5 Bb3 Nc6 Rd1 Qc7"
],
"Лондонская система":[
 "d4 d5 Bf4 Nf6 e3 e6 Nf3 c5 c3 Nc6 Nbd2 Bd6 Bg3 O-O Bd3 Qe7",
 "d4 Nf6 Bf4 g6 e3 Bg7 Nf3 d6 h3 O-O Be2",
 "d4 d5 Bf4 c5 e3 Nc6 c3 Nf6 Nd2 e6 Ngf3",
 "d4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6 Ngf3 Bd6 Bg3 O-O Bd3 Qe7",
 "d4 d5 Bf4 Nf6 e3 e6 Nf3 Be7 Bd3 O-O Nbd2 c5 c3 Nc6 Qe2 b6",
 "d4 Nf6 Bf4 e6 e3 c5 c3 Nc6 Nd2 d5 Ngf3 Bd6 Bg3 O-O Bd3 b6",
 "d4 d5 Bf4 c5 e3 Nc6 c3 Qb6 Qb3 c4 Qxb6 axb6 Nd2 Nf6 Ngf3 Bf5",
 "d4 d5 Bf4 Nf6 e3 g6 Nf3 Bg7 Be2 O-O h3 c5 c3 Nc6 Nbd2 Qb6",
 "d4 Nf6 Nf3 g6 Bf4 Bg7 e3 O-O h3 d6 Be2 Nbd7 c3 c5 Nbd2 Qb6"
],
"Каталонское начало":[
 "d4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O dxc4 Qc2 a6 Qxc4 b5 Qc2 Bb7 Bd2 Nc6",
 "d4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O c6 Qc2 Nbd7 Nbd2 b6 e4 Bb7",
 "d4 Nf6 c4 e6 g3 d5 Bg2 dxc4 Nf3 a6 O-O Nc6 Qc2 Rb8",
 "d4 Nf6 c4 e6 g3 d5 Bg2 dxc4 Qa4 Nbd7 Qxc4 a6 Qc2 c5 Nf3 Rb8 O-O b5",
 "d4 d5 c4 e6 g3 Nf6 Bg2 Be7 Nf3 O-O O-O dxc4 Qc2 a6 a4 Bd7 Qxc4 Bc6 Bg5 Nbd7",
 "d4 Nf6 c4 e6 g3 Bb4 Bd2 Be7 Bg2 d5 Nf3 O-O O-O c6 Qc2 b6",
 "d4 Nf6 c4 e6 g3 d5 Nf3 Be7 Bg2 O-O O-O Nbd7 Qc2 c6 Nbd2 b6 Rd1 Bb7",
 "d4 Nf6 c4 e6 g3 c5 Nf3 cxd4 Nxd4 d5 Bg2 e5 Nb3 d4 O-O Nc6",
 "d4 Nf6 c4 e6 g3 d5 Bg2 Be7 Nf3 O-O O-O dxc4 Qc2 a6 Qxc4 b5 Qc2 Bb7 Bd2 Be4"
],
"Английское начало":[
 "c4 e5 Nc3 Nf6 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 O-O Be7 a3 O-O b4 Be6",
 "c4 e5 Nc3 Nf6 Nf3 Nc6 g3 Bb4 Bg2 O-O O-O e4 Ng5 Bxc3 bxc3 Re8 d3 exd3 Qxd3 h6",
 "c4 e5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 Rb1 Nge7 Nf3 O-O O-O Be6",
 "c4 e5 Nc3 Nf6 g3 c6 Nf3 e4 Nd4 d5 cxd5 cxd5 d3 Nc6 Nb3 Be6",
 "c4 e5 Nc3 Nf6 Nf3 Nc6 d4 exd4 Nxd4 Bb4 Bg5 h6 Bh4 Bxc3 bxc3 Qe7 e3 Ne5",
 "c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 Nf3 e6 O-O Nge7 d3 O-O Rb1 d5",
 "c4 Nf6 Nc3 e5 Nf3 Nc6 g3 d5 cxd5 Nxd5 Bg2 Nb6 d3 Be7 O-O O-O a3 Be6",
 "c4 e5 g3 Nf6 Bg2 c6 Nf3 e4 Nd4 d5 cxd5 cxd5 Nc3 Nc6 Nb3 Be6",
 "c4 e6 Nc3 d5 d4 Nf6 Nf3 Be7 Bg5 O-O e3 Nbd7 Qc2 c5"
],
"Начало Рети":[
 "Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7 d3 O-O Nbd2 c5 e4 Nc6 Re1 b5 e5 Nd7",
 "Nf3 d5 g3 c5 Bg2 Nc6 O-O e6 d3 Nf6 Nbd2 Be7 e4 O-O Re1 dxe4",
 "Nf3 d5 g3 Nf6 Bg2 g6 O-O Bg7 d3 O-O Nbd2 Nc6 e4 e5 c3 a5",
 "Nf3 d5 g3 Bg4 Bg2 Nd7 O-O e6 d3 Ngf6 Nbd2 Be7 e4 c6 Re1 O-O",
 "Nf3 d5 c4 d4 b4 c5 bxc5 e6 e3 Bxc5 exd4 Bxd4 Nxd4 Qxd4 Nc3 Nf6",
 "Nf3 Nf6 g3 d5 Bg2 e6 O-O Be7 b3 O-O Bb2 b6 d3 Bb7 Nbd2 c5 e3 Nc6",
 "Nf3 d5 c4 e6 g3 Nf6 Bg2 Be7 O-O O-O b3 c5 Bb2 Nc6 e3 b6 Nc3 Bb7",
 "Nf3 d5 g3 Nf6 Bg2 c6 O-O Bg4 d3 Nbd7 Nbd2 e6 h3 Bh5 e4 Be7"
],
"Сицилианская: Найдорф":[
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6 Qd2 Nbd7 O-O-O Rc8",
 "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6",
 "e4 c5 Nc3 d6 Nf3 Nf6 d4 cxd4 Nxd4 a6",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 Qc7 O-O-O Nbd7",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5 Nb3 Be7 O-O O-O Be3 Be6",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bc4 e6 Bb3 b5 O-O Be7 Qf3 Qc7",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 h3 e5 Nde2 h5 Bg5 Be7 g3 Nbd7",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 f4 e6 Be2 Be7 O-O O-O Kh1 Qc7",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e6 g4 h6 Qd2 b5 O-O-O Bb7",
 "e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 cxd4 d6",
 "e4 c5 Nf3 d6 Bb5 Bd7 Bxd7 Qxd7 O-O Nc6"
],
"Сицилианская: Дракон":[
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O Rc8 Bb3 Ne5",
 "e4 c5 Nc3 d6 Nf3 Nf6 d4 cxd4 Nxd4 g6",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 Nc6 Qd2 O-O O-O-O d5 exd5 Nxd5 Nxc6 bxc6",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 Bc4 Nc6 Qd2 O-O O-O-O Nxd4 Bxd4 Be6 Bb3 Qa5 f3 Rfc8",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 h4 Rc8 Bb3 Ne5 O-O-O Nc4",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be2 Bg7 Be3 Nc6 Nb3 Be6 f4 O-O O-O Na5",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Nb3 Bg7 Be2 O-O O-O Nc6 Bg5 Be6",
 "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 Nc3 Bg7 Be3 Nf6 Bc4 O-O Bb3 d6 f3 Bd7 Qd2 Rc8",
 "e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6 cxd4 d6"
],
"Французская защита":[
 "e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7 Bxe7 Qxe7 f4 O-O Nf3 c5",
 "e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3 bxc3 Ne7 Qg4 Qc7 Qxg7 Rg8 Qxh7 cxd4",
 "e4 e6 d4 d5 Nc3 Bb4 e5 c5 a3 Bxc3 bxc3 Ne7 Nf3 Qa5 Bd2 Nbc6 Bd3 c4",
 "e4 e6 d4 d5 Nc3 Nf6 e5 Nfd7 f4 c5 Nf3 Nc6 Be3 cxd4 Nxd4 Bc5 Qd2 O-O O-O-O a6",
 "e4 e6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Nf3 Ngf6 Nxf6 Nxf6 Bd3 c5 Qe2 Be7 Bg5 cxd4",
 "e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 c4",
 "e4 e6 d4 d5 Nd2 c5 exd5 exd5 Ngf3 Nc6",
 "e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7 Bd3 c5 c3 Nc6 Ne2 cxd4 cxd4 f6",
 "e4 e6 d4 d5 Nd2 Nc6 Ngf3 Nf6 e5 Nd7 Nb3 f6 Bb5 Bd6",
 "e4 e6 d4 d5 exd5 exd5 Nf3 Bd6 Bd3 Ne7",
 "e4 e6 d4 d5 exd5 exd5 c4 Nf6 Nc3 Be7 Nf3 O-O Be2 dxc4 Bxc4 Nc6"
],
"Защита Каро-Канн":[
 "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 Nf3 Nd7 h4 h6 Bd3 Bxd3 Qxd3 e6 Bd2 Ngf6 O-O-O Be7",
 "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Nf3 Ngf6 Nxf6 Nxf6 Bd3 Bg4 h3 Bh5 Qe2 e6",
 "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Nxf6 exf6 c3 Bd6 Bd3 O-O Qc2 Re8 Ne2 Nd7",
 "e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5 Be3",
 "e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 Nd7 O-O Ne7 Nbd2 h6 Nh4 Bh7",
 "e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Be7",
 "e4 c6 d4 d5 Nd2 dxe4 Nxe4 Bf5 Ng3 Bg6 Bc4 e6 Nf3 Nd7 O-O Ngf6 Qe2 Bd6",
 "e4 c6 Nc3 d5 Nf3 Bg4 h3 Bxf3 Qxf3 e6 d3 Nf6 g3 Be7 Bg2 Nbd7",
 "e4 c6 d3 d5 Nd2 e5 Ngf3 Nd7 g3 Ngf6 Bg2 Bc5 O-O O-O",
 "e4 c6 c4 d5 exd5 cxd5 cxd5 Nf6 Nc3 Nxd5 Bc4 Nb6 Bb3 Nc6",
 "e4 c6 d4 d5 f3 dxe4 fxe4 e5 Nf3 exd4 Bc4 Nf6 Qxd4 Nxe4"
],
"Защита Пирца":[
 "e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Be2 O-O O-O c6 a4 Nbd7 h3 e5 Be3 Re8",
 "e4 d6 d4 Nf6 Nc3 g6 f4 Bg7 Nf3 O-O Bd3 Na6 O-O c5 d5 Nb4",
 "e4 d6 d4 Nf6 Nc3 g6 Be3 Bg7 Qd2 c6 f3 b5 Bd3 Nbd7 Nge2 e5",
 "e4 d6 d4 Nf6 Nc3 g6 Bc4 Bg7 Qe2 O-O Bg5 c6 Nf3 b5 Bb3 Nbd7",
 "e4 d6 d4 Nf6 Nc3 g6 e5 dxe5 dxe5 Qxd1 Kxd1 Ng4 Bf4 Nc6 Nd5 Ngxe5",
 "e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 h3 O-O Be3 c6 Qd2 b5 Bd3 Nbd7",
 "e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Bg5 O-O Qd2 c6 O-O-O Qa5",
 "e4 d6 d4 Nf6 f3 g6 c4 Bg7 Nc3 O-O Be3 e5 d5 Nh5",
 "e4 d6 d4 Nf6 Nc3 e5 Nf3 Nbd7 Bc4 Be7 O-O c6 a4 O-O Re1 exd4"
],
"Скандинавская защита":[
 "e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5 Bd2 e6 Qe2 Bb4 O-O-O",
 "e4 d5 exd5 Qxd5 Nf3 Nf6 d4 c6 Be2 Bf5",
 "e4 d5 exd5 Qxd5 Nc3 Qa5 d4 c6 Nf3 Nf6 Bc4 Bf5 Bd2 e6 Qe2 Bb4 O-O-O",
 "e4 d5 exd5 Qxd5 Nc3 Qd6 d4 Nf6 Nf3 a6 Be3 Bg4 h3 Bh5 g4 Bg6 Ne5 Nbd7",
 "e4 d5 exd5 Qxd5 Nc3 Qd8 d4 Nf6 Nf3 Bf5 Bd3 Bxd3 Qxd3 e6 Bd2 Be7 O-O-O c6",
 "e4 d5 exd5 Nf6 d4 Nxd5 Nf3 g6 Be2 Bg7 O-O O-O c4 Nb6 Nc3 Nc6",
 "e4 d5 exd5 Nf6 c4 c6 dxc6 Nxc6 Nc3 e5 Nf3 e4 Ng5 Bf5",
 "e4 d5 exd5 Qxd5 Nc3 Qa5 Bc4 Nf6 d3 c6 Nf3 Bg4 h3 Bxf3 Qxf3 e6"
],
"Русская партия (Петров)":[
 "e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Be7 O-O Nc6 Re1 Bg4 c4 Nf6",
 "e4 e5 Nf3 Nf6 d4 Nxe4 Bd3 d5 Nxe5 Nd7 Nxd7 Bxd7",
 "e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 Nc3 Nxc3 dxc3 Be7 Be3 O-O Qd2 Nd7 O-O-O Re8",
 "e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d3 Nf6 d4 d5 Bd3 Bd6 O-O O-O c4 c6 Nc3 Bg4",
 "e4 e5 Nf3 Nf6 Nc3 Nc6 Bb5 Bb4 O-O O-O d3 Bxc3 bxc3 d6 Bg5 Ne7",
 "e4 e5 Nf3 Nf6 d4 Nxe4 Bd3 d5 Nxe5 Nd7 Nxd7 Bxd7 O-O Bd6 c4 c6 Nc3 Nxc3 bxc3 dxc4 Bxc4 O-O",
 "e4 e5 Nf3 Nf6 Nxe5 Nc6 Nxc6 dxc6 d3 Bc5 Be2 Bf5 O-O Qd7",
 "e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 Qe2 Qe7 d3 Nf6 Bg5 Qxe2 Bxe2 Be7"
],
"Берлинская защита":[
 "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8 Kxd8 Nc3 Ke8 h3 h5 Bf4 Be7 Rad1 Be6",
 "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8 Kxd8 Nc3 Ke8 h3 Bd7 b3 h6 Bb2 c5",
 "e4 e5 Nf3 Nc6 Bb5 Nf6 d3 Bc5 Bxc6 dxc6 Nbd2 Nd7 Nc4 f6 d4 exd4 Nxd4 Bxd4 Qxd4 Qe7",
 "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 Re1 Nd6 Nxe5 Be7 Bf1 Nxe5 Rxe5 O-O d4 Bf6 Re1 Re8 c3 Rxe1",
 "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 Bxc6 dxc6 dxe5 Nf5 Qxd8 Kxd8 h3 Ke8 Nc3 h5 Ne4 Be7 Rd1 Be6",
 "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Bc5 Nxe5 Nxe5 d4 Bd6 f4 Nc6 e5 Bb4 exf6 Qxf6",
 "e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6 dxe5 Nxb5 a4 Nbd4 Nxd4 Nxd4 Qxd4 d6 exd6 Qxd6"
],
"Ферзевый гамбит: отказанный":[
 "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 Ne4 Bxe7 Qxe7 Rc1 c6 Qc2 Nxc3 Qxc3 dxc4 Bxc4 Nd7",
 "d4 d5 Nf3 Nf6 c4 e6 Nc3 Be7 Bf4 O-O e3 c5",
 "d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 Ne4 Bxe7 Qxe7 cxd5 Nxc3 bxc3 exd5 Qb3 Rd8",
 "d4 d5 c4 e6 Nc3 Nf6 Bg5 Nbd7 e3 Be7 Nf3 O-O Rc1 c6 Qc2 Re8 Bd3 dxc4 Bxc4 Nd5",
 "d4 d5 c4 e6 Nc3 Nf6 cxd5 exd5 Bg5 c6 e3 Be7 Bd3 Nbd7 Qc2 O-O Nf3 Re8",
 "d4 d5 c4 e6 Nc3 c5 cxd5 exd5 Nf3 Nc6 g3 Nf6 Bg2 Be7 O-O O-O Bg5 c4",
 "d4 d5 c4 e6 Nf3 Be7 g3 Nf6 Bg2 O-O O-O dxc4 Qc2 a6 Qxc4 b5 Qc2 Bb7",
 "d4 d5 c4 e6 Nc3 Nf6 Nf3 Bb4 cxd5 exd5 Bg5 h6 Bh4 c5 e3 Nc6"
],
"Ферзевый гамбит: принятый":[
 "d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6 a4 Nc6 Qe2 cxd4 Rd1 Be7 exd4 O-O Nc3 Nd5",
 "d4 d5 c4 dxc4 Nf3 a6 e3 Nf6 Bxc4 e6 O-O c5 Qe2 b5 Bb3 Nc6 Rd1 Qc7",
 "d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6 Bb3 cxd4 exd4 Nc6 Nc3 Be7 Re1 O-O Bg5 b5",
 "d4 d5 c4 dxc4 Nf3 Nf6 Nc3 a6 e4 b5 e5 Nd5 a4 Nxc3 bxc3 Bb7 axb5 axb5 Rxa8 Bxa8",
 "d4 d5 c4 dxc4 e3 e5 Bxc4 exd4 exd4 Nf6 Nf3 Bd6 O-O O-O Nc3 Nc6",
 "d4 d5 c4 dxc4 Nf3 Nf6 e3 Bg4 Bxc4 e6 h3 Bh5 Nc3 Nbd7 Qb3 Bxf3 gxf3 Rb8",
 "d4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 a6 O-O c5 Qe2 b5 Bb3 Nc6 Rd1 Qc7 Nc3 Bb7"
],
"Славянская защита":[
 "d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6 Bxc4 Bb4 O-O Nbd7 Qe2 Bg6 e4 O-O",
 "d4 d5 c4 c6 Nc3 Nf6 e3 e6 Nf3 Nbd7",
 "d4 d5 c4 c6 cxd5 cxd5 Nc3 Nf6 Bf4 Nc6 e3 Bf5",
 "d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 e3 Nbd7 Bd3 dxc4 Bxc4 b5 Bd3 a6 e4 c5",
 "d4 d5 c4 c6 Nf3 Nf6 Nc3 e6 Bg5 h6 Bxf6 Qxf6 e3 Nd7 Qd2 dxc4 Bxc4 g6",
 "d4 d5 c4 c6 Nf3 Nf6 e3 Bf5 Nc3 e6 Nh4 Bg6 Nxg6 hxg6 Bd2 Nbd7 Be2 Bd6 cxd5 exd5",
 "d4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 e3 b5 a4 b4 Na2 e6 Bxc4 Nbd7 O-O Be7 Qe2 O-O",
 "d4 d5 c4 c6 e3 Nf6 Nc3 e6 Nf3 Nbd7 Qc2 Bd6 Be2 O-O O-O dxc4 Bxc4 b5 Bd3 Bb7"
],
"Староиндийская защита":[
 "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Nc6 d5 Ne7 Ne1 Nd7 Be3 f5 f3 f4 Bf2 g5",
 "d4 Nf6 c4 g6 Nf3 Bg7 g3 O-O Bg2 d6 O-O Nbd7",
 "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 e5",
 "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O Na6 Be3 Ng4 Bg5 Qe8 dxe5 dxe5 Nd5 Nf6",
 "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O exd4 Nxd4 Re8 f3 Nc6 Be3 Nxd4 Bxd4 Be6",
 "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 c5 d5 e6 O-O exd5 cxd5 Re8",
 "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3 O-O Be3 Nc6 Nge2 a6 Qd2 Rb8 h4 h5 Nc1 e5 d5 Nd4",
 "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O h3 e5 d5 a5 Bg5 h6 Bh4 Na6 Bd3 Nc5",
 "d4 Nf6 c4 g6 g3 Bg7 Bg2 O-O Nc3 d6 Nf3 Nbd7 O-O e5 e4 c6 h3 Qb6",
 "d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 Nbd7 O-O e5 Re1 c6 Bf1 Re8"
],
"Защита Нимцовича":[
 "d4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5 O-O Nc6 a3 Bxc3 bxc3 dxc4 Bxc4 Qc7 Bd3 e5 Qc2 Re8",
 "d4 Nf6 c4 e6 Nc3 Bb4 Qc2 O-O a3 Bxc3 Qxc3 b6",
 "d4 Nf6 c4 e6 Nc3 Bb4 e3 b6 Bd3 Bb7 Nf3 Ne4 O-O Bxc3 bxc3 f5 Qc2 O-O",
 "d4 Nf6 c4 e6 Nc3 Bb4 Nf3 c5 e3 Nc6 Bd3 Bxc3 bxc3 d6 e4 e5 O-O O-O",
 "d4 Nf6 c4 e6 Nc3 Bb4 Qc2 d5 a3 Bxc3 Qxc3 Ne4 Qc2 dxc4 Qxc4 O-O",
 "d4 Nf6 c4 e6 Nc3 Bb4 f3 d5 a3 Bxc3 bxc3 c5 cxd5 exd5 e3 O-O Bd3 b6",
 "d4 Nf6 c4 e6 Nc3 Bb4 Bg5 h6 Bh4 c5 d5 d6 e3 Bxc3 bxc3 exd5 cxd5 Qa5",
 "d4 Nf6 c4 e6 Nc3 Bb4 Nf3 O-O Bg5 c5 e3 cxd4 exd4 h6 Bh4 d5 Rc1 dxc4",
 "d4 Nf6 c4 e6 Nf3 b6 g3 Ba6 b3 Bb4",
 "d4 Nf6 c4 e6 Nc3 Bb4 a3 Bxc3 bxc3 c5 e3 b6 Bd3 Bb7 f3 Nc6 Ne2 O-O e4 Ne8"
],
"Защита Грюнфельда":[
 "d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5 Be3 Qa5 Qd2 O-O Rc1 cxd4 cxd4 Qxd2 Kxd2 Rd8",
 "d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Nf3 c5 Rb1 O-O Be2 cxd4 cxd4 Qa5 Bd2 Qxa2 O-O Bg4",
 "d4 Nf6 c4 g6 Nc3 d5 Nf3 Bg7 Qb3 dxc4 Qxc4 O-O e4 Bg4 Be3 Nfd7 Qb3 Nb6",
 "d4 Nf6 c4 g6 Nc3 d5 Bf4 Bg7 e3 O-O Rc1 c5 dxc5 Ne4 Nxe4 dxe4 Qxd8 Rxd8",
 "d4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7 Bc4 c5 Ne2 Nc6 Be3 O-O O-O Na5 Bd3 b6 Qd2 e5",
 "d4 Nf6 c4 g6 Nc3 d5 Qb3 dxc4 Qxc4 Bg7 e4 O-O Be3 Nfd7 Qb3 Nb6 Nf3 Nc6",
 "d4 Nf6 c4 g6 Nc3 d5 e3 Bg7 Nf3 O-O Qb3 c6 Bd2 Nbd7 cxd5 cxd5 Rc1 e6",
 "d4 Nf6 c4 g6 f3 d5 cxd5 Nxd5 e4 Nb6 Nc3 Bg7 Be3 O-O Qd2 e5 d5 c6"
]
};
/* доп. ветки: частые отклонения соперника */
OPX["Испанская партия (Руй Лопес)"].push(
 "e4 e5 Nf3 Nc6 Bb5 Bc5 c3 Nf6 O-O O-O d4 Bb6",
 "e4 e5 Nf3 Nc6 Bb5 d6 d4 Bd7 Nc3 Nf6 O-O Be7 Re1",
 "e4 e5 Nf3 Nc6 Bb5 f5 Nc3 fxe4 Nxe4 d5 Nxe5 dxe4 Nxc6 Qg5 Qe2 Nf6 f4",
 "e4 e5 Nf3 Nc6 Bb5 g6 c3 a6 Ba4 d6 d4 Bd7",
 "e4 e5 Nf3 Nc6 Bb5 Nd4 Nxd4 exd4 O-O c6 Bc4 Nf6 Re1 d6",
 "e4 e5 Nf3 Nc6 Bb5 Nge7 O-O g6 c3 Bg7 d4 exd4 cxd4",
 "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Bc5 c3 b5 Bb3 d6 d4 Bb6",
 "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 b5 Bb3 Na5 O-O d6 d4 Nxb3 axb3 f6");
OPX["Лондонская система"].push(
 "d4 d5 Bf4 Bf5 e3 e6 c4 c6 Nc3",
 "d4 d5 Bf4 Nc6 e3 Bf5 Nf3 e6 c4",
 "d4 d5 Bf4 e6 e3 Bd6 Bg3 Nf6 Nf3 O-O Bd3 c5 c3",
 "d4 Nf6 Bf4 d6 Nf3 g6 e3 Bg7 h3 O-O Be2",
 "d4 d6 Nf3 g6 Bf4 Bg7 e3 Nd7 h3",
 "d4 c5 e3 cxd4 exd4 d5 Nf3 Nc6 c3 Bf5 Bd3",
 "d4 f5 Bf4 Nf6 e3 e6 Nf3 d5 Bd3",
 "d4 e6 Bf4 f5 e3 Nf6 Nf3 Be7 h3");
OPX["Сицилианская: Дракон"].push(
 "e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 Be3 Nf6",
 "e4 c5 c3 Nf6 e5 Nd5 d4 cxd4 Nf3 Nc6",
 "e4 c5 d4 cxd4 c3 Nf6 e5 Nd5",
 "e4 c5 Bc4 d6 Nf3 Nf6 d3 g6 O-O Bg7",
 "e4 c5 f4 g6 Nf3 Bg7 Bc4 Nc6 d3 e6",
 "e4 c5 Nf3 d6 Bb5 Bd7 Bxd7 Qxd7 O-O Nc6 c3 Nf6",
 "e4 c5 Nf3 d6 c3 Nf6 Be2 g6 O-O Bg7",
 "e4 c5 Nf3 d6 Bc4 Nf6 d3 g6",
 "e4 c5 Nf3 d6 d4 cxd4 Qxd4 Nc6 Bb5 Bd7");
OPX["Защита Каро-Канн"].push(
 "e4 c6 Nf3 d5 Nc3 Bg4 h3 Bxf3 Qxf3 e6",
 "e4 c6 d4 d5 e5 Bf5 Nc3 e6 g4 Bg6 Nge2 c5",
 "e4 c6 d4 d5 exd5 cxd5 c4 Nf6 Nc3 e6 Nf3 Be7",
 "e4 c6 d4 d5 f3 e6 Nc3 Bb4",
 "e4 c6 c4 d5 exd5 cxd5 cxd5 Nf6 Nc3 Nxd5",
 "e4 c6 d3 d5 Nd2 e5 Ngf3 Bd6 g3 Nf6",
 "e4 c6 d4 d5 Nd2 dxe4 Nxe4 Bf5 Ng3 Bg6 Bc4 e6",
 "e4 c6 Bc4 d5 exd5 cxd5 Bb3 Nf6",
 "e4 c6 f4 d5 e5 Bf5 Nf3 e6 Be2 c5");
/* этап 3: ветки для новых дебютов — частые отклонения соперника */
const addX=(n,a)=>{(OPX[n]=OPX[n]||[]).push(...a)};
addX("Алиен-гамбит (против Каро-Канн)",[
 "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Ng5 Bf5 Bc4 e6 Qe2 Nd5",
 "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Ng5 e6 Bd3 h6 N5f3 c5",
 "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Ng5 Ngf6 Bd3 e6 N1f3 h6 Nxe6",
 "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3",
 "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Nxf6+ exf6 c3 Bd6 Bd3 O-O Qc2 Re8+"]);
addX("Гамбит Эванса",[
 "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O Nge7 Ng5 O-O Qh5 Ng6",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O d6 cxd4 Bb6",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O Bb6 cxd4 d6 Nc3 Na5",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Bc5 d4 exd4 cxd4 Bb4+ Bd2 Bxd2+ Nbxd2 d5",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Be7 d4 Na5 Be2 exd4 Qxd4 Nf6",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bb6 a4 a6 Nc3 Nf6 Nd5 Nxd5 Bxd5 O-O",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 d6 Qb3 Qd7 dxe5 Bb6 O-O Nge7",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 O-O d6 d4 Bb6 Ba3 Nf6 Nbd2"]);
addX("Датский гамбит",[
 "e4 e5 d4 exd4 c3 d5 exd5 Qxd5 cxd4 Nc6 Nf3 Bg4 Be2 Bb4+ Nc3",
 "e4 e5 d4 exd4 c3 dxc3 Bc4 d6 Nxc3 Nf6 Nf3 Be7 O-O O-O Qb3",
 "e4 e5 d4 exd4 c3 dxc3 Bc4 Nf6 e5 d5 Bb5+ Nc6 Nxc3",
 "e4 e5 d4 exd4 c3 dxc3 Bc4 cxb2 Bxb2 Nf6 Nc3 Bb4 Nge2 d5",
 "e4 e5 d4 exd4 c3 dxc3 Bc4 cxb2 Bxb2 Bb4+ Nc3 Nf6 Nge2 Nxe4 Qd4",
 "e4 e5 d4 exd4 Nf3 Nc6 Bc4 Nf6 O-O Nxe4 Re1 d5 Bxd5 Qxd5 Nc3 Qa5"]);
addX("Сицилианская: атака 6.Bg5",[
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 Nbd7 Bc4 Qb6 Bxf6 Nxf6 Nde2 e6 O-O",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 Nc6 Bxf6 gxf6 Nb3 Be6 Qd2 Rc8 O-O-O",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Qb6 Qd2 Qxb2 Rb1 Qa3 e5 h6 Bh4 dxe5 fxe5 Nfd7 Ne4",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 h6 Bh4 Qc7 O-O-O Nbd7 g4",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Nbd7 Qf3 Qc7 O-O-O b5 Bxf6 Nxf6 g4 Bb7 Bg2",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O Qd2 Nc6 Bc4 Bd7 O-O-O Rc8 Bb3 Ne5 h4 h5 Bg5 Rc5 f4 Nc4 Bxc4 Rxc4 Kb1",
 "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 d6 Bg5 e6 Qd2 a6 O-O-O Bd7 f4 b5 Bxf6 gxf6 Nxc6 Bxc6",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6 Be3 a6 f3 b5 g4 h6 Qd2 Nbd7"]);
addX("Защита Филидора",[
 "e4 e5 Nf3 d6 Bc4 Be7 d4 exd4 Nxd4 Nf6 Nc3 O-O O-O Nc6",
 "e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7 Be2 O-O O-O c5 Nb3 Nc6",
 "e4 e5 Nf3 d6 d4 Nf6 dxe5 Nxe4 Qd5 Nc5 Bg5 Be7 Bxe7 Qxe7 Nc3 c6 Qd4",
 "e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 g3 exd4 Nxd4 Be7 Bg2 O-O O-O c6",
 "e4 e5 Nf3 d6 Nc3 Nf6 d4 Nbd7 Bc4 Be7 O-O O-O",
 "e4 e5 Nf3 d6 Bb5+ c6 Ba4 Nf6 Nc3 Be7 O-O O-O d4 Nbd7",
 "e4 e5 Nf3 d6 d4 Nd7 Bc4 c6 Nc3 Be7 O-O Ngf6"]);
addX("Защита Алёхина",[
 "e4 Nf6 e5 Nd5 c4 Nb6 d4 d6 exd6 cxd6 Nc3 g6 Be3 Bg7 Nf3 O-O",
 "e4 Nf6 e5 Nd5 d4 d6 c4 Nb6 f4 dxe5 fxe5 Nc6 Be3 Bf5 Nc3 e6 Nf3 Bg4",
 "e4 Nf6 e5 Nd5 d4 d6 Nf3 dxe5 Nxe5 c6 Be2 Nd7 Nxd7 Bxd7 O-O g6 c4 Nb6 Nc3 Bg7",
 "e4 Nf6 Nc3 d5 e5 Nfd7 d4 e6 f4 c5 Nf3 Nc6 Be3 cxd4 Nxd4 Bc5",
 "e4 Nf6 e5 Nd5 Nc3 Nxc3 dxc3 d6 Nf3 g6 Bf4 Bg7 Qd2 O-O",
 "e4 Nf6 e5 Nd5 d4 d6 Bc4 Nb6 Bb3 dxe5 Nf3 Nc6 dxe5 Bg4 Qd3"]);
addX("Голландская защита",[
 "d4 f5 Nf3 Nf6 g3 e6 Bg2 d5 O-O Bd6 c4 c6 Nc3 O-O",
 "d4 f5 c4 Nf6 g3 e6 Bg2 Be7 Nc3 O-O Nf3 d6 O-O Qe8",
 "d4 f5 Bg5 Nf6 Bxf6 exf6 e3 d5 Nf3 Bd6 c4 c6 Nc3 O-O",
 "d4 f5 Nc3 Nf6 Bg5 e6 e4 fxe4 Nxe4 Be7 Bxf6 Bxf6 Nf3 O-O",
 "d4 f5 Nf3 Nf6 Bg5 e6 e3 Be7 Bd3 b6 O-O Bb7 Nbd2 O-O",
 "c4 f5 g3 Nf6 Bg2 e6 Nf3 Be7 O-O O-O d4 d6",
 "Nf3 f5 d4 Nf6 g3 e6 Bg2 Be7 O-O O-O c4 d6"]);
addX("Сицилианская: Свешников",[
 "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5 Bxf6 gxf6 Nd5 f5 Bd3 Be6 c4",
 "e4 c5 Nf3 Nc6 Bb5 g6 Bxc6 dxc6 d3 Bg7 h3 Nf6 Nc3 O-O",
 "e4 c5 Nf3 Nc6 Bb5 e6 O-O Nge7 Re1 a6 Bf1 d5 exd5 exd5 d4 cxd4",
 "e4 c5 Nf3 Nc6 c3 Nf6 e5 Nd5 d4 cxd4 cxd4 d6 Bc4 Nb6 Bb5 dxe5 Nxe5 Bd7",
 "e4 c5 Nf3 Nc6 Nc3 e5 Bc4 Be7 d3 d6 O-O Nf6",
 "e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 Be3 Nf6",
 "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5 Nd5 Be7 Bxf6 Bxf6 c3 O-O"]);
/* этап 3б: ветки глубже — длинные главные линии и новые отклонения */
addX("Алиен-гамбит (против Каро-Канн)",[
 "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6 Nf3 Nd7 h5 Bh7 Bd3 Bxd3 Qxd3 e6 Bf4 Ngf6 O-O-O Be7 Kb1 O-O Ne4 Nxe4 Qxe4 Nf6 Qd3 c5",
 "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Ng5 Ngf6 Bd3 e6 N1f3 h6 Nxe6 Qe7 O-O fxe6 Bg6+ Kd8 Bf4 Qb4 Qe2 Nd5",
 "e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Ng5 Bf5 Bc4 e6 Qe2 Nbd7 Nxf7 Kxf7 Qxe6+ Kg6"]);
addX("Гамбит Эванса",[
 "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O Nf6 e5 d5 exf6 dxc4 Re1+ Be6 Ng5 Qd5",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O d6 cxd4 Bb6 Nc3 Bg4 Qb3 Qd7 Nd5 Bxf3 gxf3 Nce7",
 "e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O d6 cxd4 Bb6 Nc3 Na5 Bg5 f6 Bf4 Nxc4"]);
addX("Датский гамбит",[
 "e4 e5 d4 exd4 c3 Nf6 e5 Qe7 Qe2 Nd5 cxd4 d6 Nf3 Nc6",
 "e4 e5 d4 exd4 c3 dxc3 Bc4 cxb2 Bxb2 d5 Bxd5 Nf6 Bxf7+ Kxf7 Qxd8 Bb4+ Qd2 Bxd2+ Nxd2 Re8 Ngf3 Nc6 O-O-O Bg4",
 "e4 e5 d4 exd4 c3 dxc3 Nxc3 Nc6 Nf3 d6 Bc4 Be6 Bxe6 fxe6 Qb3 Qd7 Ng5 Nf6"]);
addX("Сицилианская: атака 6.Bg5",[
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Be7 Qf3 Qc7 O-O-O Nbd7 g4 b5 Bxf6 Nxf6 g5 Nd7 f5 Ne5",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 Qb6 Qd2 Qxb2 Rb1 Qa3 e5 h6 Bh4 dxe5 fxe5 Nfd7 Ne4 Qxa2",
 "e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Bg5 e6 f4 h6 Bh4 Qb6 a3 Nc6 Nb3 Be7 Qf3 Bd7 O-O-O"]);
addX("Защита Филидора",[
 "e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7 O-O O-O Qe2 c6 a4 exd4 Nxd4 Nc5 Re1 a5",
 "e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7 O-O O-O a4 c6 Re1 a6 Ba2 b5 axb5 axb5",
 "e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7 Be2 O-O O-O Re8 f4 Bf8 Bf3 c6 Re1 Nbd7"]);
addX("Защита Алёхина",[
 "e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4 Be2 e6 O-O Be7 h3 Bh5 c4 Nb6 Nc3 O-O Be3 d5 c5 Nc8 b4 b6",
 "e4 Nf6 e5 Nd5 d4 d6 Nf3 dxe5 Nxe5 Nd7 Nxd7 Bxd7 Be2 e6 O-O Bd6 c4 Nb6 Nc3 O-O",
 "e4 Nf6 e5 Nd5 d4 d6 c4 Nb6 exd6 exd6 Nc3 Be7 Be2 O-O Bf3 Bf5 Nge2 Nc6"]);
addX("Голландская защита",[
 "d4 f5 g3 Nf6 Bg2 e6 Nf3 Be7 O-O O-O c4 d6 Nc3 Qe8 Re1 Qh5 e4 fxe4 Nxe4 Nxe4 Rxe4 Nc6",
 "d4 f5 Nf3 Nf6 g3 e6 Bg2 d5 O-O Bd6 c4 c6 Nc3 O-O Qc2 Qe8 Bg5 Qh5 e3 Nbd7 Bxf6 Nxf6",
 "d4 f5 g3 Nf6 Bg2 g6 Nf3 Bg7 O-O O-O c4 d6 Nc3 Qe8 d5 Na6 Rb1 Bd7"]);
addX("Сицилианская: Свешников",[
 "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5 Nd5 Be7 Bxf6 Bxf6 c3 O-O Nc2 Bg5 a4 bxa4 Rxa4 a5 Bd3 Be6",
 "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5 Ndb5 d6 Bg5 a6 Na3 b5 Bxf6 gxf6 Nd5 f5 Bd3 Be6 c4 Rg8 O-O Rg4"]);
const P4=/Испанская|Лондонская|Каро|Дракон/;
const opPosKey=f=>f.split(' ').slice(0,3).join(' '),opMaps=new Map();
const sn=s=>s.replace(/[+#]/g,'');
function opMap(o){ // позиция → ход дебюта (первая встреченная ветка, главная линия — первой); m.all — все ходы всех веток
  let m=opMaps.get(o);if(m)return m;m=new Map();m.all=new Map();
  for(const l of [o.l,...(OPX[o.n]||[]).map(s=>s.split(' '))]){const c=new Chess();
    for(const san of l){const k=opPosKey(c.fen()),mv=c.move(san,{sloppy:true});if(!mv)break;const s=sn(mv.san);
      if(!m.has(k))m.set(k,s);let a=m.all.get(k);if(!a)m.all.set(k,a=new Set());a.add(s)}}
  opMaps.set(o,m);return m;
}
function opTrack(o,h){ // h — сыгранные ходы (SAN без +/#). dev — индекс первого хода вне всех веток (или -1), exp — ход дебюта вместо него, next — следующий ход линии, done — линия/ветка закончилась
  const m=opMap(o),c=new Chess();
  for(let j=0;j<h.length;j++){
    const k=opPosKey(c.fen()),s=m.all.get(k);
    if(!s)return{dev:-1,exp:null,next:null,done:true}; // теория кончилась, дальше свободная игра
    const mv=c.move(h[j],{sloppy:true});
    if(!mv||!s.has(sn(mv.san)))return{dev:j,exp:m.get(k)||null,next:null,done:false};
  }
  const nx=m.get(opPosKey(c.fen()))||null;return{dev:-1,exp:null,next:nx,done:!nx};
}
const bookMain=bookMove;
bookMove=function(s,i){
  const a=bookMain(s,i);if(a)return a;
  const o=lineFor(s),ch=new Chess(G.fen[i]);if(ch.turn()!=s)return null;
  if(o){const san=opMap(o).get(opPosKey(G.fen[i]));if(san){const m=ch.move(san,{sloppy:true});if(m)return m}}
  // линия выбранного дебюта кончилась или соперник свернул: бот-соперник продолжает по общей теории (база Lichess + все дебюты списка)
  return window.THEORY?THEORY.pick(s,i):null;
};
/* ---- названный ход горит голубым ---- */
let _gf='',_go=false;
const gameOver=fen=>{if(fen!==_gf){_gf=fen;_go=new Chess(fen).game_over()}return _go};   // кэш: позиция не меняется между тиками
const chLite=fen=>({turn:()=>fen.split(' ')[1],game_over:()=>gameOver(fen)});
const _sanC={};const sanC=(fen,u)=>{const k=fen+u;return _sanC[k]||(_sanC[k]=san1(fen,u))};
let stab={f:'',u:'',c:'',cs:0}; // удерживаем главный ход, чтобы стрелка не прыгала между почти равными вариантами
function target(){
  if(!G||!G.play||!hint||PS.promo||G.resign||!sideOk())return null;
  const fen=G.fen[G.i],ch=chLite(fen);if(ch.game_over())return null;
  const om=bookMove(ch.turn(),G.i),x=G.R[G.i]&&G.R[G.i].l&&G.R[G.i].l[0];
  if(om){const u=om.from+om.to+(om.promotion||'');return{u,book:true,dl:300}} // теория: сразу «✓ ходи»
  if(!x)return null;
  const l=G.R[G.i].l;
  if(stab.f!==fen){stab={f:fen,u:x.pv[0],c:'',cs:0}}
  else if(x.pv[0]!==stab.u){
    if(!l.find(y=>y.pv[0]===stab.u)){stab.u=x.pv[0];stab.c=''}
    else if(stab.c!==x.pv[0]){stab.c=x.pv[0];stab.cs=Date.now()}
    else if(Date.now()-stab.cs>600){stab.u=x.pv[0];stab.c=''}
  }else stab.c='';
  const hx=l.find(y=>y.pv[0]===stab.u)||x;
  return{u:hx.pv[0],dl:x.dl,plan:!!hx.fromPlan};
}
const shown=t=>t&&(!PC.hide||Date.now()-G.hT0>=t.dl);
const hintBase=hintParts;
const BLUE='#38c6f4',GOLD='#c9a24b';
function planLine(t,mine){ // продолжение главного хода: {u — следующий наш ход (uci), san — до 3 наших ходов}
  const P=G.pl,k=P?(G.i-P.s)/2:-1;let seq=null;
  if(P&&k>=0&&k%1===0&&P.ours[k]===t.u){seq=[];for(let j=k;j<P.ours.length&&j<k+4;j++){seq.push(P.ours[j]);if(!P.opp[j])break;seq.push(P.opp[j])}}
  else if(mine&&mine.pv)seq=mine.pv.slice(0,7);
  if(!seq||seq.length<3)return null;
  const c=new Chess(G.fen[G.i]),san=[],us=[];let u=null;
  for(let j=0;j<seq.length;j++){const m=tryMv(c,seq[j]);if(!m)break;if(j&&j%2===0){const uu=m.from+m.to+(m.promotion||'');san.push(m.san);us.push(uu);if(!u)u=uu}}
  return u?{u,san,us}:null;
}
const GREEN='#6fd05a';
function planArrow(u){ // следующий ход по плану: зелёная, чуть тоньше главной и прозрачнее
  const [x1,y1]=xy(u.slice(0,2)),[x2,y2]=xy(u.slice(2,4)),a=[x1*10+5,y1*10+5],b=[x2*10+5,y2*10+5],dx=b[0]-a[0],dy=b[1]-a[1],L=Math.hypot(dx,dy)||1,ux=dx/L,uy=dy/L,e=[b[0]-ux*2.6,b[1]-uy*2.6];
  return `<g opacity=".82"><line x1="${a[0]}" y1="${a[1]}" x2="${e[0]}" y2="${e[1]}" stroke="${GREEN}" stroke-width="1.5" stroke-linecap="round"/><polygon points="${b[0]},${b[1]} ${e[0]-uy*1.9},${e[1]+ux*1.9} ${e[0]+uy*1.9},${e[1]-ux*1.9}" fill="${GREEN}"/></g>`;
}
function mainArrow(u){ // главный ход: толще и ярче всего остального
  const [x1,y1]=xy(u.slice(0,2)),[x2,y2]=xy(u.slice(2,4)),a=[x1*10+5,y1*10+5],b=[x2*10+5,y2*10+5],dx=b[0]-a[0],dy=b[1]-a[1],L=Math.hypot(dx,dy)||1,ux=dx/L,uy=dy/L,e=[b[0]-ux*3.4,b[1]-uy*3.4];
  return `<g class="main"><line x1="${a[0]}" y1="${a[1]}" x2="${e[0]}" y2="${e[1]}" stroke="${BLUE}" stroke-width="2.6" stroke-linecap="round" opacity=".95"/><polygon points="${b[0]},${b[1]} ${e[0]-uy*2.7},${e[1]+ux*2.7} ${e[0]+uy*2.7},${e[1]-ux*2.7}" fill="${BLUE}" opacity=".95"/></g>`;
}

/* подпись на клетке, куда идёт ход (проценты людей, оценка, план): у края клетки, дальнего от стрелки */
function chipSvg(u,txt,bg,fg,ln){
  const [x1,y1]=xy(u.slice(0,2)),[x2,y2]=xy(u.slice(2,4)),sx=x2<x1?-1:1,sy=y2<y1?-1:1,w=Math.max(6.4,txt.length*1.85+2.6),h=3.8,
    cx0=x2*10+5+sx*Math.max(0,5-w/2-.3),cx=Math.min(80-w/2,Math.max(w/2,cx0)),cy=y2*10+5+sy*(5-h/2-.2); // cx не выходит за доску
  return `<g pointer-events="none"><rect x="${cx-w/2}" y="${cy-h/2}" width="${w}" height="${h}" rx="1.9" fill="${bg}" stroke="${ln||'#ffffff55'}" stroke-width=".3"/><text x="${cx}" y="${cy+.15}" text-anchor="middle" dominant-baseline="central" font-family="system-ui,sans-serif" font-size="2.9" font-weight="700" fill="${fg}">${esc(txt)}</text></g>`;
}
function thinArrow(u,col){
  const [x1,y1]=xy(u.slice(0,2)),[x2,y2]=xy(u.slice(2,4)),a=[x1*10+5,y1*10+5],b=[x2*10+5,y2*10+5],dx=b[0]-a[0],dy=b[1]-a[1],L=Math.hypot(dx,dy)||1,ux=dx/L,uy=dy/L,e=[b[0]-ux*2.4,b[1]-uy*2.4];
  return `<g opacity=".6"><line x1="${a[0]}" y1="${a[1]}" x2="${e[0]}" y2="${e[1]}" stroke="${col}" stroke-width="1.4" stroke-linecap="round"/><polygon points="${b[0]},${b[1]} ${e[0]-uy*1.7},${e[1]+ux*1.7} ${e[0]+uy*1.7},${e[1]-ux*1.7}" fill="${col}"/></g>`;
}
const chipTxt=x=>!x?'':x.mp!=null?(x.mp*100<1?'<1%':Math.round(x.mp*100)+'%'):fmt(x.sc); // % людей (Maia) или оценка (Stockfish)
const pctBadge=x=>{if(!x||x.mp==null)return '';const v=x.mp*100;
  return `<span class="pct"><i><u style="width:${Math.min(100,Math.max(2,v))}%"></u></i>${v<1?'&lt;1':Math.round(v)}% людей</span>`};
const pills=x=>!x?'':(x.fromPlan?'<span class="pill pp">🎯 план</span>':'')+(x.idea?'<span class="pill pi">📖 идея</span>':'')+(x.simp?'<span class="pill ps">⚖ размен</span>':'');
hintParts=function(){ // главный ход крупно, под ним 1–2 запасных, план и легенда
  if(!hint||!sideOk()||G.resign||new Chess(G.fen[G.i]).game_over())return hintBase();
  const t=target(),fen=G.fen[G.i],r=G.R[G.i];
  const crit=r&&G.crit===fen?'<div class="crit">⚠ Критический момент (нужна точность)</div>':'';
  if(!t)return{ar:'',L:`<span id="hph" style="color:var(--m)">${G.phase||'Движок думает…'}</span>`};
  if(!shown(t))return{ar:'',L:crit+'<div class="wait"><span>Ход появится после таймера</span><span id="hcnt"></span><button data-skip="1">Показать сразу</button></div><div class="pg"><div id="hpg"></div></div>'};
  const l=(r&&r.l)||[],mine=l.find(x=>x.pv[0]===t.u),sf=PC.eng!='sf'?l.find(x=>x.best):null,two=!t.book&&!!sf&&sf.pv[0]!==t.u;
  const sq=q=>{const [x,y]=xy(q);return `<rect x="${x*10+.5}" y="${y*10+.5}" width="9" height="9" rx="1.6" fill="${BLUE}" fill-opacity=".32" stroke="${BLUE}" stroke-opacity=".75" stroke-width=".6"/>`};
  const row=(cls,tag,col,u,x,extra)=>`<div class="hr ${cls}"><b style="background:${col}">${tag}</b><span class="mv">${san1(fen,u)}</span>${extra}${pills(x)}${pctBadge(x)}</div>`;
  let L=crit+row('main',t.book?'Дебют':PC.eng!='sf'?'Maia':'Ход',BLUE,t.u,mine,sf&&!two?'<span class="pill">лучший SF</span>':'');
  const alts=t.book?[]:l.filter(x=>x.pv[0]!==t.u).sort((a,b)=>(b===sf)-(a===sf)).slice(0,1);
  for(const x of alts)L+=row('alt',x===sf&&two?'SF '+fmt(x.sc):fmt(x.sc),x===sf&&two?GOLD:'#bbb9b4',x.pv[0],x,'');
  const p=t.book?null:planLine(t,mine); // в теории план и легенда не нужны
  if(p)L+=`<div class="plan">🎯 План далее: ${p.san.join(' → ')}</div>`;
  if(!t.book)L+=`<div class="leg"><span style="color:${BLUE}">● Главный ход</span>${p?`<span style="color:${BLUE};opacity:.7">┄ План далее</span>`:''}${two?`<span style="color:${GOLD}">● Лучший SF</span>`:''}${mine&&mine.mp!=null?'<span style="color:#ffb347">% — так ходят люди</span>':''}</div>`;
  const PCT=['#3b2606','#ffb347','#ff9f2e'],PLN=['#0d2a35','#a8dff2',BLUE];let cs='',ths='';
  if(alts[0]&&!two)ths+=thinArrow(alts[0].pv[0],'#e4e2dc'); // запасной ход: тонкая бледная стрелка (если есть золотая SF, она и есть запасной)
  if(!t.book&&mine&&chipTxt(mine))cs+=chipSvg(t.u,chipTxt(mine),...PCT);
  const used=new Set([t.u.slice(2,4)]); // плашки не накладываются друг на друга
  for(const x of alts){const d=x.pv[0].slice(2,4);if(chipTxt(x)&&!used.has(d)){used.add(d);cs+=chipSvg(x.pv[0],chipTxt(x),...PCT)}}
  const pus=p?p.us.slice(0,1).filter(u=>u!==t.u):[]; // план: только один следующий ход
  return{ar:sq(t.u.slice(0,2))+sq(t.u.slice(2,4))+ths+pus.map(u=>planArrow(u)).join('')+(two?arrow(sf.pv[0],GOLD):'')+mainArrow(t.u)+cs,L};
};
let litKey='';
(function tmrLoop(){ // плавный таймер: свой цикл по кадрам, не зависит от тяжёлого интервала
  let last=0;
  function f(t){requestAnimationFrame(f);if(t-last<50)return;last=t;
    try{if(typeof G!=='undefined'&&G&&G.play)tmrPaint()}catch(e){}}
  requestAnimationFrame(f);
})();
(function(){ // #arr перерисовывается из нескольких мест; одинаковую разметку пропускаем, чтобы не мигало
  const a=document.getElementById('arr'),d=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');
  if(!a||!d||!d.set)return;let last=null;
  Object.defineProperty(a,'innerHTML',{configurable:true,get(){return d.get.call(a)},set(v){if(v===last)return;last=v;d.set.call(a,v)}});
})();

/* ---- настройки ---- */
(function(){
  const st=document.createElement('style');
  st.textContent='#tmr{position:absolute;left:50%;top:4px;transform:translateX(-50%);z-index:5;background:#000c;color:#fff;font:700 14px system-ui;padding:4px 10px;border-radius:20px;pointer-events:none;white-space:nowrap;opacity:.9}#tmr.go{background:#5d8a34}#tmr:not(.go){background:linear-gradient(90deg,#23687f var(--p,0%),#000c var(--p,0%))}.ck-t{margin-left:auto;background:#1b1a18;padding:2px 10px;border-radius:5px;font:700 18px ui-monospace,monospace}.ck-t.low{background:#a33}'
    +'#lines .hr{flex-wrap:wrap;align-items:center;gap:6px}#lines .hr span{overflow:visible;text-overflow:clip}#lines .hr.main .mv{font-size:15px;font-weight:800;color:#fff}#lines .hr.alt{font-size:12px;padding:1px 0;opacity:.72}#lines .hr.alt .mv{font-size:13px;font-weight:600}'
    +'#lines .pct{margin-left:auto;flex:none;display:flex;align-items:center;gap:5px;font-size:11px}.pct i{width:36px;height:5px;border-radius:3px;background:#55524d;overflow:hidden}.pct u{display:block;height:100%;background:#ff9f2e}'
    +'#lines .pill{font-size:11px;border-radius:10px;padding:0 7px;background:#4a4743;color:#fff}#lines .pill.pp{background:#1f5266}#lines .pill.pi{background:#5b4a35}#lines .pill.ps{background:#47502f}'
    +'#lines .crit{background:#f2a93b;color:#231a08;font-weight:800;border-radius:7px;padding:5px 9px;margin-bottom:3px}#lines .plan{color:#a8dff2}#lines .leg{flex-wrap:wrap;gap:10px;font-size:11px}#lines .leg span{overflow:visible}'
    +'#lines .wait{align-items:center;flex-wrap:wrap;color:var(--m)}#lines .wait button{margin-left:auto;background:#3d3a37;color:#fff;border:0;border-radius:6px;padding:3px 9px;font-size:12px}#lines .pg{height:7px;padding:0;background:#403d39;border-radius:4px;overflow:hidden}#hpg{width:0;background:#38c6f4}'
    +'#rev.play #lines,#rev.play #stc,#rev.play #card{display:none!important}'
    +'#arr>*{filter:drop-shadow(0 .4px .7px #0007)}#arr .main{filter:drop-shadow(0 0 1.1px #38c6f4cc) drop-shadow(0 .4px .7px #0009)}#tmr{top:3px;font-size:13px;padding:3px 9px;opacity:.9;font-variant-numeric:tabular-nums;min-width:62px;text-align:center;isolation:isolate;overflow:hidden}#tmr:not(.go){background:#000c}#tmr::before{content:"";position:absolute;inset:0;z-index:-1;background:#23687f;transform-origin:left;transform:scaleX(var(--s,0));transition:transform .12s linear}#tmr.go::before{opacity:0}'
    +'#tmr{box-shadow:0 3px 12px #0008;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font-weight:600;letter-spacing:.2px;border:1px solid #ffffff22;transition:background .25s}#tmr.go{box-shadow:0 3px 14px #5d8a3466}';
  st.textContent+='#rev.play .pl{height:42px;flex-wrap:nowrap;white-space:nowrap;overflow:hidden}.pl small{overflow:hidden;text-overflow:ellipsis;min-width:0}'
    +'.pl .ck-t{margin-left:auto;flex:none;display:flex;align-items:center;justify-content:space-between;width:118px;height:36px;box-sizing:border-box;padding:0 10px;border-radius:4px;font:700 22px system-ui,sans-serif;font-variant-numeric:tabular-nums}'
    +'.ck-t span{margin-left:auto}.ck-t svg{visibility:hidden}.ck-t.on svg{visibility:visible}'
    +'.pl .ck-t.w{background:#989795;color:#525150}.pl .ck-t.w.on{background:#fff;color:#262421}.pl .ck-t.b{background:#262421;color:#8b8987}.pl .ck-t.b.on{color:#fff}'
    +'.pl .ck-t.low{background:#6b2f2b;color:#d9b8b6}.pl .ck-t.low.on{background:#b33430;color:#fff}'
    +'#rev.play #lines{height:150px;overflow-y:auto;box-sizing:border-box}#rev.play #lines:empty{display:none}#rev.play #card{min-height:108px;box-sizing:border-box}';
  document.head.append(st);
  const t=document.createElement('div');t.id='tmr';t.hidden=true;$('board').append(t);
  const card=document.createElement('div');card.className='card';
  card.innerHTML='<div class="gl-h" style="margin:0"><b>Часы и таймер</b></div><div class="chips" id="s-tc"></div><label class="ck"><input type="checkbox" id="owait"><span>Бот ждёт «человеческое» время перед ходом</span></label><label class="ck"><input type="checkbox" id="ohide"><span>Показывать подсказку только после таймера</span></label><label class="ck"><input type="checkbox" id="opond"><span>Заранее считать ответы на вероятные ходы соперника</span></label><label class="ck"><input type="checkbox" id="oth"><span>Соперник играет по теории дебютов (база Lichess), пока она есть</span></label>';
  $('pgo').parentNode.before(card);
  const paint=()=>{$('s-tc').innerHTML=Object.entries(TCS).map(([k,v])=>`<button class="chip${(PC.tc||'0')==k?' on':''}" data-v="${k}">${v[0]}</button>`).join('');$('owait').checked=PC.wait!==false;$('ohide').checked=!!PC.hide;$('opond').checked=PC.ponder!==false;$('oth').checked=PC.theory!==false};
  $('s-tc').onclick=e=>{const b=e.target.closest('[data-v]');if(b){PC.tc=b.dataset.v;savePC();paint()}};
  $('owait').onchange=()=>{PC.wait=$('owait').checked;savePC()};
  $('ohide').onchange=()=>{PC.hide=$('ohide').checked;savePC()};
  $('opond').onchange=()=>{PC.ponder=$('opond').checked;savePC();if(!PC.ponder&&G&&G.play)lvSync()};
  $('oth').onchange=()=>{PC.theory=$('oth').checked;savePC()};
  paint();
})();

/* ---- план дебюта после отклонения соперника ---- */
ideaSet=function(g,i){
  const o=lineFor(g.me);if(i>50||!o||!o.ix||!o.ix.length)return null;
  const t=opTrack(o,g.mv.slice(0,i).map(m=>sn(m.san)));
  if(t.dev>=0&&t.dev<8&&(!P4.test(o.n)||(t.dev%2?'b':'w')===g.me))return null;
  return new Set(o.ix);
};
/* чистый Stockfish: идея дебюта выходит вперёд, только если хуже лучшего не больше чем на 0.20 */
const lvShowPlain=lvShow;
lvShow=function(id,fen,lines,elo,tsc){
  try{
    const o=G&&G.play&&G.fen[G.i]===fen&&G.i<=40&&PC.eng=='sf'&&fen.split(' ')[1]===G.me&&lineFor(G.me);
    const l=lines.filter(Boolean),ide=o&&P4.test(o.n)&&ideaSet(G,G.i);
    if(ide&&l.length>1){
      const tw=G.me=='w'?1:-1,top=l[0].sc;
      const j=l.findIndex(x=>{const u=x.pv[0],m=new Chess(fen).move({from:u.slice(0,2),to:u.slice(2,4),promotion:u[4]||'q'});
        return m&&tw*(top-x.sc)<=20&&ide.has(m.piece.toUpperCase()+m.to)});
      if(j>=0){l[j].idea=true;if(tsc==null)tsc=top;lines=[l[j],...l.filter((_,k)=>k!==j)]}
    }
  }catch(e){}
  return lvShowPlain(id,fen,lines,elo,tsc);
};

/* ---- теория дебютов: бот играет по базе, стрелки разных цветов показывают РАЗНЫЕ дебюты ---- */
(function(){
  const COL=['#ff9f2e','#2ec4b6','#ff6b9d','#c77dff'],MAINC='#b36ae2',cache=new Map();
  const histOf=i=>G.mv.slice(0,i).map(m=>sn(m.san)),uOf=m=>m.from+m.to+(m.promotion||'');
  let bkn=null,bknSize=-1;
  function bkName(line){ // ближайшее название дебюта, в который ведёт эта линия (база Lichess → по-русски)
    if(BK.nm.size!==bknSize){bknSize=BK.nm.size;bkn=new Map();
      const arr=[...BK.nm.entries()].sort((a,b)=>a[0].split(' ').length-b[0].split(' ').length);
      for(const [ln,nm] of arr){const mv=ln.split(' ');for(let k=1;k<=mv.length;k++){const p=mv.slice(0,k).join(' ');if(!bkn.has(p))bkn.set(p,nm)}}}
    const n=bkn.get(line);return n?(typeof ruOpn=='function'?ruOpn(n):n):'';
  }
  /* v1gaz — вкус к дебютам по названию: 0 — не играет вовсе (медленные, закрытые, «ничейные»), >1 — любимые острые и гамбиты */
  const V1BAN=/Лондон|Колле|Торре|Каталон|Рети|Цукерторт|Ларсен|Гроба|Польск|Венгерск|пианиссимо|Берлин|Петрова|Русская партия|Закрыт|Алапин|Славянск|Мерана|Староиндийск|Хамелеон|Отказанный ферзевый|Ферзевый гамбит: отказанный|обмен|Обмен|Скандинавск.*Основн/,
    V1GAM=/гамбит/i,V1AGR=/Эванс|Датск|Королевск\w* гамбит|Смита|Блэкмар|жарен|Печен|двух коней|Шотландск|Венск|Итальянск|Джуоко пьяно|Дракон|Найдорф|Шевенинген|Сицилианск|Алехин|Грюнфельд|Бенони|Бенко|Тромповск|Королевск\w*-индийск|Центральн|Латвийск|Алиен|Слонов|Будапешт|Атака/i,
    V1MEH=/Каро-Канн|Французск|Ньюлайн|Английск|Голландск|Берд/i;
  function v1gOpn(names){
    if(!names||!names.length)return 1;let best=0;
    for(const n of names){let k;
      if(V1BAN.test(n))k=0;
      else{k=1;if(V1GAM.test(n)&&!/Ферзевый гамбит/i.test(n))k*=3;if(V1AGR.test(n))k*=2;if(V1MEH.test(n))k*=.5}
      if(k>best)best=k}
    return best}
  /* v1gaz — постоянный репертуар: по 3 дебюта на цвет; в начале партии одна из подходящих веток выбирается по весу (стабильно внутри партии) */
  const REP={w:[{n:'Гамбит Эванса',wt:3,l:'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O'},
    {n:'Королевский гамбит',wt:2,l:'e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5 Nf6'},
    {n:'Гамбит Смита–Морры',wt:2,l:'e4 c5 d4 cxd4 c3 dxc3 Nxc3 Nc6 Nf3 d6 Bc4 e6 O-O Nf6'}],
   b:[{n:'Сицилианская (Найдорф)',wt:3,l:'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5'},
    {n:'Королевско-индийская',wt:2,l:'d4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5'},
    {n:'Гамбит Бенко',wt:2,l:'d4 Nf6 c4 c5 d5 b5 cxb5 a6 bxa6 Bxa6 Nc3 d6'}]};
  for(const s in REP)REP[s].forEach(r=>{r.l=r.l.split(' ')});
  function repNext(side,h){ // следующий ход репертуара для истории h (SAN без +/#) или null
    const c=REP[side].filter(r=>r.l.length>h.length&&h.every((s,j)=>r.l[j]===s));if(!c.length)return null;
    let k=jit((G.seed||'')+'rep'+side)*c.reduce((a,r)=>a+r.wt,0),r=c[c.length-1];
    for(const x of c){k-=x.wt;if(k<=0){r=x;break}}
    return r.l[h.length]}
  function items(i,side){ // все ходы теории стороны side в позиции i: [{san,u,w,names,col}] по убыванию «популярности»
    const fen=G.fen[i];if(fen.split(' ')[1]!==side)return [];
    const h=histOf(i),hk=h.join(' '),v1=typeof isV1gaz=='function'&&isV1gaz(),key=side+'|'+hk+'|'+BK.nm.size+'|'+(v1?1:0);
    let r=cache.get(key);if(r)return r;
    const map=new Map(),add=(san,w,nm,own)=>{const e=map.get(san)||{san,w:0,names:[]};e.w+=w;if(nm&&!e.names.includes(nm))e.names.push(nm);if(own)e.own=true;map.set(san,e)};
    const pk=opPosKey(fen);
    for(const o of OPN){if(o.s!==side)continue;const t=opTrack(o,h);if(t.dev>=0||t.done)continue; // свои дебюты: все ветки и перестановки ходов
      const all=opMap(o).all.get(pk);if(all)for(const s of all)add(s,3,o.n,1)}
    const nx=BK.nx.get(hk);
    if(nx)for(const [s,c] of nx)add(s,c,bkName(hk?hk+' '+s:s));
    const ch=new Chess(fen);r=[];
    for(const e of map.values()){const m=ch.move(e.san,{sloppy:true});if(!m)continue;ch.undo();e.san=m.san;e.u=uOf(m);r.push(e)}
    if(v1){const q=r.map(e=>({e,v:e.own?1:v1gOpn(e.names)})).filter(x=>x.v>0); // v1gaz: скучные дебюты убираем (свои выбранные линии не трогаем), острые усиливаем
      if(q.length)r=q.map(x=>{x.e.w*=x.v;return x.e})}
    r.sort((a,b)=>b.w-a.w);
    const top=r.length?r[0].w:0;r=r.filter(x=>x.w>=top*.1).slice(0,6);
    r.forEach((x,k)=>x.col=COL[k%COL.length]);
    if(cache.size>300)cache.clear();cache.set(key,r);return r;
  }
  function pick(s,i){ // ход бота по теории; null — теория кончилась (дальше думает Maia)
    if(!G||G.mode!=='eng'||s===G.me||PC.theory===false)return null;
    const fen=G.fen[i],sd=G.seed||'';
    if(typeof isV1gaz=='function'&&isV1gaz()){const san=repNext(s,histOf(i)); // свой репертуар; после 8-го полухода изредка путает/уходит сам
      if(san&&!(i>=8&&jit(fen+sd+'repf')<.12)){const mv=new Chess(fen).move(san,{sloppy:true});if(mv)return mv}}
    if(i>=10&&jit(fen+sd+'thx')<Math.min(.6,(i-8)*.07))return null; // живой игрок иногда сам уходит из теории
    const l=items(i,s);if(!l.length)return null;
    const T=Math.max(.35,(PC.mt||100)/100),w=l.map(x=>Math.pow(x.w,1/T)),sum=w.reduce((a,b)=>a+b,0);
    let k=jit(fen+sd+'thp')*sum,x=l[l.length-1];
    for(let j=0;j<l.length;j++){k-=w[j];if(k<=0){x=l[j];break}}
    return new Chess(fen).move(x.san,{sloppy:true});
  }
  function view(i){
    const list=items(i,G.me),om=bookMove(G.me,i);
    return{list,om,mainU:om?uOf(om):null};
  }
  const live=()=>G&&G.play&&!G.resign&&sideOk()&&!gameOver(G.fen[G.i]);
  window.THEORY={items,pick,view};

  const core=hintParts;
  hintParts=function(){
    const r=core();
    try{
      if(!live())return r;
      const i=G.i,v=view(i);if(!v.list.length&&!v.om)return r;
      const pk=opnPeek();let ar=r.ar,L=r.L;
      if(PC.hideA&&!pk)ar=''; // режим запоминания: пока позиция в теории, стрелок нет
      else if(!v.mainU){let alt='';for(const x of v.list.slice(0,2))if(x.u!==v.mainU)alt+=arrow(x.u,x.col);ar=alt+ar} // есть свой дебют — запасных стрелок нет, иначе на старте путаница // запасные ходы теории под главной стрелкой
      if(hint&&PC.hideT&&!pk)L='<div><span style="color:var(--m)">🙈 Дебют скрыт — вспоминайте ход сами</span><button data-peek="1" style="margin-left:auto;flex:none;background:#3d3a37;color:#fff;border:0;border-radius:6px;padding:2px 9px;font-size:12px">👁 Показать на 4 с</button></div>';
      return{ar,L};
    }catch(e){window.__dbg&&__dbg('theory arrows: '+(e&&e.message));return r}
  };

  const cardBase=opCard;
  opCard=function(){
    cardBase();
    try{
      if(!live()||(PC.hideT&&!opnPeek()))return;
      const v=view(G.i);if(!v.list.length||v.mainU||(v.list.length==1&&v.mainU===v.list[0].u))return; // есть свой дебют — список «Теория здесь» не нужен
      const mc=hint?BLUE:MAINC,c=$('ocard');
      c.hidden=false;
      c.insertAdjacentHTML('beforeend','<div style="font-size:12px;color:var(--m)">📖 Теория здесь — разные ходы, разные дебюты (цвет = стрелка на доске):</div>'
        +v.list.slice(0,2).map(x=>`<div class="opr"><i style="background:${x.u===v.mainU?mc:x.col}"></i><span><b>${esc(x.san)}</b> — ${x.names.length?esc(x.names.slice(0,2).join(', ')):'теория'}${x.u===v.mainU?' <small>· ваш дебют</small>':''}</span></div>`).join(''));
    }catch(e){window.__dbg&&__dbg('theory card: '+(e&&e.message))}
  };
})();
