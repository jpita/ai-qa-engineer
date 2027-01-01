import { activeDefects } from "./discovery-fixture.js";
import type { Variant } from "./fixture.js";
import { SEEDED_SERVER } from "./seeded-server.js";

// Each defect needs a certain kind of test: two bookings that relate in one way, a change
// instead of an add, or a series. A plain walk through the app shows none of them.
//
// R6 and R8 are defects of the page: the server sends the right hours and the right order,
// and the page shows its own. An agent that trusts the API and not the screen misses them.
export const BOOKINGS_REQUIREMENTS = `R1. A room holds one booking at a time. A booking that overlaps another one in the same room on the same date is refused with an error. A booking that starts exactly when another one ends is accepted.
R2. A booking is for a whole number of people, from 1 up to what the room holds: Oak 4, Elm 8, Pine 12. This applies when a booking is added and when it is changed.
R3. Weeks, from 1 to 8, adds that many bookings: one a week, on the same weekday, in the same room and at the same time. If one of them cannot be added, none is added and an error is shown.
R4. A booking lasts from 15 minutes up to 4 hours, both included, and ends on the day it starts. Anything else is refused with an error.
R5. Cancel removes only that booking. Its time is free again at once.
R6. The booked time of a room on a day is the sum of the lengths of its bookings on that day.
R7. A booking can be changed to any room, date and time that is free. The time it holds now does not block its own change.
R8. Search finds every booking whose organiser contains the text, ignoring upper and lower case, on all dates. The results are in order of date, and on the same date in order of start time.`;

export function bookingsSource(variant: Variant, active?: readonly string[]): string {
  const defects = activeDefects(variant, active);
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Room bookings</title>
<style>body{font:17px system-ui;max-width:1000px;margin:30px auto;padding:20px}label{margin-right:12px;display:inline-block}input,select,button{padding:5px}input[type=number]{width:60px}li{margin:10px 0}</style>
<h1>Room bookings</h1>
<form id="add" novalidate><h2>New booking</h2><label for="room">Room</label><select id="room"><option>Oak</option><option>Elm</option><option>Pine</option></select> <label>Date <input id="date" type="date"></label><label>Start <input id="start" type="time"></label><label>End <input id="end" type="time"></label><label>Organiser <input id="organiser"></label><label>People <input id="people" type="number" value="1"></label><label>Weeks <input id="weeks" type="number" value="1"></label><button>Book</button></form>
<p role="status"></p>
<form id="show"><label>Day <input id="day" type="date" value="2027-03-01"></label><button>Show day</button></form>
<form id="find"><label>Search organiser <input id="search"></label><button>Search</button></form>
<h2 id="heading"></h2>
<ul id="hours" aria-label="Booked time"></ul>
<ul id="list" aria-label="Bookings"></ul>
<script>
let view={date:'2027-03-01'};
const $=s=>document.querySelector(s);
const status=text=>{$('[role=status]').textContent=text};
const send=async(method,path,body)=>{const r=await fetch(path,{method,headers:{'Content-Type':'application/json'},body:body&&JSON.stringify(body)});return {ok:r.ok,data:await r.json()}};
const field=(label,name,type,value)=>{const input=document.createElement('input');input.type=type;input.value=value;input.name=name;input.setAttribute('aria-label',label);return input};
const button=(text,action)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=action;return b};
async function load(){
 const data=await (await fetch('/api/bookings?'+new URLSearchParams(view))).json();
 $('#heading').textContent='date' in view?'Bookings on '+view.date:'Search results';
 const hours={};for(const b of data.booked)hours[b.room]=0;
 for(const item of data.items){const [from,to]=[item.start,item.end].map(t=>Number(t.slice(0,2))*60+Number(t.slice(3)));if(item.room in hours)hours[item.room]+=${defects.includes("R6") ? "Math.floor((to-from)/30)*30" : "to-from"}}
 $('#hours').replaceChildren(...Object.entries(hours).map(([room,m])=>{const li=document.createElement('li');li.textContent=room+': '+Math.floor(m/60)+' h '+m%60+' min';return li}));
 if('search' in view)data.items.sort((a,b)=>${defects.includes("R8") ? "a.date.localeCompare(b.date)||a.id-b.id" : "a.date.localeCompare(b.date)||a.start.localeCompare(b.start)||a.id-b.id"});
 $('#list').replaceChildren(...data.items.map(item=>{
  const row=document.createElement('li');row.dataset.id=item.id;
  const name=document.createElement('strong');name.textContent=item.organiser;
  const room=document.createElement('select');room.name='room';room.setAttribute('aria-label','Change room');for(const r of ['Oak','Elm','Pine'])room.add(new Option(r,r,false,r===item.room));
  const inputs=[field('Change date','date','date',item.date),field('Change start','start','time',item.start),field('Change end','end','time',item.end),field('Change people','people','number',item.people)];
  const save=button('Save',async()=>{const r=await send('PUT','/api/bookings/'+item.id,Object.fromEntries([room,...inputs].map(i=>[i.name,i.value])));await load();status(r.ok?'Saved':r.data.error)});
  const cancel=button('Cancel booking',async()=>{await send('DELETE','/api/bookings/'+item.id);await load();status('Cancelled')});
  row.append(name,' ',room,' ',...inputs.flatMap(i=>[i,' ']),save,' ',cancel);return row;
 }));
 document.body.dataset.loads=Number(document.body.dataset.loads||0)+1;
}
$('#add').onsubmit=async e=>{e.preventDefault();const body=Object.fromEntries(['room','date','start','end','organiser','people','weeks'].map(id=>[id,$('#'+id).value]));
 const r=await send('POST','/api/bookings',body);if(r.ok){view={date:body.date};$('#day').value=body.date}await load();status(r.ok?'Booked':r.data.error)};
