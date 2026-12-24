package chat

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/fastschema/qjs"
)

// Only fixed, server-written validation messages can be used in repair
// prompts. Guest errors can contain arbitrary text and shared data.
type creationIssue string

func (i creationIssue) Error() string { return string(i) }

type creationControl struct {
	Type    string   `json:"type"`
	ID      string   `json:"id,omitempty"`
	Label   string   `json:"label,omitempty"`
	Value   string   `json:"value,omitempty"`
	Cells   []string `json:"cells,omitempty"`
	Columns int      `json:"columns,omitempty"`
	Count   int      `json:"count,omitempty"`
	Active  bool     `json:"active,omitempty"`
	Icon    string   `json:"icon,omitempty"`
	Theme   string   `json:"theme,omitempty"`
	Tones   []string `json:"tones,omitempty"`
	Max     int      `json:"max,omitempty"`
}

type creationResult struct {
	State json.RawMessage   `json:"state"`
	View  []creationControl `json:"view"`
}

type creationInput struct {
	People []string        `json:"-"`
	State  json.RawMessage `json:"state"`
	Who    string          `json:"who"`
	ID     string          `json:"id"`
	Value  string          `json:"value"`
}

// The guest produces data, never markup. No Go functions are exposed.
// Only controls offered to this actor can be used. The guest also owns
// domain rules (turns, valid moves). Never entrust it with private data.
const creationHelpers = `
const text=x=>({type:"text",label:String(x)});
const stat=(l,v)=>({type:"stat",label:String(l),value:String(v)});
const button=(id,l)=>({type:"button",id:String(id),label:String(l)});
const checkbox=(id,l,checked)=>({type:"checkbox",id:String(id),label:String(l),active:!!checked});
const input=(id,l,v)=>({type:"input",id:String(id),label:String(l),value:String(v||"Add")});
const sleeve=(id,title,artist,count,active)=>({type:"sleeve",id:String(id),label:String(title),value:String(artist),count:Number(count),active:!!active});
const grid=(columns,cells,tones)=>({type:"grid",id:"cell",columns,cells:cells.map(c=>String(c??"")),tones:Array.isArray(tones)?tones.map(t=>String(t??"")):[]});
const banner=(theme,icon,l,v)=>({type:"banner",theme:String(theme),icon:String(icon),label:String(l),value:String(v??"")});
const meter=(l,n,max)=>Number(max)===0 && Number(n)===0 ? stat(l,"0 / 0") : ({type:"meter",label:String(l),count:Math.round(n),max:Math.round(max)});
const goal=(l,n,max,win)=>({...meter(l,n,max),type:"goal",value:String(win||"Goal reached!")});
const restart=(label)=>({type:"restart",id:"_restart",label:String(label||"Play again")});
const card=(id,icon,l,v)=>({type:"card",id:String(id),icon:String(icon),label:String(l),value:String(v??"")});
`
const creationRun = `
;((request)=>{
 let {who,id,value}=request;
 let s=request.state??init();
 const finished=controls=>controls.some(c=>c.type==="goal" && c.count>=c.max);
 let show=()=>{
  // Dynamic collections can be empty before the first entry is added.
  const controls=view(JSON.parse(JSON.stringify(s)),who).flat(2).filter(c=>!(c.type==="grid" && Array.isArray(c.cells) && !c.cells.length));
  // Goal-based rounds always have one engine-owned reset. Reserve the
  // restart action in these rounds only. Older custom buttons keep working.
  if(controls.some(c=>c.type==="goal") && !controls.some(c=>c.type==="restart")){
   const index=controls.findIndex(c=>c.type==="button" && c.id==="restart");
   if(index<0)controls.push(restart());
   else controls[index]={...controls[index],type:"restart"};
  }
  return controls;
 };
 if(id){
  const controls=show();
  const control=controls.find(c=>c && c.id===id);
  if(!control)throw Error("That action isn't available");
  if(control.type==="grid" && (!/^(0|[1-9][0-9]{0,2})$/.test(value) || +value>=control.cells.length))throw Error("Invalid square");
  if(control.type==="input" && !value.trim())throw Error("Enter a value");
  if(control.type==="restart"){
   s=init();
  }else{
   if(finished(controls))throw Error("Round finished");
   // Checkbox state is server-owned. Never trust a submitted checked value.
   const arg=control.type==="checkbox"?String(!control.active):control.type==="button"?"":value;
   let next=act(s,who,id,arg);
   if(next!=null)s=next;
  }
 }
 return JSON.stringify({state:s,view:show()});
})(JSON.parse(`

