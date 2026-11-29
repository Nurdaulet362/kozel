// KOZEL server: node server.js  (PORT env supported). No auth: name + room code.
const http=require('http'),fs=require('fs'),path=require('path'),{WebSocketServer}=require('ws');
const RANKS=['6','7','8','9','J','Q','K','10','A'];      // weak -> strong (edit here to change order)
const PTS=[0,0,0,0,2,3,4,10,11];                         // 120 points total
const SPAS={2:41,3:31,4:41,5:21,6:31};                   // "spas" border per player count
const TARGET=24;                                          // match ends at 24
const suit=c=>c/9|0, rank=c=>c%9;
const rooms={};
const server=http.createServer((q,r)=>{r.setHeader('Content-Type','text/html');r.end(fs.readFileSync(path.join(__dirname,'public/index.html')))});
const wss=new WebSocketServer({server});
const teamOf=(R,i)=>{const n=R.ps.length;return n==4?i%2:n==6?i%3:i};
const nTeams=R=>{const n=R.ps.length;return n==4?2:n==6?3:n};
function beats(a,b,tr){ // does card a beat card b
  if(suit(a)==tr) return suit(b)!=tr||rank(a)>rank(b);
  return suit(a)==suit(b)&&suit(b)!=tr&&rank(a)>rank(b);}
function setBeats(A,B,tr){const k=c=>(suit(c)==tr?100:0)+rank(c);
  const a=[...A].sort((x,y)=>k(x)-k(y)),b=[...B].sort((x,y)=>k(x)-k(y));
  return a.every((c,i)=>beats(c,b[i],tr));}
function deal(R){
  const n=R.ps.length;let d=[...Array(36).keys()];
  for(let i=35;i>0;i--){const j=Math.random()*(i+1)|0;[d[i],d[j]]=[d[j],d[i]]}
  R.trumpCard=d[35];R.trump=suit(d[35]);
  R.ps.forEach(p=>p.hand=[]);
  for(let k=0;k<6;k++)R.ps.forEach(p=>p.hand.push(d.shift()));
  R.stock=d;R.table=[];R.best=null;R.need=0;R.last=null;
  R.pts=Array(nTeams(R)).fill(0);R.tr=Array(nTeams(R)).fill(0);
  R.turn=R.leader=R.dealer%n;R.phase='play';R.msg='New round';}
function endRound(R){
  const T=nTeams(R),sc=R.pts,mx=Math.max(...sc),w=sc.indexOf(mx);
  const need=T==2?61:mx; let res='Draw';
  if(sc.filter(x=>x==mx).length==1&&(T>2||mx>=61)){
    const others=sc.filter((_,i)=>i!=w),ob=Math.max(...others);
    const add=R.tr.every((t,i)=>i==w||t==0)?6:ob<SPAS[R.ps.length]?4:2;
    R.match[w]+=add;res=`Team ${w+1} wins the round (+${add})`;}
  R.dealer++;
  if(Math.max(...R.match)>=TARGET){R.phase='over';R.msg=res+' — GAME OVER';}
  else{R.phase='roundEnd';R.msg=res;}}
function play(R,i,cards){
  const p=R.ps[i];if(R.phase!='play'||R.turn!=i)return;
  if(!Array.isArray(cards)||!cards.length||new Set(cards).size!=cards.length||!cards.every(c=>p.hand.includes(c)))return;
  if(!R.table.length){
    if(!(cards.every(c=>rank(c)==rank(cards[0]))||cards.every(c=>suit(c)==suit(cards[0]))))return;
    if(cards.length>Math.min(...R.ps.filter((_,j)=>j!=i).map(q=>q.hand.length)))return; // others must be able to answer
    R.need=cards.length;R.best={p:i,cards};
  }else{
    if(cards.length!=R.need)return;
    if(setBeats(cards,R.best.cards,R.trump))R.best={p:i,cards};}
  p.hand=p.hand.filter(c=>!cards.includes(c));R.table.push({p:i,cards});
  const n=R.ps.length;R.turn=(R.turn+1)%n;
  if(R.table.length==n){
    const w=R.best.p,t=teamOf(R,w);
    R.pts[t]+=R.table.flatMap(x=>x.cards).reduce((s,c)=>s+PTS[rank(c)],0);R.tr[t]++;
    R.last={winner:w,table:R.table};R.table=[];R.best=null;R.need=0;
    for(let k=0;k<n&&R.stock.length;)for(let j=0;j<n;j++){const q=R.ps[(w+j)%n];
      if(q.hand.length<6&&R.stock.length){q.hand.push(R.stock.shift());k=0}else k++;
      if(!R.stock.length)break;}
    R.turn=R.leader=w;R.msg=R.ps[w].name+' takes the trick';
    if(R.ps.some(q=>!q.hand.length)){ // leftover cards (uneven stock) go to the last trick winner
      R.pts[t]+=R.ps.flatMap(q=>q.hand).reduce((s,c)=>s+PTS[rank(c)],0);R.ps.forEach(q=>q.hand=[]);endRound(R);}}}
