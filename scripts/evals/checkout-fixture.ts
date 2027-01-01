import { BLANK_WORDS, activeDefects } from "./discovery-fixture.js";
import type { Variant } from "./fixture.js";
import { SEEDED_SERVER } from "./seeded-server.js";

// The price rules work on each other, so most defects need a basket that is chosen for
// them, or an order of actions. A plain purchase of one product shows almost none.
//
// R7 is a defect of the page: the server sends the right delivery and total, and the page
// shows its own.
export const CHECKOUT_REQUIREMENTS = `R1. The basket never holds more of a product than its stock. Adding a product that is already in the basket adds to its line. A quantity is a whole number from 1. Anything else, and anything above the stock, is refused with an error and changes nothing.
R2. Green tea is three for the price of two: in every full group of three, one is free. The line shows the price after this offer. Goods is the sum of the lines.
R3. Coupon FIVE takes 5.00 off while Goods is at least 30.00. Below 30.00 the coupon stays in the basket, but takes nothing off.
R4. Coupon TENOFF takes 10% of Goods off. The discount is rounded to the nearest cent, and half a cent is rounded up.
R5. Place order lowers the stock of each product by the quantity ordered, empties the basket and removes the coupon.
R6. The basket has one coupon at most. A valid code, in capitals, replaces the current coupon. Any other code shows an error and changes nothing.
R7. Delivery costs 4.95. It is free when Goods minus the discount is at least 50.00. Total is Goods minus the discount plus delivery. An empty basket costs 0.00.
R8. Remove takes a whole line out of the basket. Undo puts the line that was removed last back exactly as it was. Undo is available until a product is added or an order is placed.`;

export function checkoutSource(variant: Variant, active?: readonly string[]): string {
  const defects = activeDefects(variant, active);
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Tea shop</title>
<style>body{font:17px system-ui;max-width:820px;margin:30px auto;padding:20px}td,th{padding:6px 14px 6px 0;text-align:left}input,button{padding:5px}input[type=number]{width:70px}dt{float:left;clear:left;width:110px}</style>
<h1>Tea shop</h1>
<table aria-label="Products"><thead><tr><th>Product</th><th>Price</th><th>Stock</th><th></th></tr></thead><tbody id="products"></tbody></table>
<p role="status"></p>
<h2>Basket</h2>
<table aria-label="Basket"><thead><tr><th>Product</th><th>Quantity</th><th>Line price</th><th></th></tr></thead><tbody id="lines"></tbody></table>
<p><button id="undo" type="button">Undo</button></p>
<form id="coupon"><label>Coupon code <input id="code"></label> <button>Apply</button> <span>Current coupon: <output id="current" aria-label="Current coupon"></output></span></form>
<dl><dt>Goods</dt><dd id="goods"></dd><dt>Discount</dt><dd id="discount"></dd><dt>Delivery</dt><dd id="delivery"></dd><dt>Total</dt><dd id="total"></dd></dl>
<button id="order" type="button">Place order</button>
<script>
const $=s=>document.querySelector(s);
const status=text=>{$('[role=status]').textContent=text};
const cell=content=>{const td=document.createElement('td');td.append(content);return td};
const button=(text,label,action)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.setAttribute('aria-label',label);b.onclick=action;return b};
async function act(done,method,path,body){const r=await fetch(path,{method,headers:{'Content-Type':'application/json'},body:body&&JSON.stringify(body)});const data=await r.json();await load();status(r.ok?done:data.error)}
async function load(){
 const data=await (await fetch('/api/shop')).json();
 $('#products').replaceChildren(...data.products.map(p=>{const tr=document.createElement('tr');const quantity=document.createElement('input');quantity.type='number';quantity.value=1;quantity.setAttribute('aria-label','Quantity of '+p.name);
  const add=document.createElement('td');add.append(quantity,' ',button('Add','Add '+p.name,()=>act('Added','POST','/api/basket',{name:p.name,quantity:quantity.value})));tr.append(cell(p.name),cell(p.price),cell(p.stock),add);return tr}));
 $('#lines').replaceChildren(...data.lines.map(l=>{const tr=document.createElement('tr');tr.append(cell(l.name),cell(l.quantity),cell(l.price),cell(button('Remove','Remove '+l.name,()=>act('Removed','DELETE','/api/basket',{name:l.name}))));return tr}));
 const goods=Math.round(data.goods*100),discount=Math.round(data.discount*100),delivery=!data.lines.length||${defects.includes("R7") ? "goods" : "goods-discount"}>=5000?0:495;
 data.delivery=(delivery/100).toFixed(2);data.total=((goods-discount+delivery)/100).toFixed(2);
 for(const id of ['goods','discount','delivery','total'])$('#'+id).textContent=data[id];
 $('#current').textContent=data.coupon||'none';$('#undo').disabled=!data.undo;$('#order').disabled=!data.lines.length;
 document.body.dataset.loads=Number(document.body.dataset.loads||0)+1;
}
$('#undo').onclick=()=>act('Line is back','POST','/api/undo');
$('#order').onclick=()=>act('Order placed','POST','/api/order');
$('#coupon').onsubmit=e=>{e.preventDefault();act('Coupon applied','POST','/api/coupon',{code:$('#code').value})};
load();
</script></html>`;
  return `import { createServer } from 'node:http';