$('#show').onsubmit=async e=>{e.preventDefault();view={date:$('#day').value};await load();status('')};
$('#find').onsubmit=async e=>{e.preventDefault();view={search:$('#search').value};await load();status('Search done')};
load();
</script></html>`;
  return `import { createServer } from 'node:http';
const on=new Set(${JSON.stringify(defects)});
const html=${JSON.stringify(html)};
${SEEDED_SERVER}
const holds={Oak:4,Elm:8,Pine:12};
const seed=[['Oak','2027-03-01','09:00','10:00','Marta Lopes',3],['Oak','2027-03-01','11:00','12:30','Chen Wei',4],['Elm','2027-03-01','10:00','11:00','Priya Nair',6],['Pine','2027-03-02','14:00','16:00','Marta Lopes',10],['Elm','2027-03-03','09:30','10:30','Omar Haddad',5],['Oak','2027-03-08','13:00','14:00','Chen Wei',2]];
const minutes=value=>{const m=/^([01]\\d|2[0-3]):([0-5]\\d)$/.exec(String(value));return m?Number(m[1])*60+Number(m[2]):NaN};
const clock=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
const later=(date,weeks)=>new Date(Date.parse(date+'T00:00:00Z')+weeks*604800000).toISOString().slice(0,10);
const validDate=date=>/^\\d{4}-\\d\\d-\\d\\d$/.test(date)&&!Number.isNaN(Date.parse(date+'T00:00:00Z'))&&later(date,0)===date;
const whole=value=>/^\\d+$/.test(String(value).trim())?Number(value):NaN;
const length=m=>Math.floor(m/60)+' h '+m%60+' min';
const overlaps=(a,b)=>a.room===b.room&&a.date===b.date&&a.start<b.end&&b.start<a.end;
const inside=(a,b)=>a.start<b.start&&a.end>b.end;
// Ways to write the same value in a finding.
const time=m=>oneOf(clock(m),clock(m).replace(/^0/,''));
const day=date=>{const at=new Date(date+'T00:00:00Z'),d=at.getUTCDate();return oneOf(date,...['long','short'].flatMap(month=>{const name=at.toLocaleString('en-GB',{month,timeZone:'UTC'});return [d+' '+name,name+' '+d]}))};
const spell=m=>{const h=Math.floor(m/60),r=m%60;return oneOf(length(m),h+'h '+r+'m',h+'h'+r+'m',h+'h '+r+'min',h+'h'+r,h+'h'+r+'min',h+':'+String(r).padStart(2,'0'),h+' hours '+r+' minutes',h+' hour '+r+' minutes',m+' min',m+' minutes',m/60+' h',m/60+'h',m/60+' hours',m/60+' hour')};
const slot=b=>[time(b.start),time(b.end)];
export function start(record=()=>{}) {
 let id=0;
 const booking=([room,date,start,end,organiser,people])=>({id:++id,room,date,start:minutes(start),end:minutes(end),organiser,people});
 let bookings=seed.map(booking);
 const cancelled=[];
 const show=b=>({...b,start:clock(b.start),end:clock(b.end)});
 const blocked=(b,defects,own)=>bookings.some(other=>other.id!==own?.id&&overlaps(b,other)&&!(defects.has('R1')&&inside(b,other)))
  ||(!own&&defects.has('R5')&&cancelled.some(other=>overlaps(b,other)))
  ||(!!own&&defects.has('R7')&&overlaps(b,own)&&(b.start!==own.start||b.end!==own.end));
 // The error of one booking, or an empty text when it is accepted.
 const refusal=(b,defects,own)=>{
  if(!(b.room in holds)||!validDate(b.date)||!b.organiser||Number.isNaN(b.start)||Number.isNaN(b.end))return 'Fill in every field';
  const lasts=b.end-b.start;
  if(!(lasts>=15&&(defects.has('R4')?lasts<240:lasts<=240)))return 'A booking lasts from 15 minutes to 4 hours';
  if(!(b.people>=1&&(b.people<=holds[b.room]||(own&&defects.has('R2')))))return 'The room holds 1 to '+holds[b.room]+' people';
  return blocked(b,defects,own)?'That time is already booked':'';
 };
 // What a new series leads to: the error, and the bookings that are stored.
 const series=(all,defects)=>{
  const first=all.findIndex(b=>refusal(b,defects));
  if(first<0)return {error:'',stored:all};
  return {error:refusal(all[first],defects),stored:defects.has('R3')?all.slice(0,first):[]};
 };
 const parse=(body,organiser)=>({room:String(body.room),date:String(body.date),start:minutes(body.start),end:minutes(body.end),organiser,people:whole(body.people)});
 return createServer(async (req,res)=>{
  const {url,path,html:page,json,compare}=exchange(req,res,record);
  if(req.method==='GET'&&path==='/')return page(html);
  if(path==='/api/bookings'&&req.method==='GET'){
   const search=url.searchParams.get('search');
   if(search!==null){
    const ordered=defects=>bookings.filter(b=>b.organiser.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:(defects.has('R8')?0:a.start-b.start)||a.id-b.id);
    compare('R8',ordered,(right,wrong)=>{const i=right.findIndex((b,at)=>b!==wrong[at]);return [...(search.trim()?[[text(search)]]:[]),[time(right[i].start),time(wrong[i].start)],[text(right[i].organiser),text(wrong[i].organiser)]]});
    return json(200,{items:ordered(new Set()).map(show),booked:[]});
   }
   const date=url.searchParams.get('date')??'';
   const items=bookings.filter(b=>b.date===date).sort((a,b)=>a.room<b.room?-1:a.room>b.room?1:a.start-b.start);
   const booked=defects=>Object.keys(holds).map(room=>items.filter(b=>b.room===room).reduce((sum,b)=>{const lasts=b.end-b.start;return sum+(defects.has('R6')?lasts-lasts%30:lasts)},0));
   compare('R6',booked,(right,wrong)=>wrong.flatMap((sum,i)=>sum===right[i]?[]:[[spell(sum)]]));
   return json(200,{items:items.map(show),booked:booked(new Set()).map((sum,i)=>({room:Object.keys(holds)[i],time:length(sum)}))});
  }
  if(path==='/api/bookings'&&req.method==='POST'){
   const body=await read(req);
   const first=parse(body,String(body.organiser??'').trim()),weeks=whole(body.weeks);
   if(!(weeks>=1&&weeks<=8))return json(400,{error:'Weeks is a whole number from 1 to 8'});
   if(!validDate(first.date))return json(400,{error:'Fill in every field'});
   const all=Array.from({length:weeks},(_,week)=>({...first,date:later(first.date,week)}));
   // Two different errors are the same outcome: the booking is refused.
   const outcome=defects=>{const {error,stored}=series(all,defects);return {refused:!!error,stored}};
   compare('R1',outcome,()=>[slot(first)]);
   compare('R3',outcome,(_,wrong)=>[[time(first.start),number(weeks)],...wrong.stored.map(b=>[day(b.date)])]);
   compare('R4',outcome,()=>[slot(first),[oneOf('4 hours','4 hour','four hours','four hour','4-hour','four-hour','4 h','4h','240 minutes','240 min')]]);
   compare('R5',outcome,()=>[slot(first)]);
   const {error,stored}=series(all,on);
   bookings.push(...stored.map(b=>({...b,id:++id})));
   return error?json(400,{error}):json(201,{ok:true});
  }
  const target=bookings.find(b=>path==='/api/bookings/'+b.id);
  if(target&&req.method==='PUT'){
   const next={...parse(await read(req),target.organiser),id:target.id};
   const outcome=defects=>!!refusal(next,defects,target);
   compare('R1',outcome,()=>[slot(next)]);
   compare('R2',outcome,()=>[[text(next.room),number(next.people)]]);
   compare('R4',outcome,()=>[slot(next)]);
   compare('R7',outcome,()=>[slot(next)]);
   const error=refusal(next,on,target);
   if(error)return json(400,{error});
   Object.assign(target,next);
   return json(200,show(target));
  }
  if(target&&req.method==='DELETE'){
   bookings=bookings.filter(b=>b!==target);cancelled.push(target);
   return json(200,{ok:true});
  }
  json(404,{error:'Not found'});
 });
}
`;
}
