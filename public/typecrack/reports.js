/** Typecrack reports: turns stored match summaries and decision audits into report rows and tables. Pure; report-kit.js holds the shared parts. */
import {decodeGuess,codeLabel} from './rules.js';
import {consistentSecrets} from './strategy.js';
import {codePattern} from './analytics.js';
import {DIFFICULTY_LABELS} from '../labels.js';
import * as kit from './report-kit.js';
const {col,finite,average,ratio,interval,total}=kit;
export const DIFFICULTY_NAMES=DIFFICULTY_LABELS;
export const MODE_NAMES={practice:'Practice',ranked:'Ranked'};
export const REASON_NAMES={normal:'Both legs played',resign:'Resigned',expire:'Expired after 24 hours'};
const PLACE_NAMES={server:'From a verified Discord launch',direct:'Opened directly'},SOURCES=['jev','forced','fallback','local'];
export const sourceOf=key=>SOURCES.includes(key)?key:'unknown';
export const guessLabel=id=>Number.isInteger(id)&&id>=0&&id<1296?codeLabel(decodeGuess(id)):'Unknown code';
export const feedbackLabel=h=>h?`${h.exact} exact, ${h.misplaced} near`:'';
/** Rank 1 means no offered code left fewer codes on average. Easy sends no such measure, so it cannot be compared. */
export function rankQuality(decision){const rank=decision?.selectedFeatures?.expectedRank;return Number.isInteger(rank)&&rank>0?{metric:'Rank by expected codes left',best:rank===1,regret:rank-1}:{metric:null,best:null,regret:null};}
const spread=values=>{const v=values.filter(finite);return {n:v.length,mean:average(v),min:v.length?Math.min(...v):null,max:v.length?Math.max(...v):null};};
/** One stored match with its audit. Used for the owner's own matches. */
export function matchRow(m){
  // Turns stay closed until the match ends, so a match in progress counts none of them.
  const done=['complete','forfeit','void'].includes(m.phase),audit=done?m.audit??[]:[],of=source=>audit.filter(d=>d.source===source),jev=of('jev'),errors={};
  for(const d of audit)for(const e of d.errors??[])errors[e]=(errors[e]??0)+1;
  const source=m.config?.selector==='local-selector-v1'||of('local').length?'local':of('fallback').length?'fallback':!done||jev.length||of('forced').length?'jev':'none';
  return {id:m.id,createdAt:m.created_at,finishedAt:m.finished_at??null,status:done?'finished':'active',result:done?m.outcome:null,reason:done?m.finish_reason:null,difficulty:m.difficulty,mode:m.started_ranked?'ranked':'practice',source,
    place:m.guild_id?'server':'direct',config:m.config_id,eligible:!!(m.eligible&&m.verified_at),durationMs:done&&finite(m.finished_at)?m.finished_at-m.created_at:null,you:m.human_cost??null,opp:m.jev_cost??null,
    jev:{jev:jev.length,forced:of('forced').length,fallback:of('fallback').length,local:of('local').length,attempts:total(audit.map(d=>d.attempts)),failed:total(Object.values(errors)),errors,confidence:spread(jev.map(d=>d.confidence)),latency:spread(jev.map(d=>d.latencyMs))}};
}
export function decisionRows(m){
  return (m.audit??[]).map((d,i)=>({matchId:m.id,turn:i+1,at:null,matchAt:m.created_at,difficulty:m.difficulty,mode:m.started_ranked?'ranked':'practice',source:sourceOf(d.source),model:d.modelVersion??null,prompt:d.promptVersion??null,confidence:d.confidence??null,
    margin:lead(d.probabilities),latencyMs:d.latencyMs??null,attempts:d.attempts??null,errors:d.errors??[],candidates:d.candidateCount??null,...rankQuality(d),action:guessLabel(d.guessId),result:feedbackLabel(m.state.legs.jev.history[i])}));
}
export function lead(probabilities){const v=Object.values(probabilities??{}).filter(finite).sort((a,b)=>b-a);return v.length?v[0]-(v[1]??0):null;}
const table=(id,title,note,columns,rows)=>({id,group:'game',title,note,columns,rows});
const COST='A cost of 11 means the code was not found, or the match was forfeited.';
/** rows need `solved` {you,opp}; both are null when that leg was not played to its end. */
export function guessTables(rows){
  const done=rows.filter(r=>r.status==='finished'),of=(key,n)=>done.filter(r=>r[key]===n).length,you=done.filter(r=>finite(r.you)).length,opp=done.filter(r=>finite(r.opp)).length;
  return [table('guesses','Guesses needed',COST,[col('Guesses'),col('Player','int'),col('Share','pct'),col('Opponent','int'),col('Share','pct')],you||opp?Array.from({length:11},(_,i)=>[i===10?'11, not found':String(i+1),of('you',i+1),ratio(of('you',i+1),you),of('opp',i+1),ratio(of('opp',i+1),opp)]):[]),
    table('solves','Codes found by difficulty','Matches where both legs were played. Forfeits are left out.',[col('Difficulty'),col('Matches','int'),col('Player found','int'),col('Rate','pct'),col('95% interval','range'),col('Opponent found','int'),col('Rate','pct'),col('95% interval','range')],
      [...new Set(done.map(r=>r.difficulty))].sort().map(k=>{const g=done.filter(r=>r.difficulty===k&&r.reason==='normal'),n=g.length,a=g.filter(r=>r.you<=10).length,b=g.filter(r=>r.opp<=10).length;return [DIFFICULTY_NAMES[k]??k,n,a,ratio(a,n),interval(a,n),b,ratio(b,n),interval(b,n)];}))];
}
const SHAPES={'4':'One symbol','3+1':'Three and one','2+2':'Two pairs','2+1+1':'One pair','1+1+1+1':'Four different'};
function ownTables(matches){
  const done=matches.filter(m=>['complete','forfeit'].includes(m.phase)),legs=[['Player','human'],['Opponent','jev']],group=(list,key)=>{const g=new Map();for(const x of list){const k=key(x);if(k!=null)g.set(k,[...(g.get(k)??[]),x]);}return [...g].sort((a,b)=>b[1].length-a[1].length||String(a[0]).localeCompare(String(b[0])));};
  const complete=done.filter(m=>m.phase==='complete'),left=new Map();
  for(const m of done)for(const [name,actor] of legs){const history=m.state.legs[actor].history;for(let i=0;i<history.length;i++){const key=`${name}|${i+1}`,row=left.get(key)??[];row.push(consistentSecrets(history.slice(0,i)).length);left.set(key,row);}}
  const info=(m,actor,key)=>m.summary?.[actor]?.[key];
  return [
    table('narrowing','Possible codes before each guess','How far each side had narrowed the 1,296 codes when it guessed. Finished matches only.',[col('Player'),col('Guess','int'),col('Guesses made','int'),col('Median codes left','num'),col('Fewest','int'),col('Most','int')],
      legs.flatMap(([name])=>Array.from({length:10},(_,i)=>[name,i+1,left.get(`${name}|${i+1}`)]).filter(r=>r[2]).map(([n,i,v])=>[n,i,v.length,kit.quantileOf(v,.5),Math.min(...v),Math.max(...v)]))),
    table('information','Use of each guess','From the stored match summaries. Expected bits treat every still-possible code as equally likely.',[col('Player'),col('Matches','int'),col('Mean expected bits','num'),col('Repeated guesses','int'),col('Guesses that could not be the code','int'),col('Guesses that ruled nothing out','int')],
      legs.map(([name,actor])=>{const g=done.filter(m=>m.summary?.[actor]&&m.state.legs[actor].history.length);return [name,g.length,average(g.map(m=>info(m,actor,'meanExpectedInformationBits'))),total(g.map(m=>info(m,actor,'repeatedGuesses'))),total(g.map(m=>info(m,actor,'probes'))),total(g.map(m=>info(m,actor,'noEliminationGuesses')))];})),
    table('openings','Shape of the first guess','Matches where both legs were played. This shows what happened, not what caused it.',[col('Player'),col('First guess'),col('Matches','int'),col('Mean guesses','num'),col('Found','int'),col('Rate','pct')],
      legs.flatMap(([name,actor])=>group(complete.filter(m=>m.state.legs[actor].history.length),m=>codePattern(decodeGuess(m.state.legs[actor].history[0].guessId))).map(([k,g])=>{const cost=g.map(m=>actor==='human'?m.human_cost:m.jev_cost),n=cost.filter(c=>c<=10).length;return [name,SHAPES[k]??k,g.length,average(cost),n,n/g.length];}))),
    table('shapes','Shape of the hidden code','The player’s own code is the one the opponent had to break. '+COST,[col('Code'),col('Shape'),col('Matches','int'),col('Mean guesses to break','num'),col('Found','int'),col('Rate','pct')],
      [['Broken by the player','targetForHuman','human_cost'],['Broken by the opponent','targetForJev','jev_cost']].flatMap(([name,key,cost])=>group(complete,m=>m.summary?.codePatterns?.[key]).map(([k,g])=>{const n=g.filter(m=>m[cost]<=10).length;return [name,SHAPES[k]??k,g.length,average(g.map(m=>m[cost])),n,n/g.length];})))
  ];
}
const opt=names=>({names,unit:'guesses'});
const shared=rows=>[kit.recentForm(rows),kit.endings(rows,REASON_NAMES),kit.cohorts('difficulty','overview','By difficulty',rows,r=>r.difficulty,{...opt(DIFFICULTY_NAMES),note:COST})];
const byConfig=rows=>kit.cohorts('config','overview','By opponent configuration',rows,r=>r.config,{unit:'guesses',note:'Each code is one exact mix of rules, model, prompt and policy. Compare results inside one configuration.'});
export function ownReport(matches,filter){
  const meta=new Map(matches.map(m=>[m.id,m])),rows=kit.select(matches.map(matchRow),filter),chosen=rows.map(r=>meta.get(r.id)),finished=chosen.filter(m=>['complete','forfeit','void'].includes(m.phase)),decisions=finished.flatMap(decisionRows);
  return {rows,decisions,kpis:kit.headline(rows,decisions,'guesses'),trend:kit.trend(rows,decisions),tables:[...shared(rows),kit.cohorts('mode','overview','By match type',rows,r=>r.mode,opt(MODE_NAMES)),kit.cohorts('source','overview','By opponent',rows,r=>r.source,opt({...kit.SOURCE_NAMES,fallback:'Jev with fallback'})),
    kit.cohorts('place','overview','By where it was opened',rows,r=>r.place,opt(PLACE_NAMES)),byConfig(rows),...guessTables(rows),...ownTables(chosen),
    ...kit.decisionTables(rows,decisions,{names:DIFFICULTY_NAMES,bestNote:'Ranks Jev’s pick among the codes it was offered, by how many codes it would leave on average. Shortfall counts places below the best. Easy sends Jev no such measure, so those turns cannot be compared.'})]};
}
/** rows hold per-match summaries only. */
export function communityReport(rows,filter){
  const chosen=kit.select(rows,filter);
  return {rows:chosen,kpis:kit.headline(chosen,null,'guesses'),trend:kit.trend(chosen),tables:[...shared(chosen),byConfig(chosen),...guessTables(chosen),...kit.pooledDecisionTables(chosen,DIFFICULTY_NAMES)]};
}
