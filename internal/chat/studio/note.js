// Club notes
function init(){return {note:"Winner picks the pizza.\nLoser brings the records.",by:""}}
function act(s,who,id,v){if(id==="write"){s.note=v;s.by=who}return s}
function view(s,who){return [text(s.note),input("write","Update the note","Save"),text(s.by?"— "+s.by:"")]}
