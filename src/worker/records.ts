import type { EvidenceBook } from "../shared/types.ts";
import { reconcileBook, recordQuery, recordsCsv, validateBook } from "../shared/records.ts";

const root="https://raw.githubusercontent.com/misty-step/cloudpost/codex/public-record/";
const headers={"Access-Control-Allow-Origin":"*", "X-Content-Type-Options":"nosniff", "Cache-Control":"public, max-age=120"};
type Cache={data?:EvidenceBook;retry:number;loading?:Promise<void>};
const editions:{book:Cache;archive:Cache}={book:{retry:0},archive:{retry:0}};
const read=(file:string)=>fetch(root+file,{redirect:"manual",signal:AbortSignal.timeout(12000)});

async function load(key:keyof typeof editions) {
  const entry=editions[key];
  if(Date.now()>=entry.retry && !entry.loading){
    entry.loading=(async()=>{
      let updated=false;
      try {
        const response=await read(key+".json");
        if(!response.ok) return;
        const data=reconcileBook(validateBook(await response.json() as EvidenceBook));
        if(!data.run || (entry.data?.run && (entry.data.day>data.day || BigInt(entry.data.run)>BigInt(data.run)))) return;
        entry.data=data;
        updated=true;
      } catch { /* Keep the last complete publication with its own run and day. */ }
      finally { entry.retry=Date.now()+(updated?300000:30000); entry.loading=undefined; }
    })();
  }
  await entry.loading;
  return entry.data;
}

export function loadBook() {
  return load("book");
}

export function searchResponse(book:EvidenceBook,params:URLSearchParams) {
  const rows=recordQuery(reconcileBook(book).records,params);
  if(params.get("format")==="csv") return new Response(recordsCsv(rows),{headers:{...headers,
    "Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="cloudpost.csv"'}});
  const offset=Math.max(0,parseInt(params.get("offset")??"",10)||0);
  const limit=Math.max(1,Math.min(500,parseInt(params.get("limit")??"",10)||50));
  return Response.json({day:book.day,run:book.run,total:rows.length,
    records:params.get("format")==="json" ? rows : rows.slice(offset,offset+limit)},{headers});
}

export async function handleRecords(url:URL,live:boolean) {
  const unavailable=()=>Response.json({error:"publication_unavailable"},{status:503,headers:{"Access-Control-Allow-Origin":"*"}});
  if(!live) return unavailable();
  if(url.pathname==="/api/records"){
    const compact=url.searchParams.get("view")==="book";
    const data=await load(compact?"book":"archive");
    if(!data) return unavailable();
    return compact ? Response.json(data,{headers}) : searchResponse(data,url.searchParams);
  }
  try {
    const db=url.pathname==="/api/records.sqlite";
    const coverage=url.pathname==="/api/coverage";
    const response=await read(db?"cloudpost.sqlite":coverage?"coverage.json":"pilot.json");
    if(!response.ok) return unavailable();
    if(db) return new Response(response.body,{headers:{...headers,"Content-Type":"application/vnd.sqlite3",
      "Content-Disposition":'attachment; filename="cloudpost.sqlite"'}});
    if(coverage) {
      const release=await response.json() as {run:string;byState:unknown[];targets:unknown[]};
      if(!/^\d+$/.test(release.run)||release.byState?.length!==51||!Array.isArray(release.targets)) return unavailable();
      return Response.json(release,{headers});
    }
    const pilot=await response.json() as {run:string;projects:unknown[]};
    if(!/^\d+$/.test(pilot.run)||pilot.projects?.length!==10) return unavailable();
    return Response.json(pilot,{headers});
  } catch { return unavailable(); }
}
