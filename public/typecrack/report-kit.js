// Report building blocks shared by the server and the page. Pure: no DOM, network, clock or storage.
// Every table is {id,group,title,note,columns:[{label,format}],rows:[[...]]}. A value that was not measured is null, never 0.
export const finite=v=>typeof v==='number'&&Number.isFinite(v);
const nums=values=>values.filter(finite);
export const total=values=>nums(values).reduce((a,b)=>a+b,0);
export const average=values=>{const v=nums(values);return v.length?total(v)/v.length:null;};
export function quantileOf(values,p){const v=nums(values).sort((a,b)=>a-b);if(!v.length)return null;const i=(v.length-1)*p,lo=Math.floor(i),hi=Math.ceil(i);return v[lo]+(v[hi]-v[lo])*(i-lo);}
export const ratio=(n,d)=>d?n/d:null;
/** 95% Wilson interval as [lower,upper]; null without observations. */
export function interval(k,n,z=1.96){if(!n)return null;const p=k/n,d=1+z*z/n,c=(p+z*z/(2*n))/d,r=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d;return [Math.max(0,c-r),Math.min(1,c+r)];}
/** Combines per-match summaries {n,mean,min,max}. Percentiles cannot be combined this way, so none are given. */
export function pool(list){const v=list.filter(d=>d&&d.n>0&&finite(d.mean)),n=total(v.map(d=>d.n));
  return {n,mean:n?total(v.map(d=>d.mean*d.n))/n:null,min:n?Math.min(...nums(v.map(d=>d.min))):null,max:n?Math.max(...nums(v.map(d=>d.max))):null};}
