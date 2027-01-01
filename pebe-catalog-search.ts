/** PeBe Play — search only. Never exposes API tokens or writes to the catalogue. */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
};
type Row = { key: string; title: string; original: string; type: "serie"|"película"; year: number|null; genre: string; detail: string; synopsis: string; poster: string; imdb_url: string; platform: string; info: string; provider: string; language?: string; tmdb_score?: number; };
const reply = (x: unknown, status=200) => new Response(JSON.stringify(x), {status, headers:CORS});
const str = (v: unknown, n=2000) => typeof v==="string" ? v.trim().slice(0,n) : "";
const https = (v: unknown) => {try {const u=new URL(String(v));return u.protocol==="https:"?u.href:""}catch{return ""}};
const year = (v: unknown) => {const y=Number(str(v).slice(0,4));return y>=1880&&y<=2100?y:null};
const imdb = (v: unknown) => typeof v==="string"&&/^tt[0-9]+$/.test(v)?"https://www.imdb.com/title/"+v+"/":"";
const plain = (v: unknown) => str(v,8000).replace(/<[^>]*>/g," ").replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g,x=>({"&amp;":"&","&lt;":"<","&gt;":">","&quot;":'"',"&apos;":"'", "&#39;":"'", "&nbsp;":" "}[x]||" ")).replace(/\s+/g," ").trim().slice(0,2000);
async function get(url:string, headers:Record<string,string>={}) {
  const r=await fetch(url,{headers,signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error("Fuente no disponible ("+r.status+")");
  return await r.json();
}
const image=(x:unknown)=>typeof x==="string"&&/^\/[A-Za-z0-9_.-]+$/.test(x)?"https://image.tmdb.org/t/p/w342"+x:"";
const tmdbToken=()=>Deno.env.get("TMDB_READ_ACCESS_TOKEN")||"";
async function tmdb(path:string, params:Record<string,string>) {
  const q=new URLSearchParams(params);
  return get("https://api.themoviedb.org/3/"+path+"?"+q,{Authorization:"Bearer "+tmdbToken(),Accept:"application/json"});
}
function tmdbRow(x:any, mt:"movie"|"tv"):Row {
  const name=mt==="movie"?x.title:x.name, original=mt==="movie"?x.original_title:x.original_name;
  return {key:"tmdb:"+mt+":"+x.id,title:str(name,200),original:str(original,200),type:mt==="movie"?"película":"serie",year:year(mt==="movie"?x.release_date:x.first_air_date),genre:Array.isArray(x.genres)?x.genres.map((g:any)=>str(g.name,40)).filter(Boolean).join(" · ").slice(0,150):"",detail:mt==="movie"&&x.runtime?x.runtime+" min":mt==="tv"&&x.number_of_seasons?x.number_of_seasons+" temporadas":"",synopsis:str(x.overview),poster:image(x.poster_path),imdb_url:imdb(x.external_ids?.imdb_id||x.imdb_id),platform:"Por confirmar",info:"https://www.themoviedb.org/"+mt+"/"+x.id,provider:"TMDB",language:"es",...(Number(x.vote_count)>0&&Number.isFinite(x.vote_average)?{tmdb_score:Math.round(x.vote_average*10)/10}:{})};
}
async function tmdbSearch(q:string, type:string) {
  const endpoint=type==="all"?"search/multi":type==="serie"?"search/tv":"search/movie";
  const data=await tmdb(endpoint,{query:q,language:"es-ES",include_adult:"false",page:"1"});
  const rows:Row[]=(data.results||[]).filter((x:any)=>!x.adult&&(type!=="all"||["movie","tv"].includes(x.media_type))).slice(0,20).map((x:any)=>tmdbRow(x,type==="all"?x.media_type:type==="serie"?"tv":"movie")).filter((x:Row)=>x.title);
  return {rows,provider:"TMDB",warnings:[]};
}
async function tmdbDetails(key:string) {
  const m=/^tmdb:(movie|tv):([0-9]{1,10})$/.exec(key);if(!m||!tmdbToken())throw Error("Ficha no disponible");
  const x=await tmdb(m[1]+"/"+m[2],{language:"es-ES",append_to_response:"external_ids,watch/providers"});
  const row=tmdbRow(x,m[1] as "movie"|"tv");
  const es=x["watch/providers"]?.results?.ES;
  if(es){
    const labels=(v:any)=>Array.isArray(v)?[...new Set(v.map((p:any)=>str(p.provider_name,70)).filter(Boolean))].join(", "):"";
    const list=[labels(es.flatrate),labels(es.free)&&"Gratis: "+labels(es.free),labels(es.ads)&&"Con anuncios: "+labels(es.ads),labels(es.rent)&&"Alquiler: "+labels(es.rent),labels(es.buy)&&"Compra: "+labels(es.buy)].filter(Boolean);
    row.platform=list.join("; ").slice(0,150)||"Por confirmar";
  }
  return row;
}
async function tvmaze(q:string):Promise<Row[]> {
  const records=await get("https://api.tvmaze.com/search/shows?"+new URLSearchParams({q}));
  return (Array.isArray(records)?records:[]).slice(0,14).map(({show:s}:any)=>({key:"tvmaze:"+s.id,title:str(s.name,200),original:str(s.name,200),type:"serie" as const,year:year(s.premiered),genre:(s.genres||[]).join(" · ").slice(0,150),detail:s.averageRuntime?s.averageRuntime+" min / episodio":"",synopsis:plain(s.summary),poster:https(s.image?.medium||s.image?.original),imdb_url:imdb(s.externals?.imdb),platform:"Por confirmar",info:https(s.url),provider:"TVmaze",language:"en"})).filter((x:Row)=>x.title);
}
async function apple(q:string):Promise<Row[]> {
  const data=await get("https://itunes.apple.com/search?"+new URLSearchParams({term:q,country:"ES",media:"movie",entity:"movie",limit:"16"}));
  return (data.results||[]).filter((x:any)=>x.kind==="feature-movie"&&x.trackId&&x.trackName).slice(0,14).map((x:any)=>({key:"apple:"+x.trackId,title:str(x.trackName,200),original:"",type:"película" as const,year:year(x.releaseDate),genre:str(x.primaryGenreName,150),detail:x.trackTimeMillis?Math.round(x.trackTimeMillis/60000)+" min":"",synopsis:str(x.longDescription||x.shortDescription),poster:https(x.artworkUrl100),imdb_url:"",platform:"Por confirmar",info:https(x.trackViewUrl),provider:"Apple TV Store (España)"}));
}
async function fallback(q:string,type:string) {
  const requests:{name:string;run:Promise<Row[]>}[]=[];
  if(type!=="película")requests.push({name:"TVmaze",run:tvmaze(q)});
  if(type!=="serie")requests.push({name:"Apple TV Store",run:apple(q)});
  const res=await Promise.allSettled(requests.map(r=>r.run));
  const warnings:string[]=[];let rows:Row[]=[];
  res.forEach((v,i)=>{if(v.status==="fulfilled")rows.push(...v.value);else warnings.push(requests[i].name+" no ha respondido.")});
  return {rows,provider:"TVmaze / Apple TV Store",warnings};
}
Deno.serve(async req=>{
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});
  if(req.method!=="POST")return reply({error:"Método no permitido"},405);
  const authorization=req.headers.get("Authorization");
  const base=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY");
  if(!authorization?.startsWith("Bearer ")||!base||!anon)return reply({error:"Inicia sesión para buscar."},401);
  try{
    // Verify both the actual token and membership; no service-role key.
    const headers={Authorization:authorization,apikey:anon,"Content-Type":"application/json"};
    const auth=await fetch(base+"/auth/v1/user",{headers,signal:AbortSignal.timeout(7000)});
    if(!auth.ok)return reply({error:"Sesión caducada. Vuelve a entrar."},401);
    const allowed=await fetch(base+"/rest/v1/rpc/pebe_search_allowed",{method:"POST",headers,body:"{}",signal:AbortSignal.timeout(7000)});
    if(!allowed.ok||await allowed.json()!==true)return reply({error:"Cuenta no autorizada."},403);
    const body=await req.json();
    if(body.action==="detail"){
      if(typeof body.key!=="string"||!/^tmdb:(movie|tv):[0-9]{1,10}$/.test(body.key))return reply({error:"Ficha no válida."},400);
      return reply({row:await tmdbDetails(body.key)});
    }
    const q=str(body.query,101);const type=body.type;
    if(q.length<2||q.length>100||!["serie","película","all"].includes(type))return reply({error:"Escribe entre 2 y 100 caracteres."},400);
    if(tmdbToken()){
      try{return reply(await tmdbSearch(q,type));}
      catch{const result=await fallback(q,type);result.warnings.unshift("TMDB no disponible; se muestran fuentes alternativas.");return reply(result);}
    }
    return reply(await fallback(q,type));
  }catch{return reply({error:"No se ha podido consultar el buscador. Puedes añadir el título a mano."},502);}
});
