// Shared part of the generated bookings and checkout apps. It is plain JavaScript text,
// because the fixture runs as one generated module.
//
// `on` holds the defects of this app. An outcome is computed with a defect and without it,
// next to the other defects of this app. When the two differ, the request could show the
// defect to the agent, so it is recorded with the values that a finding needs.
export const SEEDED_SERVER = `
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const number=value=>({number:value});
const text=value=>({text:value});
const oneOf=(...values)=>({oneOf:values});
const plus=id=>new Set([...on,id]);
const minus=id=>new Set([...on].filter(other=>other!==id));
const read=async req=>{let raw='';for await(const chunk of req)raw+=chunk;try{const body=JSON.parse(raw);return body&&typeof body==='object'?body:{}}catch{return {}}};
function exchange(req,res,record){
 const url=new URL(req.url,'http://localhost');
 const probes=[],evidence=[];
 const send=(status,data,type)=>{record({method:req.method,path:url.pathname,browser:!!req.headers['sec-fetch-mode'],probes,evidence});res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(data)};
 return {url,path:url.pathname,html:data=>send(200,data,'text/html'),json:(status,data)=>send(status,JSON.stringify(data),'application/json'),
  // outcome(defects) must not change any state.
  compare:(requirement,outcome,anyOf)=>{const right=outcome(minus(requirement)),wrong=outcome(plus(requirement));if(!same(right,wrong)){probes.push(requirement);evidence.push({requirement,anyOf:anyOf(right,wrong)})}}};
}
`;