export const SOURCE_NAMES={jev:'Jev',forced:'Forced by the rules, not a Jev choice',fallback:'Fallback, not Jev',local:'Local solver, not Jev',none:'No opponent moves'};
export const col=(label,format='text')=>({label,format});
const table=(id,group,title,note,columns,rows)=>({id,group,title,note,columns,rows});
export const keysOf=(rows,key)=>[...new Set(rows.map(key))].sort((a,b)=>String(a).localeCompare(String(b)));
export function tally(rows){
  const done=rows.filter(r=>r.status==='finished'),of=result=>done.filter(r=>r.result===result).length,wins=of('win');
  return {started:rows.length,finished:done.length,wins,losses:of('loss'),draws:of('draw'),winRate:ratio(wins,done.length),interval:interval(wins,done.length),
    you:average(done.map(r=>r.you)),opp:average(done.map(r=>r.opp)),durationMs:quantileOf(done.map(r=>r.durationMs),.5)};
}
const record=t=>`${t.wins}–${t.losses}${t.draws?`–${t.draws}`:''}`;
export function cohorts(id,group,title,rows,key,{names={},note='',unit='moves'}={}){
  return table(id,group,title,note,[col('Group'),col('Started','int'),col('Finished','int'),col('W–L(–D)'),col('Win rate','pct'),col('95% interval','range'),col(`Your ${unit}`,'num'),col(`Opponent ${unit}`,'num'),col('Median duration','dur')],
    keysOf(rows,key).map(k=>{const t=tally(rows.filter(r=>key(r)===k));return [names[k]??String(k),t.started,t.finished,record(t),t.winRate,t.interval,t.you,t.opp,t.durationMs];}));
}
export function endings(rows,names={}){
  const done=rows.filter(r=>r.status==='finished');
  return table('endings','overview','How matches ended','Share of finished matches in this selection.',[col('Ending'),col('Result'),col('Matches','int'),col('Share','pct')],
    keysOf(done,r=>`${r.reason}|${r.result}`).map(k=>{const [reason,result]=k.split('|'),n=done.filter(r=>`${r.reason}|${r.result}`===k).length;return [names[reason]??reason,{win:'Win',loss:'Loss',draw:'Draw'}[result]??result,n,n/done.length];}));
}
const newestFirst=(a,b)=>(b.finishedAt-a.finishedAt)||String(b.id).localeCompare(String(a.id));
export function recentForm(rows){
  const done=rows.filter(r=>r.status==='finished').sort(newestFirst);
  return table('form','overview','Recent form','The newest finished matches in this selection.',[col('Last'),col('Matches','int'),col('W–L(–D)'),col('Win rate','pct'),col('95% interval','range')],
    [5,10,20,50,100].filter((n,i,all)=>i===0||done.length>all[i-1]).map(n=>{const t=tally(done.slice(0,n));return [`${n} matches`,t.finished,record(t),t.winRate,t.interval];}));
}
export function streaks(rows){let current=0,best=0;for(const r of rows.filter(r=>r.status==='finished').sort(newestFirst).reverse()){current=r.result==='win'?current+1:0;best=Math.max(best,current);}return {current,best};}
/** One point per UTC day, or per UTC week (Monday) once the selection spans more than 60 days. */
export function trend(rows,decisions=null){
  const at=rows.map(r=>r.createdAt).filter(finite);if(!at.length)return {unit:'day',points:[]};
  const day=86400000,weekly=Math.max(...at)-Math.min(...at)>60*day;
  const key=t=>{const d=new Date(t);if(weekly)d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return d.toISOString().slice(0,10);};
  const own=new Map(rows.map(r=>[r.id,key(r.createdAt)]));
  return {unit:weekly?'week':'day',points:keysOf(rows,r=>key(r.createdAt)).map(k=>{
    const group=rows.filter(r=>key(r.createdAt)===k),t=tally(group),jev=decisions?.filter(d=>d.source==='jev'&&own.get(d.matchId)===k);
    const n=total(group.map(r=>r.jev.jev)),judged=jev?.filter(d=>d.best!==null);
    return {key:k,started:t.started,finished:t.finished,winRate:t.winRate,you:t.you,jevDecisions:n,confidence:pool(group.map(r=>r.jev.confidence)).mean,
      latencyMs:jev?quantileOf(jev.map(d=>d.latencyMs),.5):pool(group.map(r=>r.jev.latency)).mean,best:judged?ratio(judged.filter(d=>d.best).length,judged.length):null,
      fallbacks:total(group.map(r=>r.jev.fallback)),failedAttempts:total(group.map(r=>r.jev.failed))};})};
}
const errorTable=rows=>{
  const counts={},attempts=total(rows.map(r=>r.jev.attempts));for(const r of rows)for(const [k,n] of Object.entries(r.jev.errors??{}))counts[k]=(counts[k]??0)+n;
  return table('errors','decisions','Jev request errors','Share of every recorded request to Jev, retries included. A failed request is not a Jev decision.',[col('Error'),col('Requests','int'),col('Share of requests','pct')],
    Object.entries(counts).sort((a,b)=>b[1]-a[1]).map(([k,n])=>[k.replaceAll('_',' '),n,ratio(n,attempts)]));
};
/** Community rows hold per-match summaries only, so this never needs or exposes another player's turns. */
export function pooledDecisionTables(rows,names){
  return [table('jev-pooled','decisions','Jev by difficulty','Combined from per-match summaries, weighted by decisions. Forced and fallback moves are left out of confidence and latency.',
    [col('Difficulty'),col('Matches','int'),col('Jev decisions','int'),col('Forced moves','int'),col('Fallback moves','int'),col('Mean confidence','pct'),col('Mean latency','ms'),col('Slowest','ms'),col('Requests','int'),col('Failed requests','int')],
    keysOf(rows,r=>r.difficulty).map(k=>{const g=rows.filter(r=>r.difficulty===k),c=pool(g.map(r=>r.jev.confidence)),l=pool(g.map(r=>r.jev.latency)),s=f=>total(g.map(r=>r.jev[f]));
      return [names[k]??k,g.length,s('jev'),s('forced'),s('fallback'),c.mean,l.mean,l.max,s('attempts'),s('failed')];})),errorTable(rows)];
}
const BANDS=[[0,.2],[.2,.4],[.4,.6],[.6,.8],[.8,1.01]];
export function decisionTables(rows,decisions,{names,bestNote}){
  const jev=decisions.filter(d=>d.source==='jev'),judged=list=>list.filter(d=>d.best!==null),best=list=>judged(list).filter(d=>d.best).length;
  const rate=list=>[judged(list).length,best(list),ratio(best(list),judged(list).length),interval(best(list),judged(list).length)];
  const times=list=>[.5,.9,.95,.99].map(p=>quantileOf(list.map(d=>d.latencyMs),p));
  const latency=[col('Decisions','int'),col('p50','ms'),col('p90','ms'),col('p95','ms'),col('p99','ms')],quality=[col('With evidence','int'),col('Matched best evidence','int'),col('Match rate','pct'),col('95% interval','range')];
  return [
    table('sources','decisions','Who made the opponent’s moves','Only the Jev row counts as a Jev decision anywhere in Reports.',[col('Source'),col('Moves','int'),col('Share','pct'),col('Mean options','num'),...latency.slice(1)],
      keysOf(decisions,d=>d.source).map(k=>{const g=decisions.filter(d=>d.source===k);return [SOURCE_NAMES[k]??k,g.length,g.length/decisions.length,average(g.map(d=>d.candidates)),...times(g)];})),
    table('quality','decisions','Jev decision quality by difficulty',bestNote,[col('Difficulty'),col('Measure'),col('Jev decisions','int'),...quality,col('Mean shortfall','num3'),col('Largest shortfall','num3')],
      keysOf(jev,d=>`${d.difficulty}|${d.metric??'not recorded'}`).map(k=>{const [difficulty,metric]=k.split('|'),g=jev.filter(d=>`${d.difficulty}|${d.metric??'not recorded'}`===k),short=nums(g.map(d=>d.regret));
        return [names[difficulty]??difficulty,metric,g.length,...rate(g),average(short),short.length?Math.max(...short):null];})),
    table('confidence','decisions','Jev confidence against decision quality','Confidence is how concentrated Jev’s answer was. It is not a chance of winning.',[col('Confidence'),col('Jev decisions','int'),...quality],
      [...BANDS.map(([a,b])=>[`${a*100}% to ${Math.min(100,Math.round(b*100))}%`,jev.filter(d=>finite(d.confidence)&&d.confidence>=a&&d.confidence<b)]),['Not recorded',jev.filter(d=>!finite(d.confidence))]].filter(([label,g])=>g.length||label!=='Not recorded').map(([label,g])=>[label,g.length,...rate(g)])),
    table('latency','decisions','Jev latency by difficulty and retries','Whole decision time as the server measured it, retries included.',[col('Difficulty'),col('Requests used'),...latency],
      keysOf(jev,d=>`${d.difficulty}|${d.attempts??'not recorded'}`).map(k=>{const [difficulty,n]=k.split('|'),g=jev.filter(d=>`${d.difficulty}|${d.attempts??'not recorded'}`===k);return [names[difficulty]??difficulty,n,g.length,...times(g)];})),
    errorTable(rows),
    table('models','decisions','Model and prompt versions','',[col('Model'),col('Prompt'),col('Jev decisions','int'),col('Mean confidence','pct'),...quality],
      keysOf(jev,d=>`${d.model??'not recorded'}|${d.prompt??'not recorded'}`).map(k=>{const [model,prompt]=k.split('|'),g=jev.filter(d=>`${d.model??'not recorded'}|${d.prompt??'not recorded'}`===k);return [model,prompt,g.length,average(g.map(d=>d.confidence)),...rate(g)];}))
  ];
}
/** Headline figures. Each one names its own sample size. */
export function headline(rows,decisions,unit){
  const t=tally(rows),s=streaks(rows),jev=decisions?.filter(d=>d.source==='jev'),judged=jev?.filter(d=>d.best!==null),c=pool(rows.map(r=>r.jev.confidence)),l=pool(rows.map(r=>r.jev.latency));
  const n=total(rows.map(r=>r.jev.jev)),moves=n+total(rows.map(r=>r.jev.fallback+r.jev.forced+r.jev.local)),attempts=total(rows.map(r=>r.jev.attempts)),kpi=(label,value,format,note)=>({label,value,format,note});
  return [kpi('Finished matches',t.finished,'int',`${t.started} started`),kpi('Player win rate',t.winRate,'pct',`${record(t)} in ${t.finished} finished`),
    ...(decisions?[kpi('Win streak',s.current,'int',`Best ${s.best}`)]:[]),kpi(`Player ${unit}`,t.you,'num',`Mean of ${t.finished} finished; opponent ${t.opp===null?'not recorded':t.opp.toFixed(2)}`),
    kpi('Jev decisions',n,'int',`Of ${moves} opponent moves`),kpi('Mean Jev confidence',c.mean,'pct',`${c.n} decisions with confidence`),
    kpi(jev?'Median Jev latency':'Mean Jev latency',jev?quantileOf(jev.map(d=>d.latencyMs),.5):l.mean,'ms',jev?`${jev.length} decisions; p95 ${jev.length?Math.round(quantileOf(jev.map(d=>d.latencyMs),.95))+' ms':'not recorded'}`:`${l.n} decisions`),
    ...(judged?[kpi('Matched best evidence',ratio(judged.filter(d=>d.best).length,judged.length),'pct',`${judged.length} of ${jev.length} Jev decisions can be compared`)]:[]),
    kpi('Failed Jev requests',total(rows.map(r=>r.jev.failed)),'int',`Of ${attempts} requests`)];
}
export function select(rows,filter){
  const is=(value,wanted)=>!wanted||wanted==='all'||value===wanted;
  return rows.filter(r=>is(r.difficulty,filter.difficulty)&&is(r.mode,filter.mode)&&is(r.source,filter.source)&&is(r.starter,filter.starter)&&is(r.result??r.status,filter.result)&&is(r.place,filter.place)&&
    (!finite(filter.from)||r.createdAt>=filter.from)&&(!finite(filter.to)||r.createdAt<=filter.to));
}
