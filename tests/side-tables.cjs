"use strict";
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const test=require("node:test"),assert=require("node:assert/strict");
const env={FulltextText:{plain:s=>s}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../src/reading.js"),"utf8"),env);
const row=(text,x,y,w)=>({text,rect:[x,y,x+w,y+9],size:8.5});
function scenario({reverse=false,missing=false,gap=0,one=false,prose=false}={}){
  const rules=[200,216,272].flatMap(y=>[[180,y,230,.6],[230+gap,y,290,.6]]).reverse();
  const lines=[row(prose?"Table 6 shows the data":"Table 6   Conditions",reverse?316:52,201,104),
    row("of preparation",reverse?316:52,211,72),row("Material",180,204,34),row("Mass range",230,204,52),
    row("Alloy  10–20 g",180,222,109),row("Iron",180,235,25),row("12 g",230,235,41),
    row("Nickel",180,247,33),row(one?"variable":"2–7 g",230,247,46),
    row("Some unrelated prose.",180,279,107)];
  env.FulltextReading.ruledLists(lines,595,{rules:missing?rules.slice(2):rules});
  return lines.flatMap((l,i)=>l.ruledCell?[i]:[]);
}
test("A split three-rule grid beside its caption preserves the header and a merged first row",()=>{
  for(const reverse of [true,false])assert.deepEqual(scenario({reverse,gap:.12}),[2,3,4,5,6,7,8]);
});
test("Side table recognition requires printed boundaries, a caption and two aligned numeric rows",()=>{
  for(const input of [{missing:true},{gap:5},{one:true},{prose:true}])assert.deepEqual(scenario(input),[]);
});
