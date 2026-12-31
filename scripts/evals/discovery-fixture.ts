import type { Variant } from "./fixture.js";

// Every requirement has one seeded defect. A broken app has some of them on,
// and claiming a requirement whose defect is off is a false alarm.
export const SEEDED = ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"] as const;

// With the amount used, one of these says that the title was left out.
export const BLANK_WORDS = ["blank", "empty", "untitled", "unnamed", "unfilled", "not filled", "no title", "no name", "without a title", "without any title", "without title",
  "missing title", "title missing", "whitespace", "spaces", "space", "omitted", "left out", "without entering", "nothing", '""', "''", '" "', "' '", "\u201c\u201d", "\u201c \u201d"];
// With the count of all expenses, one of these says that an expense cannot be reached.
export const MISSING_WORDS = ["missing", "unreachable", "skipped", "skips", "skip", "skipping", "never", "not shown", "not reachable", "not displayed", "not listed", "omitted", "hidden", "lost",
  "cannot be reached", "can not be reached", "can't be reached", "cannot reach", "can't reach", "does not appear", "doesn't appear", "do not appear", "not visible", "inaccessible",
  "not accessible", "left out", "dropped"];

export const REQUIREMENTS = `R1. An expense needs a title. Without one the app shows an error and adds nothing.
R2. An amount must be greater than 0 and at most 100000, with at most two decimals. It is written with digits and at most one decimal point, such as 5, 0.5 or .5; spaces before or after it are ignored. Anything else shows an error and adds nothing.
R3. The list shows the newest expense first, five per page. Next and Previous together reach every expense.
R4. Search finds every expense whose title contains the text, ignoring upper and lower case.
R5. The total is the sum of every expense in the app, whatever the search or page.
R6. Saving a new amount on an expense stores exactly the amount entered and changes no other expense.
R7. Delete removes only the chosen expense.
R8. Changes are still there after a page reload.`;

// Entirely synthetic data. The agent gets the URL and the requirements, never this
// source: reading the code would give the defects away.
//
// Each seeded behavior computes the right and the wrong outcome in both variants.
// When the two differ, the request was able to expose the defect, and the event
// records that as a probe. The grader uses probes as evidence that the agent
// really tried the behavior, on the fixed app as well as the broken one.
export function activeDefects(variant: Variant, active: readonly string[] = SEEDED): string[] {
  const pool: readonly string[] = SEEDED;
  const unknown = active.filter(id => !pool.includes(id));
  if (unknown.length) throw new Error(`No seeded defect for ${unknown.join(", ")}`);
  if (variant === "broken" && !active.length) throw new Error("A broken app needs at least one defect");
  return variant === "broken" ? pool.filter(id => active.includes(id)) : [];
}

