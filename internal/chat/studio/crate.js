// Record shop
function init(){
  return {albums:[{title:"In Rainbows",artist:"Radiohead",fans:[]},{title:"Discovery",artist:"Daft Punk",fans:[]},{title:"Charm",artist:"Clairo",fans:[]}],current:null}
}
function act(s,who,id,v){
  if(id==="add"&&s.albums.length<10){
    let [title,artist]=v.split(" / ");
    if(title.trim())s.albums.push({title:title.trim(),artist:artist||who,fans:[]})
  }
  if(id.startsWith("vote")){
    const a=s.albums[Number(id.slice(4))];
    a.fans=a.fans.includes(who)?a.fans.filter(n=>n!==who):a.fans.concat(who)
  }
  if(id==="next"&&s.albums.length){
    const top=s.albums.reduce((a,b)=>a.fans.length>=b.fans.length?a:b);
    s.current=top;s.albums.splice(s.albums.indexOf(top),1);
  }
  return s
}
function view(s,who){
  const c=s.current;
  return [text(c?"Picked · "+c.title+" — "+c.artist:"Vote for our next listen"),
    ...s.albums.map((a,i)=>sleeve("vote"+i,a.title,a.artist,a.fans.length,a.fans.includes(who))),
    ...(s.albums.length<10?[input("add","Album / Artist","Add")]:[]),
    ...(s.albums.length?[button("next","Pick top record")]:[])];
}
