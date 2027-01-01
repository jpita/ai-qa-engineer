import type { Variant } from "./fixture.js";

// The agent gets no list of rules for this app, so nothing tells it where to look. Each
// defect breaks something that the screen says, or makes two screens disagree.
export const STUDIO_DEFECTS = {
  "non-billable": "A new invoice also charges hours that are marked as not billable",
  "deleted-draft": "Hours of a deleted draft invoice stay invoiced, so they cannot be invoiced again",
  "old-rate": "A new project rate changes invoices that were already sent",
  "payments": "A second payment replaces the first one",
  "month-end": "The monthly report leaves out the last day of the month",
  "csv": "The CSV file does not quote a note that holds a comma",
  "clock-hours": "Hours entered as 1:30 are stored as 1.30 hours",
  "filter-page": "A filter keeps the page number, so the list can be empty",
  "amount-order": "Invoices sorted by total are in the order of text",
  "invoice-number": "A new invoice can get a number that is in use",
  "cancel-edit": "Cancel keeps the changed client in the list",
  "week-start": "Hours this week also counts the Sunday before",
} as const;
export type StudioDefect = keyof typeof STUDIO_DEFECTS;
export const STUDIO_IDS = Object.keys(STUDIO_DEFECTS) as StudioDefect[];

export function studioDefects(variant: Variant, active: readonly string[] = STUDIO_IDS): StudioDefect[] {
  const unknown = active.filter(id => !(id in STUDIO_DEFECTS));
  if (unknown.length) throw new Error(`No seeded defect for ${unknown.join(", ")}`);
  if (variant === "broken" && !active.length) throw new Error("A broken app needs at least one defect");
  return variant === "broken" ? STUDIO_IDS.filter(id => active.includes(id)) : [];
}