const on=new Set(${JSON.stringify(defects)});
const html=${JSON.stringify(html)};
const blank=${JSON.stringify({ oneOf: BLANK_WORDS })};
${SEEDED_SERVER}
// Prices are whole cents.
const catalog=[['Green tea',435,20],['Coffee beans',1245,10],['Mug',895,6],['Teapot',2450,4],['Honey',615,12]];
const money=cents=>(cents/100).toFixed(2);
const amount=cents=>number(cents/100);
const free=oneOf('free','no delivery','without delivery');
export function start(record=()=>{}) {
 const products=catalog.map(([name,price,stock])=>({name,price,stock}));
 let lines=[],coupon='',removed=null;
 // Coupon FIVE has taken money off since it was applied.
 let earned=false;
 const product=name=>products.find(p=>p.name===name);
 const price=defects=>{
  const priced=lines.map(l=>{const free=l.name==='Green tea'?(defects.has('R2')?Math.min(1,Math.floor(l.quantity/3)):Math.floor(l.quantity/3)):0;return {...l,price:(l.quantity-free)*product(l.name).price}});
  const goods=priced.reduce((sum,l)=>sum+l.price,0);
  const five=goods>=3000||(defects.has('R3')&&earned&&goods>=500);
  const discount=coupon==='FIVE'&&five?500:coupon==='TENOFF'?(defects.has('R4')?Math.floor(goods/10):Math.floor((goods+5)/10)):0;
  const delivery=!lines.length||(defects.has('R7')?goods:goods-discount)>=5000?0:495;
  return {lines:priced,goods,discount,delivery,total:goods-discount+delivery};
 };
 return createServer(async (req,res)=>{
  const {path,html:page,json,compare}=exchange(req,res,record);
  const body=req.method==='GET'?{}:await read(req);
  if(req.method==='GET'&&path==='/')return page(html);
  if(req.method==='GET'&&path==='/api/shop'){
   const totals=p=>[amount(p.total)];
   compare('R2',price,(right,wrong)=>{const at=wrong.lines.findIndex(l=>l.name==='Green tea');return [[amount(wrong.lines[at].price)],[amount(wrong.goods)],totals(wrong)]});
   compare('R3',price,(right,wrong)=>[[amount(wrong.goods),number(5)],totals(wrong)]);
   compare('R4',price,(right,wrong)=>[[amount(wrong.discount)],totals(wrong)]);
   compare('R7',price,(right,wrong)=>[totals(wrong),[amount(wrong.goods-wrong.discount),free],[amount(wrong.goods),free],[amount(wrong.goods-wrong.discount),number(4.95)],[amount(wrong.goods),number(4.95)]]);
   const now=price(minus('R7'));
   return json(200,{products:products.map(p=>({...p,price:money(p.price)})),lines:now.lines.map(l=>({...l,price:money(l.price)})),coupon,undo:!!removed,
    goods:money(now.goods),discount:money(now.discount),delivery:money(now.delivery),total:money(now.total)});
  }
  // The coupon counts from the prices the app works with, after each change.
  const changed=()=>{if(coupon!=='FIVE')earned=false;else if(price(on).goods>=3000)earned=true};
  if(req.method==='POST'&&path==='/api/basket'){
   const item=product(body.name),quantity=/^\\d+$/.test(String(body.quantity).trim())?Number(body.quantity):0;
   if(!item||quantity<1)return json(400,{error:'Enter a whole number from 1'});
   const line=lines.find(l=>l.name===item.name),held=line?line.quantity:0;
   const accepted=defects=>(defects.has('R1')?quantity:held+quantity)<=item.stock;
   compare('R1',accepted,()=>[[text(item.name),number(held+quantity)],[text(item.name),number(quantity),number(item.stock)]]);
   if(!accepted(on))return json(400,{error:'There are only '+item.stock+' in stock'});
   if(line)line.quantity+=quantity;else lines.push({name:item.name,quantity});
   removed=null;changed();
   return json(201,{ok:true});
  }
  if(req.method==='DELETE'&&path==='/api/basket'){
   const index=lines.findIndex(l=>l.name===body.name);
   if(index<0)return json(404,{error:'Not in the basket'});
   removed={index,line:lines[index]};lines=lines.filter((_,i)=>i!==index);changed();
   return json(200,{ok:true});
  }
  if(req.method==='POST'&&path==='/api/undo'){
   if(!removed)return json(400,{error:'Nothing to undo'});
   const {index,line}=removed;
   const back=defects=>({...line,quantity:defects.has('R8')?1:line.quantity});
   compare('R8',back,()=>[[text(line.name),number(line.quantity)]]);
   lines.splice(index,0,back(on));removed=null;changed();
   return json(200,{ok:true});
  }
  if(req.method==='POST'&&path==='/api/coupon'){
   const code=String(body.code??''),valid=code==='FIVE'||code==='TENOFF';
   const next=defects=>valid?code:defects.has('R6')?'':coupon;
   compare('R6',next,()=>[[code.trim()?text(code):blank]]);
   coupon=next(on);changed();
   return valid?json(200,{ok:true}):json(400,{error:'Unknown coupon code'});
  }
  if(req.method==='POST'&&path==='/api/order'){
   if(!lines.length)return json(400,{error:'The basket is empty'});
   const left=defects=>lines.map(l=>Math.max(0,product(l.name).stock-(defects.has('R5')?1:l.quantity)));
   compare('R5',left,(right,wrong)=>lines.flatMap((l,i)=>right[i]===wrong[i]?[]:[[text(l.name),number(wrong[i])],[text(l.name),number(l.quantity)]]));
   const stock=left(on);
   lines.forEach((l,i)=>{product(l.name).stock=stock[i]});
   lines=[];coupon='';removed=null;changed();
   return json(200,{ok:true});
  }
  json(404,{error:'Not found'});
 });
}
`;
}
