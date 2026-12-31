// Reports view. Loaded the first time a player opens Reports, so it never delays the game. Shared by the games as one file:
// each game passes its own filters, words and API calls. All text goes in as text nodes, never as HTML.
const h=(tag,attrs={},...kids)=>{const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(v==null||v===false)continue;if(k==='onclick'||k==='onchange'||k==='onsubmit')n.addEventListener(k.slice(2),v);else if(k==='class')n.className=v;else if(k==='value')n.value=v;else n.setAttribute(k,v===true?'':String(v));}
  n.append(...kids.flat().filter(k=>k!=null&&k!==false).map(k=>typeof k==='object'?k:document.createTextNode(String(k))));return n;};
const ok=v=>typeof v==='number'&&Number.isFinite(v),MISSING='Not recorded';
const num=(v,d)=>v.toLocaleString(undefined,{maximumFractionDigits:d}),clock=t=>new Date(t).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
const span=ms=>ms<1000?`${num(ms,0)} ms`:ms<60000?`${num(ms/1000,1)} s`:ms<3600000?`${num(ms/60000,1)} min`:`${num(ms/3600000,1)} h`;
export function show(value,format='text'){
  if(value===null||value===undefined||value==='')return '—';
  if(format==='range')return Array.isArray(value)?`${num(value[0]*100,1)}–${num(value[1]*100,1)}%`:'—';
  if(format==='text')return String(value);
  if(!ok(value))return '—';
  return {int:()=>num(value,0),num:()=>num(value,2),num3:()=>num(value,3),pct:()=>`${num(value*100,1)}%`,ms:()=>`${num(value,0)} ms`,dur:()=>span(value),time:()=>clock(value)}[format]?.()??String(value);
}
const NUMERIC=new Set(['int','num','num3','pct','ms','dur','range']);
function grid(caption,columns,rows,empty='Nothing recorded for this selection.'){
  if(!rows.length)return h('p',{class:'muted'},empty);
  return h('div',{class:'rp-scroll',tabindex:'0',role:'region','aria-label':caption},h('table',{class:'rp-table'},h('thead',{},h('tr',{},columns.map(c=>h('th',{scope:'col',class:NUMERIC.has(c.format)?'rp-n':null},c.label)))),
    h('tbody',{},rows.map(r=>h('tr',{},r.map((v,i)=>h(i?'td':'th',{scope:i?null:'row',class:NUMERIC.has(columns[i].format)?'rp-n':null},v&&typeof v==='object'&&!Array.isArray(v)?v:show(v,columns[i].format))))))));
}
const block=t=>h('section',{class:'rp-block'},h('h3',{},t.title),t.note?h('p',{class:'muted'},t.note):null,grid(t.title,t.columns,t.rows));
const facts=pairs=>h('dl',{class:'rp-facts'},pairs.map(([k,v,f])=>h('div',{},h('dt',{},k),h('dd',{},v===null||v===undefined?MISSING:show(v,f)))));
const TRENDS=[['winRate','Win rate','pct'],['finished','Finished matches','int'],['jevDecisions','Jev decisions','int'],['confidence','Mean Jev confidence','pct'],['latencyMs','Jev latency','ms'],['best','Matched best evidence','pct'],['failedAttempts','Failed Jev requests','int']];
function chart(trend,key){
  const [,name,format]=TRENDS.find(t=>t[0]===key),points=trend.points,W=640,H=190,L=58,B=26,values=points.map(p=>p[key]).filter(ok);
  if(!values.length)return h('p',{class:'muted'},`${name} was not recorded in this selection.`);
  const ns='http://www.w3.org/2000/svg',s=(tag,attrs,text)=>{const n=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(text!=null)n.textContent=text;return n;};
  const top=format==='pct'?1:Math.max(...values)||1,x=i=>points.length===1?(W+L)/2:L+8+i*(W-L-20)/(points.length-1),y=v=>H-B-v/top*(H-B-14);
  const svg=s('svg',{viewBox:`0 0 ${W} ${H}`,class:'rp-chart',role:'img','aria-label':`${name} by ${trend.unit}. The table below has every value.`});
  for(const part of [0,.5,1]){svg.append(s('line',{x1:L,x2:W-4,y1:y(top*part),y2:y(top*part),class:'rp-grid'}),s('text',{x:L-6,y:y(top*part)+4,'text-anchor':'end'},format==='int'&&top*part%1?'':show(top*part,format)));}
  let run=[];const flush=()=>{if(run.length>1)svg.append(s('polyline',{points:run.join(' '),class:'rp-line'}));run=[];};
  points.forEach((p,i)=>{if(!ok(p[key])){flush();return;}run.push(`${x(i)},${y(p[key])}`);const dot=s('circle',{cx:x(i),cy:y(p[key]),r:4,class:'rp-dot'});dot.append(s('title',{},`${p.key}: ${show(p[key],format)}, ${p.finished} finished matches`));svg.append(dot);});flush();
  svg.append(s('text',{x:x(0),y:H-6,'text-anchor':points.length===1?'middle':'start'},points[0].key));if(points.length>1)svg.append(s('text',{x:x(points.length-1),y:H-6,'text-anchor':'end'},points.at(-1).key));
  return svg;
}
export const REPORT_SECTIONS=['overview','players','matches','log','game'];
/** @param o {panel(name), filters, status, get(path), post(path,body), save(name,text,type), csv(rows), words, offline(), replay(id)} */
export function mountReports(o){
  const w=o.words,state={filter:{scope:'me'},section:'overview',data:null,key:null,page:0,metric:'winRate',log:null,turn:null,source:'jev',quality:'all',logPage:0,before:null},PAGE=25;let ticket=0;
  const say=(text,bad=false)=>{o.status.textContent=text;o.status.classList.toggle('rp-bad',bad);};
  const own=()=>state.filter.scope==='me';
  const fields={};
  const pick=(key,label,options,handler)=>{const box=h('select',{id:`rp-${key}`,onchange:handler},options.map(([value,text])=>h('option',{value},text)));fields[key]=box;return h('label',{class:'rp-field'},label,box);};
  const changed=key=>()=>{const v=fields[key].value;if(v&&v!=='all')state.filter[key]=v;else delete state.filter[key];state.page=state.logPage=0;state.before=null;if(key==='scope'){delete state.filter.player;state.log=null;}syncFilters();refresh();};
  const dates=['from','to'].map(key=>{const box=h('input',{type:'date',id:`rp-${key}`,onchange:()=>changed(key)()});fields[key]=box;return h('label',{class:'rp-field'},key==='from'?'From (UTC)':'To (UTC)',box);});
  const ownOnly=[],reset=()=>{const scope=state.filter.scope;state.filter={scope};state.page=state.logPage=0;state.before=null;for(const [k,box] of Object.entries(fields))if(k!=='scope')box.value=box.tagName==='SELECT'?'all':'';syncFilters();refresh();};
  o.filters.replaceChildren(pick('scope','Whose results',[['me','My record'],['world','World, ranked'],['server','My verified Discord server'],['channel','My verified Discord channel']],changed('scope')),
    ...w.filters.map(f=>{const node=pick(f.key,f.label,[['all','All'],...f.options],changed(f.key));if(f.ownOnly)ownOnly.push(node);return node;}),...dates,h('button',{type:'button',class:'quiet',onclick:reset},'Clear filters'));
  fields.scope.value='me';for(const f of w.filters)fields[f.key].value='all';
  function syncFilters(){for(const node of ownOnly)node.hidden=!own();}
  const query=()=>{const q=new URLSearchParams(state.filter);if(state.before)q.set('before',state.before);return q.toString();};
  // Rows from one scope or filter must never stay on screen, or in a hidden section, under another one.
  const wipe=()=>{state.data=state.key=null;for(const name of REPORT_SECTIONS)o.panel(name).replaceChildren();};
  async function refresh(force=false){
    const key=query(),mine=++ticket;if(!force&&state.key===key&&state.data){render();return;}
    wipe();say('Loading report…');o.panel(state.section).setAttribute('aria-busy','true');
    try{const data=await o.get(`/reports?${key}`);if(mine!==ticket)return;state.data=data;state.key=key;render();}
    catch(error){if(mine!==ticket)return;wipe();say(error.message,true);o.panel(state.section).replaceChildren(h('div',{class:'rp-empty'},h('p',{},error.message),own()?null:h('button',{type:'button',onclick:()=>{fields.scope.value='me';changed('scope')();}},'Show my record')));}
    finally{o.panel(state.section).removeAttribute('aria-busy');}
  }
  const coverage=d=>`${own()?'Your own stored matches':'Verified ranked results'}: ${num(d.coverage.selected,0)} selected from ${num(d.coverage.scanned,0)} read, ${num(d.coverage.stored,0)} stored.${d.coverage.partial?` Only ${num(d.coverage.limit,0)} at a time are read, so this is a part of the history.`:''} As of ${clock(d.asOf)}.`;
  function nothing(d){
    if(d.coverage.selected)return null;
    return h('div',{class:'rp-empty'},h('p',{},d.coverage.stored?'No matches fit these filters.':own()?'You have no stored matches yet. Play a match and it appears here.':'No verified ranked results here yet. Practice and casual matches never count.'),d.coverage.stored?h('button',{type:'button',onclick:reset},'Clear filters'):null);
  }
  const older=d=>d.coverage.next||state.before?h('p',{class:'rp-row'},state.before?h('button',{type:'button',onclick:()=>{state.before=null;state.page=state.logPage=0;refresh();}},'Newest matches'):null,d.coverage.next?h('button',{type:'button',onclick:()=>{state.before=d.coverage.next;state.page=state.logPage=0;refresh();}},'Older matches'):null):null;
  const views={
    overview(d){
      const who=d.player?d.players.find(p=>p.key===d.player):null,box=h('div',{}),draw=()=>box.replaceChildren(chart(d.trend,state.metric));if(d.trend?.points.length)draw();
      return [h('h2',{},own()?'My record':who?who.name:{world:'World',server:'My Discord server',channel:'My Discord channel'}[d.scope]),who?h('button',{type:'button',onclick:()=>{delete state.filter.player;refresh();}},'Back to all players'):null,
        nothing(d)??[h('div',{class:'rp-kpis'},d.kpis.map(k=>h('div',{class:'rp-kpi'},h('span',{},k.label),h('strong',{},k.value===null?MISSING:show(k.value,k.format)),h('small',{},k.note)))),
          d.trend?h('section',{class:'rp-block'},h('h3',{},`Trend by ${d.trend.unit} (UTC)`),(()=>{const s=h('select',{'aria-label':'Trend measure',onchange:()=>{state.metric=s.value;draw();}},TRENDS.filter(([k])=>own()||k!=='best').map(([k,n])=>h('option',{value:k},n)));s.value=state.metric;return s;})(),box,
            h('details',{},h('summary',{},'Trend table'),grid('Trend table',[{label:d.trend.unit==='day'?'Day':'Week from',format:'text'},...TRENDS.map(([,label,format])=>({label,format}))],d.trend.points.map(p=>[p.key,...TRENDS.map(([k])=>p[k])])))):null,
          d.tables.filter(t=>t.group==='overview').map(block),older(d),h('p',{},h('button',{type:'button',class:'quiet',onclick:()=>o.save(`${w.slug}-report-${d.scope}.json`,JSON.stringify(d,null,2),'application/json')},'Download this report (JSON)'))]];
    },
    players(d){
      if(own())return [h('h2',{},'Players'),h('div',{class:'rp-empty'},h('p',{},'My record holds only you. Choose a wider group to compare named players.'),h('button',{type:'button',onclick:()=>{fields.scope.value='world';changed('scope')();}},'Show world players'))];
      return [h('h2',{},'Players'),h('p',{class:'muted'},`Verified ranked results only. Ordered by the lower end of the win-rate interval, with players under ${d.establishedAt} matches after the rest. Other players’ matches and turns stay private.`),
        d.players.length?grid('Players',[{label:'Player'},{label:'Matches',format:'int'},{label:'W–L–D'},{label:'Win rate',format:'pct'},{label:'95% interval',format:'range'},{label:`Mean ${w.moves}`,format:'num'},{label:`Opponent ${w.moves}`,format:'num'},{label:'Jev decisions',format:'int'},{label:'Mean Jev confidence',format:'pct'},{label:'Mean Jev latency',format:'ms'},{label:'Standing'}],
          d.players.map(p=>[h('button',{type:'button',class:'rp-link','aria-label':`Show results for ${p.name}`,onclick:()=>{state.filter.player=p.key;o.open('overview');}},p.name+(p.isYou?' (you)':'')),p.games,`${p.wins}–${p.losses}–${p.draws}`,p.winRate,p.interval,p.you,p.opp,p.jevDecisions,p.confidence,p.latencyMs,p.established?'Established':'Provisional'])):nothing(d)??h('p',{class:'muted'},'No players in this selection.')];
    },
    matches(d){
      if(!d.matches)return [h('h2',{},'Matches'),ownOnlyNote()];
      const rows=d.matches,page=rows.slice(state.page*PAGE,(state.page+1)*PAGE);
      return [h('h2',{},'Match explorer'),nothing(d)??[grid('Matches',[{label:'Started'},{label:'Result'},{label:'Ending'},{label:'Difficulty'},{label:'Match type'},{label:'Opponent'},{label:`Your ${w.moves}`,format:'int'},{label:`Opponent ${w.moves}`,format:'int'},{label:'Duration',format:'dur'},{label:'Jev decisions',format:'int'},{label:'Failed requests',format:'int'}],
        page.map(m=>[h('button',{type:'button',class:'rp-link','aria-label':`Open the match started ${clock(m.createdAt)}`,onclick:()=>openMatch(m.id)},clock(m.createdAt)),{win:'Win',loss:'Loss',draw:'Draw'}[m.result]??'In progress',w.reasons[m.reason]??m.reason,w.difficulties[m.difficulty]??m.difficulty,(w.modes[m.mode]??m.mode)+(m.eligible?', eligible':''),w.sources[m.source]??m.source,m.you,m.opp,m.durationMs,m.jev.jev,m.jev.failed])),
        pager('page',rows.length),older(d),h('p',{},h('button',{type:'button',class:'quiet',onclick:()=>o.save(`${w.slug}-matches.csv`,o.csv(rows.map(({jev,errors,...m})=>({...m,jevDecisions:jev.jev,forced:jev.forced,fallback:jev.fallback,requests:jev.attempts,failedRequests:jev.failed,meanConfidence:jev.confidence?.mean??null,meanLatencyMs:jev.latency?.mean??null}))),'text/csv;charset=utf-8')},'Download these matches (CSV)'))]];
    },
    log(d){
      if(state.log)return logView();
      if(!d.decisions)return [h('h2',{},'Jev log'),d.tables.filter(t=>t.group==='decisions').map(block),ownOnlyNote()];
      const choose=(key,label,options)=>{const s=h('select',{onchange:()=>{state[key]=s.value;state.logPage=0;render(false);}},options.map(([v,t])=>h('option',{value:v},t)));s.value=state[key];return h('label',{class:'rp-field'},label,s);};
      const list=d.decisions.filter(x=>(state.source==='all'||x.source===state.source)&&(state.quality==='all'||(state.quality==='below'?x.best===false:state.quality==='best'?x.best===true:state.quality==='errors'?x.errors.length>0:x.best===null)));
      if(state.quality==='below')list.sort((a,b)=>(b.regret??-1)-(a.regret??-1));
      return [h('h2',{},'Jev log'),h('p',{class:'muted'},'Every stored opponent turn in this selection. Open one to see the position, the options, Jev’s answer and what the game played.'),nothing(d)??[h('div',{class:'rp-filters'},choose('source','Decided by',[['jev','Jev'],['all','Everyone'],['fallback','Fallback, not Jev'],['forced','Forced by the rules'],['local','Local solver, not Jev']]),choose('quality','Show',[['all','All turns'],['below','Below the best evidence, largest gap first'],['best','Matched the best evidence'],['none','No evidence to compare'],['errors','With request errors']])),
        grid('Opponent turns',[{label:'Turn'},{label:'Move'},{label:'Decided by'},{label:'Difficulty'},{label:'Options',format:'int'},{label:'Confidence',format:'pct'},{label:'Lead over second',format:'pct'},{label:'Best evidence'},{label:'Shortfall',format:'num3'},{label:'Latency',format:'ms'},{label:'Requests',format:'int'},{label:'Errors'}],
          list.slice(state.logPage*PAGE,(state.logPage+1)*PAGE).map(x=>{const when=x.at?clock(x.at):x.matchAt?`match from ${clock(x.matchAt)}`:'';return [h('button',{type:'button',class:'rp-link','aria-label':`Inspect turn ${x.turn}, ${when}`,onclick:()=>openMatch(x.matchId,x.turn)},`Turn ${x.turn} · ${when}`),x.action,w.sources[x.source]??x.source,w.difficulties[x.difficulty]??x.difficulty,x.candidates,x.confidence,x.margin,x.best===null?'Not compared':x.best?'Matched':'Below',x.regret,x.latencyMs,x.attempts,x.errors.join(', ')||'None'];}),state.source==='jev'?'Jev made no matching decisions in this selection. Local, forced and fallback moves are listed under “Decided by”.':'No turns fit this choice.'),
        pager('logPage',list.length),older(d),d.tables.filter(t=>t.group==='decisions').map(block)]];
    },
    game(d){return [h('h2',{},w.gameTitle),nothing(d)??d.tables.filter(t=>t.group==='game').map(block)];}
  };
  const ownOnlyNote=()=>h('div',{class:'rp-empty'},h('p',{},'Match lists and turn logs are private to the player who played them. Switch to My record to see yours.'),h('button',{type:'button',onclick:()=>{fields.scope.value='me';changed('scope')();}},'Show my record'));
  function pager(key,n){const pages=Math.ceil(n/PAGE);if(pages<2)return null;const go=step=>()=>{state[key]+=step;render(false);};return h('p',{class:'rp-row'},h('button',{type:'button',disabled:state[key]===0,onclick:go(-1)},'Previous'),h('span',{},`Page ${state[key]+1} of ${pages}, ${num(n,0)} rows`),h('button',{type:'button',disabled:state[key]>=pages-1,onclick:go(1)},'Next'));}
  function render(announce=true){
    const panel=o.panel(state.section);panel.replaceChildren(...views[state.section](state.data).flat(3).filter(Boolean));if(announce)say(coverage(state.data));
  }
  async function openMatch(id,turn=null){
    say('Loading the match log…');const mine=++ticket;
    try{const log=await o.get(`/reports/matches/${encodeURIComponent(id)}/log`);if(mine!==ticket)return;state.log=log;state.turn=turn??(log.turns.find(t=>t.source==='jev')??log.turns[0])?.turn??null;o.open('log',true);say(`Match log ready: ${log.turns.length} opponent turns.`);o.panel('log').querySelector('h2')?.focus();}
    catch(error){if(mine===ticket)say(error.message,true);}
  }
  function logView(){
    const {match,turns,moves}=state.log,i=turns.findIndex(t=>t.turn===state.turn),t=turns[i],go=n=>()=>{state.turn=turns[n].turn;render(false);o.panel('log').querySelector('.rp-turn h3')?.focus();};
    return [h('h2',{tabindex:'-1'},`Match from ${clock(match.createdAt)}`),h('div',{class:'rp-row'},h('button',{type:'button',onclick:()=>{state.log=null;refresh();}},'Back to all turns'),state.log.replay?h('button',{type:'button',class:'quiet',onclick:()=>o.replay(match.id).catch(e=>say(e.message,true))},'Download replay (JSON)'):null),
      facts([['Result',{win:'You won',loss:'You lost',draw:'Draw'}[match.result]??'In progress'],['Ending',match.status==='active'?'In progress':w.reasons[match.reason]??match.reason],['Difficulty',w.difficulties[match.difficulty]??match.difficulty],['Opponent',w.sources[match.source]??match.source],['Duration',match.status==='active'?'In progress':match.durationMs,match.status==='active'?'text':'dur']]),
      h('details',{open:true},h('summary',{},'Moves in order'),grid('Moves in order',[{label:'Turn'},{label:'Who'},{label:'Move'},{label:'Answer'},{label:'Options before',format:'int'},{label:'Options after',format:'int'}],moves.map(m=>{const target=turns.findIndex(x=>x.turn===m.turn&&m.actor==='jev');return [target<0?String(m.turn):h('button',{type:'button',class:'rp-link','aria-current':m.turn===state.turn?'true':null,'aria-label':`Inspect turn ${m.turn}`,onclick:go(target)},String(m.turn)),{human:'You',jev:'Opponent'}[m.actor]??'System',m.label,m.result,m.before,m.after];}),'No moves were played.')),
      t?turnView(t,h('div',{class:'rp-row'},h('button',{type:'button',disabled:i===0,onclick:go(i-1)},'Previous opponent turn'),h('span',{},`${i+1} of ${turns.length}`),h('button',{type:'button',disabled:i===turns.length-1,onclick:go(i+1)},'Next opponent turn'))):h('p',{class:'muted'},'The opponent made no moves in this match.')];
  }
  function turnView(t,nav){
    const jev=t.source==='jev',columns=state.log.columns.filter(c=>t.options.some(x=>x.features[c.key]!==null));
    return h('section',{class:'rp-turn'},nav,h('h3',{tabindex:'-1'},`Turn ${t.turn}: ${t.applied.label}`),h('p',{},h('strong',{},t.sourceName),jev?'':'. This move is not evidence about Jev.'),
      h('div',{class:'rp-two'},h('div',{},h('h4',{},'Decision'),facts([['Jev’s choice',jev?t.proposal?.label??null:'None: Jev did not choose this move'],['Move played',t.applied.label],['Changed by the game',jev?t.override===null?null:t.override?'Yes':'No':'Does not apply'],['Outcome',t.result||null],['Options left after',t.left,'int'],['Confidence',jev?t.confidence:'Does not apply',jev?'pct':'text'],['Lead over second',jev?t.margin:'Does not apply',jev?'pct':'text'],['Compared with best evidence',t.quality.best===null?'Not compared':t.quality.best?'Matched':`Below by ${show(t.quality.regret,'num3')} (${t.quality.metric})`],...(t.fallbackReason?[['Fallback reason',t.fallbackReason]]:[])])),
        h('div',{},h('h4',{},'Position before the move'),facts(t.position.summary.map(([k,v])=>[k,v,ok(v)?'int':'text'])),t.position.remaining?h('details',{},h('summary',{},`Still possible (${t.position.remaining.length}${t.position.remainingTotal>t.position.remaining.length?` of ${t.position.remainingTotal}`:''})`),h('p',{},t.position.remaining.join(', '))):null,
          h('h4',{},'What the opponent already knew'),t.position.history.length?h('ol',{},t.position.history.map(x=>h('li',{},`${x.label}: ${x.answer===true?'Yes':x.answer===false?'No':x.answer}`))):h('p',{class:'muted'},'Nothing yet. This was its first turn.'))),
      h('h4',{},`Options in order (${t.options.length})`),h('p',{class:'muted'},t.optionsFrom==='recorded'?'The options offered, in their stored order.':'Worked out again from the rules, because the offered list was not stored.'),
      grid('Options in order',[{label:'#',format:'int'},{label:'Option'},{label:'Jev probability',format:'pct'},...columns,{label:'Played'}],t.options.map(x=>[x.order,x.label,x.probability,...columns.map(c=>x.features[c.key]),x.selected?'Yes':''])),
      t.otherLegal.length?h('details',{},h('summary',{},`Legal moves not offered (${t.otherLegal.length})`),h('p',{},t.otherLegal.map(x=>x.label).join(', '))):null,
      h('h4',{},'Question sent to Jev'),t.question?h('div',{},h('p',{class:'muted'},'Rebuilt from the stored turn. Its fingerprint matches the request that was sent.'),t.question.rules?h('p',{},t.question.rules):null,h('p',{},t.question.instructions),h('p',{},t.question.criteria)):h('p',{class:'muted'},t.asked?'Not shown: the stored record cannot confirm the exact text.':'No question was sent to Jev for this move.'),
      h('h4',{},'Versions, timing and requests'),facts([['Model',jev||t.source==='fallback'?t.model:'Does not apply'],['Prompt version',t.source==='local'?'Does not apply':t.promptVersion],['Policy version',t.policyVersion],['Whole decision',t.timing.totalMs,'ms'],...(t.search?[['Search depth finished',t.search.completedDepth,'int'],['Search positions',t.search.nodes,'int']]:[]),['Request fingerprint',t.asked?t.requestHash:'Does not apply']]),
      t.timing.attempts?grid('Requests to Jev',[{label:'Request'},{label:'HTTP status',format:'int'},{label:'Time',format:'ms'},{label:'Error'},{label:'Detail'},{label:'Input tokens',format:'int'},{label:'Output tokens',format:'int'}],t.timing.attempts.map(a=>[String(a.attempt),a.status,a.latencyMs,a.error??'None',a.detail,a.inputTokens,a.outputTokens]),'No request was sent to Jev for this move.'):h('p',{class:'muted'},'Requests were not recorded.'),
      t.missing.length?h('div',{class:'rp-missing'},h('h4',{},'Not recorded'),h('ul',{},t.missing.map(m=>h('li',{},m)))):null,jaggedForm(t));
  }
  function jaggedForm(t){
    const box=h('section',{class:'rp-jagged'},h('h4',{},'Report this decision to TypeSafe as Jagged'));
    if(t.blocked){box.append(h('p',{class:'muted'},t.blocked));return box;}
    const move=h('select',{required:true},h('option',{value:''},'Choose a move'),h('optgroup',{label:'Offered to Jev'},t.options.filter(x=>x.id!==t.applied.id).map(x=>h('option',{value:x.id},x.label))),t.otherLegal.length?h('optgroup',{label:'Legal, but not offered to Jev'},t.otherLegal.filter(x=>x.id!==t.applied.id).map(x=>h('option',{value:x.id},x.label))):null);move.value='';
    const free=t.freeEntry?h('input',{type:'text',maxlength:'20',autocomplete:'off',spellcheck:'false'}):null,why=h('textarea',{rows:'4',minlength:'10',maxlength:'1000',required:true}),out=h('div',{'aria-live':'polite'}),send=h('button',{type:'submit',class:'primary'},'Review the evidence');
    const form=h('form',{onsubmit:async event=>{event.preventDefault();send.disabled=true;out.replaceChildren(h('p',{},'Preparing the file…'));
      try{const result=await o.post(`/reports/matches/${encodeURIComponent(state.log.match.id)}/evidence`,{turn:t.turn,expectedActionId:free?.value.trim()||move.value,reason:why.value}),text=JSON.stringify(result.evidence,null,2);
        out.replaceChildren(h('h4',{tabindex:'-1'},'Review before you download'),h('p',{},`This is the whole file.${result.removedFromReason?` ${result.removedFromReason} private-looking part${result.removedFromReason===1?' was':'s were'} cut from your reason.`:''} Nothing has been sent. Sharing it with TypeSafe is up to you.`),h('pre',{class:'rp-json',tabindex:'0','aria-label':'Evidence file'},text),
          h('div',{class:'rp-row'},h('button',{type:'button',class:'primary',onclick:()=>{o.save(result.filename,text,'application/json');say('Evidence file downloaded. Nothing was sent.');}},'Download JSON'),h('button',{type:'button',onclick:()=>out.replaceChildren()},'Discard')));out.querySelector('h4')?.focus();}
      catch(error){out.replaceChildren(h('p',{class:'rp-bad'},error.message));}finally{send.disabled=false;}}},
      h('p',{class:'muted'},'Say which move you expected and why. You see the full file before you download it. It leaves out names, account, server, channel, match and session details, and it is never sent for you.'),
      h('label',{class:'rp-field'},'Better move',move),free?h('label',{class:'rp-field'},t.freeEntry,free):null,h('label',{class:'rp-field'},'Why it is better (10 to 1,000 characters; leave out personal details)',why),send);
    if(free)move.removeAttribute('required');box.append(form,out);return box;
  }
  syncFilters();
  return {open(section,keepLog=false){state.section=section;if(section==='log'&&!keepLog)state.log=null;if(keepLog)render(false);else return refresh();},reload(){return refresh(true);},state};
}
