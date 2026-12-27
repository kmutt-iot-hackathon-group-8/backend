#pragma once
#include <pgmspace.h>

// The page a phone gets on the box's own network. It asks the box how things stand every second or so.
const char WIFI_PAGE[] PROGMEM = R"page(<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,maximum-scale=1"><title>ModTap box</title><style>
*{box-sizing:border-box}body{margin:0;background:#fffaf5;color:#4a272b;font:17px/1.45 system-ui,sans-serif;overflow-wrap:anywhere}
header{background:#f7ab9f;border-bottom:2px solid #ad5f5c;padding:.9rem 1.25rem;font-weight:700;font-size:1.25rem}
main{max-width:27rem;margin:auto;padding:1.25rem}h1{font-size:1.6rem;line-height:1.2;margin:.25rem 0 .5rem}p{margin:0 0 1rem}small{display:block;color:#79504f;font-size:.95rem;margin-top:1rem}
button,input{font:inherit;width:100%;min-height:3.1rem;border-radius:1.1rem;border:2px solid #ad5f5c;background:#fff;color:inherit;padding:.5rem 1rem;margin:0 0 .6rem}
button{font-weight:600;text-align:left;display:flex;justify-content:space-between;align-items:center;gap:1rem}button:disabled{opacity:.55}button span{font-weight:400;font-size:.95rem;color:#79504f;flex:none}
.go{background:#1f6b70;border-color:#1f6b70;color:#fff;justify-content:center;border-radius:2rem}.alt{border-color:#1f6b70;color:#1f6b70;justify-content:center;border-radius:2rem}
label{display:block;font-weight:600}.tick{font-weight:400;display:flex;align-items:center;gap:.6rem;margin:.2rem 0 1rem}.tick input{width:1.4rem;min-height:1.4rem;margin:0;accent-color:#1f6b70}
.bad,.good{border-radius:1rem;padding:.8rem 1rem;font-weight:600}.bad{background:#fbdcd5}.good{background:#cbeee2}</style>
<header>ModTap box</header><main><p>One moment...</main><script>
const main=document.querySelector('main'),STRENGTH=['Weak','Weak','Okay','Good','Strong'];let view='list',net,secret='',last='',silent=0,idle=0;
const el=(tag,text,more)=>Object.assign(document.createElement(tag),{textContent:text||''},more);
const show=(...parts)=>{main.replaceChildren(...parts.filter(Boolean));scrollTo(0,0)};
const ask=async(path,body)=>(await fetch(path,body?{method:'POST',body:new URLSearchParams(body)}:{cache:'no-store'})).json();
function list(s){view='list';const rows=s.nets.map(n=>{const b=el('button',n.n,{disabled:n.k>1,onclick:()=>form(n)});b.append(el('span',n.k>1?"Can't use":STRENGTH[n.b]));return b});
show(el('h1','Pick your Wi-Fi'),el('p',s.now?'The box is on '+s.now+' now.':'The box has no Wi-Fi at the moment.'),...rows,rows.length?0:el('p',s.busy?'Looking for networks...':'No networks found.'),
el('button',s.busy?'Looking...':'Look again',{className:'alt',disabled:s.busy,onclick:()=>{last='';ask('/scan',{a:1}).catch(()=>{})}}),el('button','Type a name myself',{className:'alt',onclick:()=>form({n:'',k:1})}),
el('small',"The box can't use 5 GHz Wi-Fi, or Wi-Fi that asks for a user name. For an iPhone hotspot, turn on Maximize Compatibility and keep its hotspot page open."))}
function form(n,problem){view='form';net=n;const f=el('form'),name=el('input','',{value:n.n,maxLength:32,autocapitalize:'none',autocomplete:'off',required:true}),pass=el('input','',{type:'password',value:secret,maxLength:63,autocapitalize:'none',autocomplete:'off'});
const line=(text,input)=>{const l=el('label',text);l.append(input);return l},see=el('input','',{type:'checkbox',onchange:()=>{pass.type=see.checked?'text':'password'}}),tick=el('label','',{className:'tick'});tick.append(see,'Show password');
if(problem)f.append(el('p',problem,{className:'bad'}));if(n.typed||!n.n)f.append(line('Wi-Fi name',name));if(n.k)f.append(line('Password',pass),tick);
f.append(el('button','Connect',{className:'go'}),el('button','Back',{type:'button',className:'alt',onclick:()=>{secret='';last='';view='list'}}));
f.onsubmit=async e=>{e.preventDefault();secret=pass.value;net={n:name.value,k:n.k,typed:n.typed||!n.n};wait(net.n);try{const r=await ask('/join',{name:net.n,password:n.k?secret:''});if(r.problem)form(net,r.problem)}catch{}};show(el('h1',n.n||'Another network'),f)}
function wait(name){view='wait';silent=idle=0;show(el('h1','Connecting...'),el('p','The box is trying '+name+'. This can take 20 seconds.'),el('small',"If this page closes, the box's screen shows how it went."))}
function done(name){view='done';show(el('h1',"You're done"),el('p','The box is on '+name+' now.',{className:'good'}),el('p','You can close this page.'))}
async function look(){try{const s=await ask('/state'),text=JSON.stringify(s);silent=0;
if(s.step=='joined')done(s.to);else if(s.step=='joining'){idle=0;if(view!='wait')wait(s.to)}else if(view=='wait'){if(++idle>1)form(net||{n:s.to,k:1},s.why||"That didn't reach the box. Try again.")}else if(view=='list'&&text!=last){last=text;list(s)}
}catch{if(view=='wait'&&++silent==12)show(el('h1',"Look at the box"),el('p',"This phone lost the box, so its screen shows how it went."))}
setTimeout(look,1200)}look()</script></html>)page";