// Each call gets a fresh WebAssembly guest. qjs mounts CWD by default,
// so point it at a non-directory device, never the server working tree.
// A cancelled module may panic on cleanup. Fail just this call.
func runProgram(ctx context.Context, source string, in creationInput) (out creationResult, err error) {
	data, err := json.Marshal(in)
	if err != nil {
		return out, err
	}
	arg, _ := json.Marshal(string(data))
	// An older program can define its own helper with a name added later.
	result, err := evalGuest(ctx, creationHelpers+"\n{\n"+source+"\n"+creationRun+string(arg)+"))\n}")
	if err != nil {
		return out, err
	}
	if len(result) > 49152 {
		return out, creationIssue("the creation is full")
	}
	if err = json.Unmarshal([]byte(result), &out); err != nil {
		return out, err
	}
	if len(out.State) == 0 || out.State[0] != '{' || len(out.State) > 32768 {
		return out, creationIssue("state must be a small object")
	}
	if len(out.View) == 0 || len(out.View) > 36 {
		return out, creationIssue("expected 1 to 36 elements")
	}
	seen := map[string]bool{}
	for _, control := range out.View {
		if len(control.Label) > 1800 || len(control.Value) > 400 || len(control.ID) > 128 || len(control.Icon) > 48 || len(control.Theme) > 32 {
			return out, creationIssue("label or ID too long")
		}
		switch control.Type {
		case "text", "stat", "meter", "goal", "banner":
			if (control.Type == "meter" || control.Type == "goal") && (control.Max < 1 || control.Max > 1000000) {
				return out, creationIssue("progress bars and goals need a positive maximum up to 1000000")
			}
			if control.ID != "" {
				return out, creationIssue("noninteractive control")
			}
			continue
		case "grid":
			if len(control.Tones) > len(control.Cells) {
				return out, creationIssue("too many tile colors")
			}
			for _, tone := range control.Tones {
				if len(tone) > 24 {
					return out, creationIssue("tile color too long")
				}
			}
			if control.Columns < 2 || control.Columns > 12 || len(control.Cells) == 0 || len(control.Cells) > 144 || len(control.Cells) > 12*control.Columns {
				return out, creationIssue("grids need 2 to 12 columns and at most 12 rows of short labels")
			}
			for _, cell := range control.Cells {
				if len(cell) > 80 {
					return out, creationIssue("cell label too long")
				}
			}
		case "input", "button", "sleeve", "card", "restart", "checkbox":
			if strings.TrimSpace(control.Label) == "" {
				return out, creationIssue("each interactive control needs a visible label")
			}
		default:
			return out, creationIssue("unknown view element")
		}
		if control.ID == "" || seen[control.ID] {
			return out, creationIssue("each interactive control needs a unique nonempty ID")
		}
		seen[control.ID] = true
	}
	return out, nil
}

func evalGuest(ctx context.Context, script string) (out string, err error) {
	defer func() {
		if recover() != nil {
			err = errors.New("the creation stopped before it could finish")
		}
	}()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	rt, err := qjs.New(qjs.Option{
		CWD: os.DevNull, Context: ctx, CloseOnContextDone: true,
		MemoryLimit: 8 << 20, MaxStackSize: 256 << 10, MaxExecutionTime: 150,
		Stdout: io.Discard, Stderr: io.Discard,
	})
	if err != nil {
		return "", fmt.Errorf("start creation: %w", err)
	}
	defer rt.Close()
	// The first New compiles the embedded engine, which can take seconds
	// on a cold server. Start the program budget only when its code runs.
	timer := time.AfterFunc(500*time.Millisecond, cancel)
	defer timer.Stop()
	value, err := rt.Eval("creation.js", qjs.Code(script))
	if err != nil {
		return "", err
	}
	defer value.Free()
	if !value.IsString() {
		return "", creationIssue("no view returned")
	}
	return value.String(), nil
}
