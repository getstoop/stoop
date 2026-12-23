package chat

import (
	"context"
	"testing"
)

const countProgram = `
function init(){return {n:0}}
function view(s,who){return [stat("Score",s.n),button("inc","Score"),text(who)]}
function act(s,who,id,v){s.n++;return s}
`

func TestCreationPrograms(t *testing.T) {
	ctx := context.Background()
	before, err := runProgram(ctx, countProgram, creationInput{Who: "Maya"})
	if err != nil {
		t.Fatal(err)
	}
	after, err := runProgram(ctx, countProgram, creationInput{State: before.State, Who: "Bea", ID: "inc"})
	if err != nil || after.View[0].Value != "1" || after.View[2].Label != "Bea" {
		t.Fatalf("move %v %v", after, err)
	}
	if _, err = runProgram(ctx, countProgram, creationInput{State: before.State, ID: "hidden"}); err == nil {
		t.Fatal("unknown action allowed")
	}
	if _, err = runProgram(ctx, "while(true){}", creationInput{}); err == nil {
		t.Fatal("unbounded loop")
	}
	if _, err = runProgram(ctx, countProgram, creationInput{}); err != nil {
		t.Fatal("failed after timeout", err)
	}
}

func TestCreationControlLimits(t *testing.T) {
	ctx := context.Background()
	for _, controls := range []string{
		"[]",
		"[{type:'html',label:'unsupported'}]",
		"[button('a','One'),button('a','Two')]",
		"[text('x'.repeat(2000))]",
		"[grid(13,[''])]",
		"[grid(2,Array(65).fill(''))]",
		"Array(37).fill(text('a'))",
	} {
		program := "function init(){return {}} function view(){return " + controls + "}"
		if _, err := runProgram(ctx, program, creationInput{}); err == nil {
			t.Errorf("accepted %s", controls)
		}
	}
	const board = `
 function init(){return {squares:["",""]}}
 function view(s){return [grid(2,s.squares),input("name","Name","Set")]}
 function act(s,who,id,v){if(id==="cell")s.squares[Number(v)]=who;else s.squares[0]=v;return s}
 `
	for _, value := range []string{"-1", "2", "0.0", "abc", ""} {
		if _, err := runProgram(ctx, board, creationInput{ID: "cell", Value: value}); err == nil {
			t.Errorf("accepted square %q", value)
		}
	}
	move, err := runProgram(ctx, board, creationInput{ID: "cell", Value: "1", Who: "ada"})
	if err != nil || move.View[0].Cells[1] != "ada" {
		t.Fatal("move", err)
	}
	const raw = `hello "🌕" <span>`
	next, err := runProgram(ctx, board, creationInput{ID: "name", Value: raw, State: move.State})
	if err != nil || next.View[0].Cells[0] != raw || next.View[0].Cells[1] != "ada" {
		t.Fatal("input", err)
	}
}

func TestCreationRounds(t *testing.T) {
	ctx := context.Background()
	const src = `
 function init(){return {n:0}}
 function act(s){s.n+=2;return s}
 function view(s){return [goal("Total",s.n,3,"Finished"),button("inc","+2"),restart()]}
 `
	result, err := runProgram(ctx, src, creationInput{Who: "A", ID: "inc"})
	if err != nil {
		t.Fatal(err)
	}
	result, err = runProgram(ctx, src, creationInput{Who: "B", State: result.State, ID: "inc"})
	if err != nil || result.View[0].Count != 4 {
		t.Fatal(err)
	}
	if _, err = runProgram(ctx, src, creationInput{Who: "A", State: result.State, ID: "inc"}); err == nil {
		t.Fatal("accepted a move after reaching a goal")
	}
	result, err = runProgram(ctx, src, creationInput{Who: "B", State: result.State, ID: result.View[2].ID})
	if err != nil || result.View[0].Count != 0 {
		t.Fatal("restart should bypass act", err)
	}
	if _, err = runProgram(ctx, countProgram+"\nfunction restart(){return 1}", creationInput{}); err != nil {
		t.Fatal("broke older programs", err)
	}
}

func TestCreationAutomaticRestart(t *testing.T) {
	const src = `function init(){return {n:0}}
 function act(s){s.n++;return s}
 function view(s){return [goal("Wins",s.n,1),button("inc","Score"),button("restart","New round")]}`
	result, err := runProgram(context.Background(), src, creationInput{ID: "inc"})
	if err != nil || len(result.View) != 3 || result.View[2].Type != "restart" {
		t.Fatal("missing restart", err)
	}
	result, err = runProgram(context.Background(), src, creationInput{State: result.State, ID: "restart"})
	if err != nil || result.View[0].Count != 0 {
		t.Fatal("restart not handled", err)
	}
}

const checkboxProgram = `
 function init(){return {todo:[]}}
 function act(s,who,id,value){
  if(id==="new") s.todo.push({name:value,done:false})
  else s.todo[+id].done=value==="true";
  return s
 }
 function view(s){return [
  input("new","Entry","Add"),
  ...s.todo.map((x,i)=>checkbox(String(i),x.name,x.done)),
  meter("Done",s.todo.filter(x=>x.done).length,s.todo.length)
 ]}
`

func TestCreationCheckboxes(t *testing.T) {
	ctx := context.Background()
	result, err := runProgram(ctx, checkboxProgram, creationInput{Who: "A"})
	if err != nil || len(result.View) != 2 || result.View[1].Value != "0 / 0" {
		t.Fatal("empty list", err)
	}
	for _, step := range []struct {
		who, id, value string
		done           bool
	}{
		{"A", "new", "Buy tea", false},
		{"B", "0", "false", true},
		{"A", "", "", true},
		{"A", "0", "true", false},
		{"B", "", "", false},
	} {
		result, err = runProgram(ctx, checkboxProgram, creationInput{Who: step.who, State: result.State, ID: step.id, Value: step.value})
		if err != nil || result.View[1].Type != "checkbox" || result.View[1].Label != "Buy tea" || result.View[1].Active != step.done {
			t.Fatal("wrong checkbox state", result.View, err)
		}
	}
	const empty = `function init(){return {}} function view(){return [grid(2,[]),input("new","Entry","Add")]}`
	if result, err = runProgram(ctx, empty, creationInput{}); err != nil || len(result.View) != 1 || result.View[0].Type != "input" {
		t.Fatal("empty collection blocked input", result, err)
	}
}