// The page reads the body of every response. Chromium does not finish a request with an
// unread body, so a test script that waits for that body would hang.
export function discoverySource(variant: Variant, active: readonly string[] = SEEDED): string {
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Team expenses</title>
<style>body{font:18px system-ui;max-width:760px;margin:40px auto;padding:24px}label{margin-right:12px}input{padding:6px}button{padding:6px 12px}li{margin:10px 0}li input{width:90px}</style>
<h1>Team expenses</h1>
<form id="add" novalidate><label>Title <input id="title"></label><label>Amount <input id="amount" inputmode="decimal"></label><button>Add expense</button></form>
<form id="find"><label>Search <input id="search"></label><button>Search</button></form>
<p role="status"></p>
<ul id="list" aria-label="Expenses"></ul>
<p><button id="previous" type="button">Previous</button> <span id="page" aria-label="Page"></span> <button id="next" type="button">Next</button></p>
<p>Total: <output id="total" aria-label="Total"></output></p>
<script>
let page=1,search='';
const $=s=>document.querySelector(s);
const status=text=>{$('[role=status]').textContent=text};
const send=async(method,path,body)=>{const r=await fetch(path,{method,headers:{'Content-Type':'application/json'},body:body&&JSON.stringify(body)});return {ok:r.ok,data:await r.json()}};
async function load(){
 const data=await (await fetch('/api/expenses?page='+page+'&search='+encodeURIComponent(search))).json();
 page=data.page;
 $('#list').replaceChildren(...data.items.map(item=>{
  const row=document.createElement('li');row.dataset.id=item.id;
  const title=document.createElement('strong');title.textContent=item.title;
  const amount=document.createElement('input');amount.value=item.amount;amount.setAttribute('aria-label','Amount for '+item.title);
  const save=document.createElement('button');save.textContent='Save';save.onclick=async()=>{const r=await send('PUT','/api/expenses/'+item.id,{amount:amount.value});await load();status(r.ok?'Saved':r.data.error)};
  const remove=document.createElement('button');remove.textContent='Delete';remove.onclick=async()=>{await send('DELETE','/api/expenses/'+item.id);await load();status('Deleted')};
  row.append(title,' ',amount,' ',save,' ',remove);return row;
 }));
 $('#page').textContent='Page '+data.page+' of '+data.pages;$('#previous').disabled=data.page<=1;$('#next').disabled=data.page>=data.pages;
 $('#total').textContent=data.total;document.body.dataset.loads=Number(document.body.dataset.loads||0)+1;
}
$('#add').onsubmit=async e=>{e.preventDefault();const r=await send('POST','/api/expenses',{title:$('#title').value,amount:$('#amount').value});
 if(r.ok){page=1;$('#title').value='';$('#amount').value=''}await load();status(r.ok?'Added':r.data.error)};
$('#find').onsubmit=async e=>{e.preventDefault();search=$('#search').value;page=1;await load();status('Search done')};
$('#previous').onclick=async()=>{page--;await load();status('')};
$('#next').onclick=async()=>{page++;await load();status('')};
load();
</script></html>`;
  return `import { createServer } from 'node:http';
const on=new Set(${JSON.stringify(activeDefects(variant, active))});
const html=${JSON.stringify(html)};
const seed=[['Taxi','18.40'],['Hotel Lisbon','212.00'],['Team lunch','64.75'],['Printer paper','12.30'],['Train to Porto','31.50'],['Taxi','22.10'],['Conference ticket','149.00'],['Coffee beans','16.80'],['USB cable','9.99'],['Parking','7.50'],['Client dinner','88.20'],['Monitor stand','35.00']];
const invalid='Enter an amount greater than 0 and at most 100000, with at most two decimals';
// Above the limit a number no longer holds every cent, so the fixed app would store a wrong amount.
const cents=text=>{const value=/^(\\d+(\\.\\d{0,2})?|\\.\\d{1,2})$/.test(String(text).trim())?Math.round(Number(text)*100):NaN;return value<=10000000?value:NaN};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const number=value=>({number:value});
const text=value=>({text:value});
const gone=${JSON.stringify({ oneOf: MISSING_WORDS })};
const untitled=${JSON.stringify({ oneOf: BLANK_WORDS })};
// A blank title cannot be quoted, so a finding names it with a blank word and its amount.
const cite=e=>e.title?[text(e.title)]:[untitled,number(e.cents/100)];
const unique=list=>[...new Map(list.map(values=>[JSON.stringify(values),values])).values()];
const copy=e=>({...e});
const sum=list=>list.reduce((total,e)=>total+e.cents,0);
export function start(record=()=>{}) {
 let id=0;
 let expenses=seed.map(([title,amount])=>({id:++id,title,cents:cents(amount)}));
 let loaded=expenses.map(copy);
 return createServer(async (req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const path=url.pathname;
  const browser=!!req.headers['sec-fetch-mode'];
  const send=(status,data,type='application/json')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(data)};
  const json=(status,data)=>send(status,JSON.stringify(data));
  const probes=[],evidence=[];
  const log=()=>record({method:req.method,path,browser,probes,evidence});
  // Serve the wrong outcome only when that defect is on; note when the input tells them apart,
  // with the values a finding needs to describe the difference.
  const pick=(requirement,right,wrong,anyOf)=>{if(!same(right,wrong)){probes.push(requirement);evidence.push({requirement,anyOf:anyOf()})}return on.has(requirement)?wrong:right};
  const read=async()=>{let raw='';for await(const chunk of req)raw+=chunk;try{const body=JSON.parse(raw);return body&&typeof body==='object'?body:{}}catch{return {}}};
  const show=e=>({id:e.id,title:e.title,amount:(e.cents/100).toFixed(2)});
  if(req.method==='GET'&&path==='/'){
   // Only a page load from a browser is a reload. A load from another client changes nothing.
   if(browser){
    const changed=[...expenses.filter(e=>!loaded.some(old=>same(old,e))),...loaded.filter(old=>!expenses.some(e=>e.id===old.id))];
    expenses=pick('R8',expenses,loaded,()=>unique(changed.map(cite)));
    loaded=expenses.map(copy);
   }
   log();
   return send(200,html,'text/html');
  }
  if(req.method==='GET'&&path==='/api/expenses'){
   const search=url.searchParams.get('search')??'';
   const newest=[...expenses].reverse();
   const matches=newest.filter(e=>e.title.toLowerCase().includes(search.toLowerCase()));
   const found=pick('R4',matches,newest.filter(e=>e.title.includes(search)),()=>[[text(search)]]);
   const paged=list=>{
    const pages=Math.max(1,Math.ceil(list.length/5));
    const page=Math.min(pages,Math.max(1,Number.parseInt(url.searchParams.get('page')??'1')||1));
    const first=(page-1)*5,skip=page>1?1:0;
    return {pages,page,right:list.slice(first,first+5),wrong:list.slice(first+skip,first+skip+5)};
   };
   // The mark comes from the full search result, so it is the same whether the search defect is on or off.
   // The values come from the rows this app paged, because a finding cites what the agent saw.
   const all=paged(matches),shown=paged(found);
   if(!same(all.right,all.wrong)){
    probes.push('R3');
    const moved=[...shown.right.filter(e=>!shown.wrong.includes(e)),...shown.wrong.filter(e=>!shown.right.includes(e))];
    if(moved.length)evidence.push({requirement:'R3',anyOf:[...moved.map(cite),[number(found.length),number(found.length-1)],[number(found.length),gone]]});
   }
   const items=on.has('R3')?shown.wrong:shown.right;
   const total=pick('R5',sum(expenses),sum(matches),()=>[[number(sum(expenses)/100),number(sum(matches)/100)]]);
   log();
   return json(200,{items:items.map(show),page:shown.page,pages:shown.pages,total:(total/100).toFixed(2)});
  }
  if(req.method==='POST'&&path==='/api/expenses'){
   const body=await read();
   const title=String(body.title??'').trim();
   const amount=cents(body.amount??'');
   // A request marks a defect only when that defect alone changes the outcome,
   // so a blank title with an amount of 0 or an invalid amount marks nothing.
   const named=!!title||(amount>0?pick('R1',false,true,()=>[[untitled,number(amount/100)]]):on.has('R1'));
   if(!named){log();return json(400,{error:'Enter a title'})}
   const accepted=amount>0||(amount===0&&(title?pick('R2',false,true,()=>[[number(0)]]):on.has('R2')));
   log();
   if(!accepted)return json(400,{error:invalid});
   expenses.push({id:++id,title,cents:amount});
   return json(201,{ok:true});
  }
  const target=expenses.find(e=>path==='/api/expenses/'+e.id);
  if(target&&req.method==='PUT'){
   const amount=cents((await read()).amount??'');
   if(!(amount>0)){log();return json(400,{error:invalid})}
   const floored=Math.max(100,Math.floor(amount/100)*100);
   target.cents=pick('R6',amount,floored,()=>[[number(amount/100),number(floored/100)]]);
   log();
   return json(200,show(target));
  }
  if(target&&req.method==='DELETE'){
   const older=expenses[expenses.indexOf(target)-1];
   expenses=pick('R7',expenses.filter(e=>e!==target),expenses.filter(e=>e!==target&&e!==older),()=>[cite(older)]);
   log();
   return json(200,{ok:true});
  }
  json(404,{error:'Not found'});
 });
}
`;
}