function doSwap(R,i){if(R.phase!='play'||R.turn!=i||!R.stock.length)return;
  const h=R.ps[i].hand,six=h.find(c=>rank(c)==0&&suit(c)==R.trump);
  if(six===undefined||six==R.trumpCard)return;
  h[h.indexOf(six)]=R.trumpCard;R.stock[R.stock.length-1]=six;R.trumpCard=six;
  R.msg=R.ps[i].name+' swapped the 6 for the trump card';}
function botMove(R){const i=R.turn,p=R.ps[i];if(R.phase!='play'||!p||!p.bot)return;
  doSwap(R,i);const tr=R.trump,h=p.hand;
  const val=c=>PTS[rank(c)]+(suit(c)==tr?20:0)+rank(c)*.1;
  const low=[...h].sort((a,b)=>val(a)-val(b));let cards;
  if(!R.table.length)cards=[low[0]];
  else{const used=new Set(),sol=[];
    for(const b of R.best.cards){const c=low.find(x=>!used.has(x)&&beats(x,b,tr));if(c===undefined)break;used.add(c);sol.push(c)}
    cards=sol.length==R.need&&setBeats(sol,R.best.cards,tr)?sol:low.slice(0,R.need);}
  play(R,i,cards);}
function tick(R){if(R.bt||R.phase!='play'||!R.ps[R.turn]||!R.ps[R.turn].bot)return;
  R.bt=setTimeout(()=>{R.bt=0;botMove(R);send(R)},700)}
function send(R){tick(R);R.ps.forEach((p,i)=>{if(p.ws.readyState!=1)return;p.ws.send(JSON.stringify({
  me:i,host:R.host,room:R.code,phase:R.phase,msg:R.msg,
  players:R.ps.map((q,j)=>({name:q.name,n:q.hand.length,team:R.phase=='lobby'?0:teamOf(R,j)})),
  hand:p.hand,table:R.table||[],turn:R.turn,need:R.need,trump:R.trump,trumpCard:R.trumpCard,
  stock:R.stock?R.stock.length:0,pts:R.pts||[],match:R.match||[],last:R.last,teams:R.phase=='lobby'?0:nTeams(R),
  ranks:RANKS,spas:SPAS[R.ps.length]}))})}
wss.on('connection',ws=>{let R=null,me=null;
  ws.on('message',raw=>{let m;try{m=JSON.parse(raw)}catch{return}
    if(m.t=='join'&&!R){const code=String(m.room||'').toUpperCase().slice(0,12);if(!code)return;
      R=rooms[code]||(rooms[code]={code,ps:[],phase:'lobby',host:0,dealer:0,match:[],msg:'Waiting for players'});
      if(R.phase!='lobby'||R.ps.length>=6){ws.send(JSON.stringify({err:'Room is full or already playing'}));R=null;return}
      me={ws,name:String(m.name||'Player').slice(0,16),hand:[]};R.ps.push(me);send(R);return}
    if(!R)return;const i=R.ps.indexOf(me);
    if(m.t=='start'&&i==R.host&&R.phase=='lobby'&&R.ps.length>=2){R.match=Array(nTeams(R)).fill(0);deal(R)}
    else if(m.t=='next'&&i==R.host&&R.phase=='roundEnd')deal(R);
    else if(m.t=='play')play(R,i,m.cards);
    else if(m.t=='swap')doSwap(R,i);
    else if(m.t=='addbot'&&i==R.host&&R.phase=='lobby'&&R.ps.length<6)R.ps.push({bot:true,name:'Bot '+(R.ps.length),hand:[],ws:{readyState:0,send(){}}});
    send(R)});
  ws.on('close',()=>{if(!R)return;const i=R.ps.indexOf(me);
    if(R.phase=='lobby'){R.ps.splice(i,1);R.host=0;if(!R.ps.some(p=>!p.bot))delete rooms[R.code];else send(R)}
    else{R.msg=me.name+' disconnected';send(R);if(R.ps.every(p=>p.ws.readyState!=1)){clearTimeout(R.bt);delete rooms[R.code]}}})});
server.listen(process.env.PORT||3000,()=>console.log('Kozel on :'+(process.env.PORT||3000)));
