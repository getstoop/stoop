// Mine Club
function init(){
  return {tiles:Array(81).fill(""),mines:[],flags:{},scores:{},status:"",last:"",start:0,end:0}
}
function around(i){
  const cells=[];
  for(let j=0;j<81;j++)if(i!==j&&Math.abs(i%9-j%9)<=1&&Math.abs(Math.floor(i/9)-Math.floor(j/9))<=1)cells.push(j);
  return cells
}
function act(s,who,id,v){
  if(id==="reset")return init();
  if(s.status)return s;
  if(id==="flag"){s.flags[who]=!s.flags[who];return s}
  if(id!=="cell")return s;
  const i=+v,t=s.tiles;
  if(t[i]==="⚑"){t[i]="";s.last=who+" removed a flag";return s}
  if(t[i]!=="")return s;
  if(s.flags[who]){
    if(t.filter(x=>x==="⚑").length<10){t[i]="⚑";s.last=who+" placed a flag"}
    return s
  }
  if(!s.start){
    s.start=Date.now();
    const choices=t.map((_,n)=>n).filter(n=>n!==i&&!around(i).includes(n));
    for(let n=0;n<10;n++)s.mines.push(choices.splice(Math.floor(Math.random()*choices.length),1)[0]);
  }
  if(s.mines.includes(i)){
    s.mines.forEach(n=>t[n]="✸");t[i]="💥";s.status="Mine hit by "+who;s.end=Date.now();return s
  }
  let count=0;
  function reveal(n){
    if(t[n]!==""||s.mines.includes(n))return;
    const near=around(n),num=near.filter(k=>s.mines.includes(k)).length;
    t[n]=num?String(num):" ";count++;
    if(!num)near.forEach(reveal)
  }
  reveal(i);
  s.scores[who]=(s.scores[who]||0)+count;
  s.last=who+" cleared "+count+(count===1?" tile":" tiles");
  if(t.filter(x=>x!=""&&x!=="⚑").length===71){s.status="Field cleared together!";s.end=Date.now()}
  return s
}
function view(s,who){
  return [stat("Mines",10-s.tiles.filter(x=>x==="⚑").length),stat("Cleared",s.tiles.filter(x=>x!=""&&!["⚑","✸","💥"].includes(x)).length+"/71"),
    grid(9,s.tiles),button("flag",s.flags[who]?"Flagging":"Digging"),button("reset","New field"),text(s.status||s.last||"Pick a tile to start. First move is safe.")];
}