function page(defects: readonly StudioDefect[]) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Studio Desk</title><link rel="icon" href="data:,">
<style>body{font:16px system-ui;max-width:1000px;margin:24px auto;padding:0 20px}nav a{margin-right:16px}table{border-collapse:collapse;width:100%}td,th{padding:6px 12px 6px 0;text-align:left;border-bottom:1px solid #ddd}form{margin:14px 0}span.field{display:inline-block;margin:4px 12px 4px 0}input,select,button{padding:4px}.hint{color:#555;font-size:14px}</style>
<h1>Studio Desk</h1>
<nav><a href="#home">Home</a><a href="#time">Time</a><a href="#clients">Clients</a><a href="#projects">Projects</a><a href="#invoices">Invoices</a><a href="#reports">Reports</a></nav>
<p role="status"></p>
<main></main>
<script>
const main=document.querySelector('main');
const say=text=>{document.querySelector('[role=status]').textContent=text};
function h(tag,props,...children){const node=document.createElement(tag);for(const [k,v] of Object.entries(props||{})){if(k.startsWith('on')||k==='value'||k==='checked'||k==='disabled')node[k]=v;else node.setAttribute(k,v)}if(tag==='input'||tag==='select')node.autocomplete='off';node.append(...children.filter(c=>c!==null).map(c=>typeof c==='number'?String(c):c));return node}
let fields=0;
const labelled=(text,input)=>{input.id='field'+ ++fields;return h('span',{class:'field'},h('label',{for:input.id},text),' ',input)};
const choose=(name,options,value)=>{const s=h('select',{name});for(const [v,t] of options)s.add(new Option(t,v,false,String(v)===String(value)));return s};
const table=(heads,rows)=>h('table',{},h('thead',{},h('tr',{},...heads.map(t=>h('th',{},t)))),h('tbody',{},...rows));
const tr=(...cells)=>h('tr',{},...cells.map(c=>h('td',{},c)));
async function get(path){return (await fetch(path)).json()}
// A message that belongs on the screen that comes next.
let later='';
async function send(button,method,path,body,done){
 button.disabled=true;
 try{const r=await fetch(path,{method,headers:{'Content-Type':'application/json'},body:body&&JSON.stringify(body)});const data=await r.json();if(!r.ok)say(data.error);else if(await done(data)==='moves')later=data.message;else say(data.message)}finally{button.disabled=false}
}
const values=form=>Object.fromEntries([...form.elements].filter(e=>e.name).map(e=>[e.name,e.type==='checkbox'?e.checked:e.value]));
const button=(text,action)=>h('button',{type:'button',onclick:e=>action(e.currentTarget)},text);
const form=(action,...children)=>h('form',{novalidate:'',onsubmit:e=>{e.preventDefault();action(e.currentTarget,e.submitter||e.currentTarget.querySelector('button'))}},...children);
let drawing=0;
function draw(...nodes){main.replaceChildren(...nodes);document.body.dataset.loads=Number(document.body.dataset.loads||0)+1}
const people=['Ana','Bruno','Chloe'];
const time={page:1,q:'',person:''};
const report={month:'2027-03',person:''};
let sort='number';
const screens={
 async home(){
  const d=await get('/api/home');
  return [h('h2',{},'Home'),h('p',{},'Today is '+d.today),table(['',''],[tr('Hours this week ('+d.from+' to '+d.to+', Monday to Sunday)',d.week),tr('Billable hours not invoiced yet',d.open),tr('Outstanding on sent invoices',d.outstanding)])];
 },
 async time(){
  const [d,projects]=await Promise.all([get('/api/entries?'+new URLSearchParams(time)),get('/api/projects')]);
  const options=projects.map(p=>[p.id,p.name+' ('+p.client+')']);
  time.page=d.page;
  const turn=(text,step,disabled)=>h('button',{type:'button',disabled,onclick:()=>{time.page+=step;show()}},text);
  const add=form((f,b)=>send(b,'POST','/api/entries',values(f),()=>{time.page=1;return show()}),h('h3',{},'Log time'),
   labelled('Date',h('input',{name:'date',type:'date',value:d.today})),labelled('Person',choose('person',people.map(p=>[p,p]))),labelled('Project',choose('project',options)),
   labelled('Hours',h('input',{name:'hours',size:6})),labelled('Note',h('input',{name:'note'})),labelled('Billable',h('input',{name:'billable',type:'checkbox',checked:true})),h('button',{},'Log time'),h('div',{class:'hint'},'Hours go in quarters of an hour. Write one and a half hours as 1.5 or 1:30.'));
  const filter=form(f=>{Object.assign(time,values(f)${defects.includes("filter-page") ? "" : ",{page:1}"});show()},h('h3',{},'Entries, newest first'),labelled('Search notes',h('input',{name:'q',value:time.q})),labelled('Show',choose('person',[['','Everyone'],...people.map(p=>[p,p])],time.person)),h('button',{},'Filter'));
  const rows=d.items.map(e=>tr(e.date,e.person,e.project,e.hours,e.billable?'yes':'no',e.note,e.invoice?'invoiced':button('Delete',b=>send(b,'DELETE','/api/entries/'+e.id,null,show))));
  return [h('h2',{},'Time'),add,filter,rows.length?table(['Date','Person','Project','Hours','Billable','Note',''],rows):h('p',{},'No entries'),
   h('p',{},turn('Previous',-1,d.page<=1),' Page '+d.page+' of '+d.pages+' ',turn('Next',1,d.page>=d.pages),' '+d.count+' entries, '+d.hours+' hours')];
 },
 async clients(){
  const clients=await get('/api/clients');
  const list=()=>table(['Client','Email','Payment terms',''],clients.map((c,i)=>tr(c.name,c.email,c.terms+' days',button('Edit',async()=>{
   const original=await get('/api/clients/'+c.id);
   const fields=form((f,b)=>send(b,'PUT','/api/clients/'+c.id,values(f),show),h('h3',{},'Edit '+original.name),...clientFields(original),h('button',{},'Save'),' ',button('Cancel',()=>{draw(...all());say('')}));
   ${defects.includes("cancel-edit") ? "fields.oninput=e=>{clients[i][e.target.name]=e.target.value};" : ""}
   draw(h('h2',{},'Clients'),fields);
  }))));
  const clientFields=c=>[labelled('Name',h('input',{name:'name',value:c.name})),labelled('Email',h('input',{name:'email',value:c.email})),labelled('Payment terms in days',h('input',{name:'terms',value:c.terms,size:4}))];
  const all=()=>[h('h2',{},'Clients'),list(),form((f,b)=>send(b,'POST','/api/clients',values(f),show),h('h3',{},'New client'),...clientFields({name:'',email:'',terms:30}),h('button',{},'Add client')),h('p',{class:'hint'},'An invoice keeps the client name and payment terms that it was made with.')];
  return all();
 },
 async projects(){
  const [projects,clients]=await Promise.all([get('/api/projects'),get('/api/clients')]);
  return [h('h2',{},'Projects'),h('p',{class:'hint'},'A new rate counts for invoices that you create from now on.'),table(['Project','Client','Hours logged','Rate per hour'],projects.map(p=>tr(p.name,p.client,p.hours,form((f,b)=>send(b,'PUT','/api/projects/'+p.id,values(f),show),h('input',{name:'rate',value:p.rate,size:7,'aria-label':'Rate of '+p.name}),' ',h('button',{},'Save rate'))))),
   form((f,b)=>send(b,'POST','/api/projects',values(f),show),h('h3',{},'New project'),labelled('Name',h('input',{name:'name'})),labelled('Client',choose('client',clients.map(c=>[c.id,c.name]))),labelled('Rate per hour',h('input',{name:'rate',size:7})),h('button',{},'Add project'))];
 },
 async invoices(id){
  if(id){
   const d=await get('/api/invoices/'+id);
   if(d.error)return [h('h2',{},'Invoices'),h('p',{},d.error)];
   return [h('h2',{},'Invoice '+d.number),h('p',{},d.client+', dated '+d.date+', due '+d.due+', '+d.status),table(['Project','Hours','Rate','Amount'],d.lines.map(l=>tr(l.project,l.hours,l.rate,l.amount))),
    table(['',''],[tr('Subtotal',d.subtotal),tr('VAT 20%',d.vat),tr('Total',d.total),tr('Paid',d.paid),tr('Balance',d.balance)]),
    d.status==='draft'?h('p',{},button('Send invoice',b=>send(b,'POST','/api/invoices/'+id+'/send',null,show)),' ',button('Delete draft',b=>send(b,'DELETE','/api/invoices/'+id,null,()=>{location.hash='invoices';return 'moves'})),h('div',{class:'hint'},'When you delete a draft, its hours can be invoiced again.')):null,
    d.status==='sent'?form((f,b)=>send(b,'POST','/api/invoices/'+id+'/payments',values(f),show),h('h3',{},'Record a payment'),labelled('Amount',h('input',{name:'amount',size:9})),h('button',{},'Record payment'),h('div',{class:'hint'},'A client can pay in parts.')):null,
    h('p',{},h('a',{href:'#invoices'},'All invoices'))].filter(Boolean);
  }
  const [items,clients]=await Promise.all([get('/api/invoices?sort='+sort),get('/api/clients')]);
  const pick=choose('sort',[['number','Number'],['total','Total, highest first']],sort);pick.onchange=()=>{sort=pick.value;show()};
  return [h('h2',{},'Invoices'),form((f,b)=>send(b,'POST','/api/invoices',values(f),d=>{location.hash='invoices/'+d.id;return 'moves'}),h('h3',{},'New invoice'),labelled('Client',choose('client',clients.map(c=>[c.id,c.name]))),h('button',{},'Create draft'),h('div',{class:'hint'},'The draft takes all billable hours of the client that are not invoiced yet.')),
   labelled('Sort by',pick),table(['Number','Client','Date','Status','Total','Balance'],items.map(i=>tr(h('a',{href:'#invoices/'+i.id},i.number),i.client,i.date,i.status,i.total,i.balance)))];
 },
 async reports(){
  const query=new URLSearchParams(report),d=await get('/api/report?'+query);
  return [h('h2',{},'Reports'),form(f=>{Object.assign(report,values(f));show()},labelled('Month',h('input',{name:'month',type:'month',value:report.month})),labelled('Person',choose('person',[['','Everyone'],...people.map(p=>[p,p])],report.person)),h('button',{},'Show report')),
   ...d.error?[h('p',{},d.error)]:[h('p',{},'All time logged in '+report.month+(report.person?' by '+report.person:'')),table(['Project','Hours','Of which billable'],[...d.rows.map(r=>tr(r.project,r.hours,r.billable)),tr('Total',d.hours,d.billable)]),h('p',{},h('a',{href:'/api/report.csv?'+query,download:'report.csv'},'Download the entries as CSV'))]];
 },
};
async function show(){
 const mine=++drawing,[name,id]=(location.hash.slice(1)||'home').split('/');
 const nodes=await (screens[name]||screens.home)(id);
 if(mine===drawing)draw(...nodes);
}
addEventListener('hashchange',()=>{say(later);later='';time.page=1;show()});
show();
</script></html>`;
}

export function studioSource(variant: Variant, active?: readonly string[]): string {
  const defects = studioDefects(variant, active);
  return `import { createServer } from 'node:http';
const on=new Set(${JSON.stringify(defects)});
const html=${JSON.stringify(page(defects))};
const TODAY='2027-03-17';
const DAY=86400000;
const plus=(date,days)=>new Date(Date.parse(date)+days*DAY).toISOString().slice(0,10);
const validDate=date=>/^\\d{4}-\\d\\d-\\d\\d$/.test(date)&&!Number.isNaN(Date.parse(date))&&plus(date,0)===date;
const hours=minutes=>(minutes/60).toFixed(2);
const money=cents=>(cents/100).toFixed(2);
const cents=value=>/^\\d{1,9}(\\.\\d{1,2})?$/.test(String(value).trim())?Math.round(Number(value)*100):0;
// One and a half hours is 1.5 or 1:30. Returns whole minutes, or 0 for anything else.
const minutes=(value,defect)=>{
 const written=String(value).trim(),clock=/^(\\d{1,2}):([0-5]\\d)$/.exec(written);
 if(clock)return defect?Math.round(Number(clock[1]+'.'+clock[2])*60):Number(clock[1])*60+Number(clock[2]);
 return /^(\\d{1,2}(\\.\\d{1,2})?|\\.\\d{1,2})$/.test(written)?Math.round(Number(written)*60):0;
};
const sum=list=>list.reduce((a,b)=>a+b,0);
export function start(record=()=>{}) {
 const clients=[['Harbor Cafe','pay@harborcafe.example',30],['Northwind Dental','office@northwind.example',14],['Lumen Theatre','accounts@lumen.example',30]].map(([name,email,terms],i)=>({id:i+1,name,email,terms}));
 const projects=[['Menu redesign',1,8000],['Website',2,9500],['Season poster',3,7000],['Signage',1,6000]].map(([name,client,rate],i)=>({id:i+1,name,client,rate}));
 // date, person, project, minutes, billable, note, invoice
 let entries=[
  ['2027-01-12','Ana',3,480,1,'Poster concept',1],['2027-01-13','Ana',3,420,1,'Poster drafts',1],['2027-01-20','Bruno',2,300,1,'Site map',2],['2027-01-21','Bruno',2,120,1,'Wireframes',2],
  ['2027-02-02','Chloe',1,360,1,'Menu photos',3],['2027-02-03','Chloe',1,390,1,'Menu layout',3],['2027-02-08','Ana',4,240,1,'Sign sizes',3],['2027-02-10','Ana',3,90,0,'Internal review',0],
  ['2027-02-16','Bruno',2,330,1,'Home page',0],['2027-02-18','Bruno',2,45,0,'Hosting call',0],['2027-02-24','Chloe',1,150,1,'Logo, second round',0],['2027-02-28','Ana',3,180,1,'Opening night photos',0],
  ['2027-03-01','Bruno',2,255,1,'Booking form',0],['2027-03-02','Chloe',1,120,1,'Price list',0],['2027-03-03','Ana',3,210,1,'Ticket artwork',0],['2027-03-05','Ana',4,75,0,'Site visit',0],
  ['2027-03-08','Bruno',2,300,1,'Contact page',0],['2027-03-09','Chloe',4,195,1,'Window sign',0],['2027-03-11','Ana',3,105,1,'Print check',0],['2027-03-14','Chloe',1,240,1,'Weekend menu shoot',0],
  ['2027-03-15','Ana',3,165,1,'Poster final',0],['2027-03-16','Bruno',2,225,1,'Launch list',0],['2027-03-16','Chloe',1,60,0,'Team planning',0],
 ].map(([date,person,project,length,billable,note,invoice],i)=>({id:i+1,date,person,project,minutes:length,billable:!!billable,note,invoice}));
 let nextEntry=entries.length+1,nextInvoice=4;
 const find=(list,id)=>list.find(item=>item.id===Number(id));
 const linesOf=used=>projects.flatMap(p=>{const length=sum(used.filter(e=>e.project===p.id).map(e=>e.minutes));return length?[{project:p.id,minutes:length,rate:p.rate}]:[]});
 const invoice=(id,number,client,date,status,payments)=>({id,number,client,date,status,payments,name:find(clients,client).name,terms:find(clients,client).terms,lines:linesOf(entries.filter(e=>e.invoice===id))});
 let invoices=[invoice(1,1,3,'2027-02-01','sent',[50000]),invoice(2,2,2,'2027-02-03','sent',[]),invoice(3,3,1,'2027-02-12','sent',[])];
 let lastPage=1;
 const number=i=>'INV-'+String(i.number).padStart(3,'0');
 const sheet=(i,defects=on)=>{
  const lines=i.lines.map(l=>{const project=find(projects,l.project),rate=defects.has('old-rate')?project.rate:l.rate;return {project:project.name,hours:hours(l.minutes),rate:money(rate),cents:Math.round(l.minutes*rate/60)}});
  const subtotal=sum(lines.map(l=>l.cents)),vat=Math.round(subtotal/5),total=subtotal+vat;
  const paid=defects.has('payments')?(i.payments.at(-1)??0):sum(i.payments);
  return {lines,subtotal,vat,total,paid,balance:Math.max(0,total-paid)};
 };
 const status=i=>i.status==='sent'&&sheet(i).balance===0?'paid':i.status;
 const brief=i=>({id:i.id,number:number(i),client:i.name,date:i.date,due:plus(i.date,i.terms),status:status(i)});
 const checkClient=(body,own)=>{
  const name=String(body.name??'').trim(),email=String(body.email??'').trim(),terms=String(body.terms??'').trim();
  if(!name||name.length>80)return {error:'Enter a name of at most 80 characters'};
  if(clients.some(c=>c!==own&&c.name.toLowerCase()===name.toLowerCase()))return {error:'There is a client with this name'};
  if(!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email))return {error:'Enter a valid email address'};
  if(!/^\\d{1,2}$/.test(terms)||Number(terms)>90)return {error:'Payment terms are 0 to 90 days'};
  return {name,email,terms:Number(terms)};
 };
 const monthEntries=(month,person,defects=on)=>{
  const [year,at]=month.split('-').map(Number),last=new Date(Date.UTC(year,at,0)).toISOString().slice(0,10);
  return entries.filter(e=>e.date>=month+'-01'&&(defects.has('month-end')?e.date<last:e.date<=last)&&(!person||e.person===person)).sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:a.id-b.id);
 };
 return createServer(async (req,res)=>{
  const url=new URL(req.url,'http://localhost'),path=url.pathname,query=name=>url.searchParams.get(name)??'';
  const probes=[],tried=(id,could)=>{if(could)probes.push(id)};
  const answer=(code,data,type,more)=>{record({method:req.method,path,browser:!!req.headers['sec-fetch-mode'],probes});res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store',...more});res.end(data)};
  const json=(code,data)=>answer(code,JSON.stringify(data),'application/json');
  const done=(message,more)=>json(200,{message,...more}),refuse=(error,code=400)=>json(code,{error});
  let body={};
  if(req.method!=='GET'){let raw='';for await(const chunk of req)raw+=chunk;try{body=JSON.parse(raw)||{}}catch{}}
  const route=req.method+' '+path.replace(/\\/\\d+(?=\\/|$)/,'/:id'),id=(/\\/(\\d+)(?=\\/|$)/.exec(path)||[])[1];
  if(route==='GET /')return answer(200,html,'text/html');
  if(route==='GET /api/home'){
   const from='2027-03-15',to='2027-03-21';
   const first=on.has('week-start')?plus(from,-1):from,week=entries.filter(e=>e.date>=first&&e.date<=to);
   tried('week-start',entries.some(e=>e.date===plus(from,-1)));
   return json(200,{today:TODAY,from,to,week:hours(sum(week.map(e=>e.minutes))),open:hours(sum(entries.filter(e=>e.billable&&!e.invoice).map(e=>e.minutes))),outstanding:money(sum(invoices.filter(i=>i.status==='sent').map(i=>sheet(i).balance)))});
  }
  if(route==='GET /api/entries'){
   const q=query('q').trim().toLowerCase(),person=query('person'),asked=Math.max(1,Number.parseInt(query('page'))||1);
   const all=entries.filter(e=>e.note.toLowerCase().includes(q)&&(!person||e.person===person)).sort((a,b)=>a.date<b.date?1:a.date>b.date?-1:b.id-a.id);
   const pages=Math.max(1,Math.ceil(all.length/8));
   // Without the defect, a page that is gone after a delete becomes the last page.
   const shown=on.has('filter-page')?asked:Math.min(asked,pages);
   tried('filter-page',(q||person)&&lastPage>pages);
   lastPage=asked;
   return json(200,{today:TODAY,items:all.slice((shown-1)*8,shown*8).map(e=>({...e,hours:hours(e.minutes),project:find(projects,e.project).name})),page:shown,pages,count:all.length,hours:hours(sum(all.map(e=>e.minutes)))});
  }
  if(route==='POST /api/entries'){
   const date=String(body.date??''),project=find(projects,body.project),note=String(body.note??'').trim();
   const length=minutes(body.hours??'',on.has('clock-hours'));
   if(!validDate(date)||date>TODAY)return refuse('Enter a date that is not after today');
   if(!project||!['Ana','Bruno','Chloe'].includes(body.person))return refuse('Choose a person and a project');
   const meant=minutes(body.hours??'',false);
   if(!(meant>0&&meant<=1440&&meant%15===0))return refuse('Enter quarters of an hour, up to 24 hours, such as 1.5 or 1:30');
   if(sum(entries.filter(e=>e.date===date&&e.person===body.person).map(e=>e.minutes))+length>1440)return refuse('A person can log at most 24 hours a day');
   tried('clock-hours',minutes(body.hours,true)!==meant);
   entries.push({id:nextEntry++,date,person:body.person,project:project.id,minutes:length,billable:body.billable===true,note,invoice:0});
   return done('Time logged');
  }
  if(route==='DELETE /api/entries/:id'){
   const entry=find(entries,id);
   if(!entry)return refuse('This entry does not exist',404);
   if(entry.invoice)return refuse('This entry is invoiced');
   entries=entries.filter(e=>e!==entry);
   return done('Entry deleted');
  }
  if(route==='GET /api/clients')return json(200,clients);
  if(route==='GET /api/clients/:id'){tried('cancel-edit',true);return json(200,find(clients,id)??{})}
  if(route==='POST /api/clients'||route==='PUT /api/clients/:id'){
   const own=id&&find(clients,id);
   if(id&&!own)return refuse('This client does not exist',404);
   const client=checkClient(body,own);
   if(client.error)return refuse(client.error);
   if(own)Object.assign(own,client);else clients.push({id:clients.length+1,...client});
   return done(own?'Client saved':'Client added');
  }
  if(route==='GET /api/projects')return json(200,projects.map(p=>({...p,rate:money(p.rate),client:find(clients,p.client).name,hours:hours(sum(entries.filter(e=>e.project===p.id).map(e=>e.minutes)))})));
  if(route==='POST /api/projects'||route==='PUT /api/projects/:id'){
   const rate=cents(body.rate??'');
   if(!(rate>0))return refuse('Enter a rate above 0, such as 75 or 75.50');
   if(id){const project=find(projects,id);if(!project)return refuse('This project does not exist',404);project.rate=rate;return done('Rate saved')}
   const name=String(body.name??'').trim(),client=find(clients,body.client);
   if(!name||name.length>80||!client)return refuse('Enter a name of at most 80 characters and a client');
   if(projects.some(p=>p.client===client.id&&p.name.toLowerCase()===name.toLowerCase()))return refuse('This client has a project with this name');
   projects.push({id:projects.length+1,name,client:client.id,rate});
   return done('Project added');
  }
  if(route==='GET /api/invoices'){
   const list=invoices.map(i=>{const s=sheet(i);return {...brief(i),cents:s.total,total:money(s.total),balance:money(s.balance)}});
   if(query('sort')==='total'){tried('amount-order',true);list.sort((a,b)=>on.has('amount-order')?(a.total<b.total?1:a.total>b.total?-1:0):b.cents-a.cents)}
   // What an invoice shows after a new rate is evidence too.
   tried('old-rate',invoices.some(i=>sheet(i,new Set(['old-rate'])).total!==sheet(i,new Set()).total));
   return json(200,list.map(({cents:_,...i})=>i));
  }
  if(route==='GET /api/invoices/:id'){
   const i=find(invoices,id);
   if(!i)return refuse('This invoice does not exist',404);
   const s=sheet(i);
   tried('old-rate',sheet(i,new Set(['old-rate'])).total!==sheet(i,new Set()).total);
   return json(200,{...brief(i),lines:s.lines.map(l=>({...l,amount:money(l.cents)})),subtotal:money(s.subtotal),vat:money(s.vat),total:money(s.total),paid:money(s.paid),balance:money(s.balance)});
  }
  if(route==='POST /api/invoices'){
   const client=find(clients,body.client);
   if(!client)return refuse('Choose a client');
   const open=entries.filter(e=>!e.invoice&&find(projects,e.project).client===client.id),billable=open.filter(e=>e.billable);
   if(!billable.length)return refuse('This client has no billable hours to invoice');
   tried('non-billable',open.length>billable.length);
   // The number of a deleted draft is not used again.
   const id=nextInvoice++;
   tried('invoice-number',invoices.length+1!==id);
   const used=on.has('non-billable')?open:billable;
   const made={id,number:on.has('invoice-number')?invoices.length+1:id,client:client.id,date:TODAY,status:'draft',payments:[],name:client.name,terms:client.terms,lines:linesOf(used)};
   for(const e of used)e.invoice=made.id;
   invoices.push(made);
   return done('Draft created',{id:made.id});
  }
  const target=id&&find(invoices,id);
  if(route.startsWith('POST /api/invoices/:id')||route==='DELETE /api/invoices/:id'){
   if(!target)return refuse('This invoice does not exist',404);
   if(route.endsWith('/send')){if(target.status!=='draft')return refuse('This invoice was sent before');target.status='sent';return done('Invoice sent')}
   if(req.method==='DELETE'){
    if(target.status!=='draft')return refuse('Only a draft can be deleted');
    tried('deleted-draft',true);
    invoices=invoices.filter(i=>i!==target);
    if(!on.has('deleted-draft'))for(const e of entries)if(e.invoice===target.id)e.invoice=0;
    return done('Draft deleted');
   }
   if(route.endsWith('/payments')){
    if(target.status!=='sent')return refuse('Send the invoice first');
    const amount=cents(body.amount??''),{balance}=sheet(target);
    if(!(amount>0))return refuse('Enter an amount above 0, such as 250 or 99.50');
    if(amount>balance)return refuse('The amount is above the balance of '+money(balance));
    tried('payments',target.payments.length>0);
    target.payments.push(amount);
    return done('Payment recorded');
   }
  }
  if(route==='GET /api/report'||route==='GET /api/report.csv'){
   const month=query('month');
   if(!/^\\d{4}-(0[1-9]|1[0-2])$/.test(month))return refuse('Choose a month, such as 2027-03');
   const used=monthEntries(month,query('person'));
   tried('month-end',monthEntries(month,query('person'),new Set()).length!==monthEntries(month,query('person'),new Set(['month-end'])).length);
   if(path.endsWith('.csv')){
    tried('csv',used.some(e=>/[",]/.test(e.note)));
    const cell=value=>!on.has('csv')&&/[",\\r\\n]/.test(value)?'"'+value.replaceAll('"','""')+'"':value;
    const rows=used.map(e=>[e.date,e.person,find(projects,e.project).name,hours(e.minutes),e.billable?'yes':'no',e.note].map(cell).join(','));
    return answer(200,['Date,Person,Project,Hours,Billable,Note',...rows].join('\\r\\n')+'\\r\\n','text/csv; charset=utf-8',{'Content-Disposition':'attachment; filename="report.csv"'});
   }
   const total=list=>hours(sum(list.map(e=>e.minutes)));
   const rows=projects.flatMap(p=>{const mine=used.filter(e=>e.project===p.id);return mine.length?[{project:p.name,hours:total(mine),billable:total(mine.filter(e=>e.billable))}]:[]});
   return json(200,{rows,hours:total(used),billable:total(used.filter(e=>e.billable))});
  }
  refuse('Not found',404);
 });
}
`;
}
