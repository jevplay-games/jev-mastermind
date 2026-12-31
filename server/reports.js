/** Reports API. Reads only: nothing here writes a match, stores a flag or contacts TypeSafe.
 * Own matches may show turns. World, server and channel reports use per-match summaries of verified ranked results, never another player's turns. */
import {all,one,quota,getMatch,unpack} from './db.js';
import {check,onlyKeys} from './security.js';
import {sessionContext} from './auth.js';
import {assertOwner,expireMatch} from './matches.js';
import {buildRequest} from './jev.js';
import {isTerminal,parseActionId,encodeGuess,codeLabel,actionId,SYMBOLS,MAX_GUESSES,GAME_ID,LEGACY_GAME_IDS} from '../public/typecrack/rules.js';
import {buildCandidates,consistentSecrets,CODES} from '../public/typecrack/strategy.js';
import {sha256} from '../public/typecrack/verify.js';
import {ownReport,communityReport,matchRow,sourceOf,guessLabel,feedbackLabel,rankQuality,lead} from '../public/typecrack/reports.js';
import {SOURCE_NAMES,finite} from '../public/typecrack/report-kit.js';
import {players,cleanReason} from './report-people.js';
const WINDOW=500,COMMUNITY=2000,ESTABLISHED=10,LISTED=60;
const ALLOWED={difficulty:['easy','normal','hard','jev'],mode:['practice','ranked'],source:['jev','local','fallback','none'],result:['win','loss','draw','active'],place:['server','direct']};
function readFilter(params){
  const filter={},bad='Invalid report filter.';
  for(const [key,values] of Object.entries(ALLOWED)){const v=params.get(key);if(v&&v!=='all'){check(values.includes(v),422,bad);filter[key]=v;}}
  for(const key of ['from','to']){const v=params.get(key);if(v){check(/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v)),422,bad);filter[key]=Date.parse(v)+(key==='to'?86399999:0);}}
  return filter;
}
export async function report(url,session,db,env){
  await quota(db,`report:${session.owner_key}`,60,60000);
  const params=url.searchParams,scope=params.get('scope')||'me';check(['me','world','server','channel'].includes(scope),422,'Invalid report filter.');
  const filter=readFilter(params);return scope==='me'?own(params,filter,session,db):community(params,filter,scope,session,db,env);
}
async function own(params,filter,session,db){
  const mine='(owner_key=? OR discord_user_id=?)',args=[session.owner_key,session.discord_user_id],asOf=Date.now(),before=params.get('before');
  let window='',older=[];if(before){const m=/^(\d{1,16}):([a-f0-9-]{36})$/.exec(before);check(m,422,'Invalid report filter.');window=' AND (created_at<? OR (created_at=? AND id<?))';older=[Number(m[1]),Number(m[1]),m[2]];}
  const rows=await all(db,`SELECT * FROM matches WHERE ${mine}${window} ORDER BY created_at DESC,id DESC LIMIT ?`,...args,...older,WINDOW+1);
  const stored=(await one(db,`SELECT COUNT(*) AS n FROM matches WHERE ${mine}`,...args)).n,more=rows.length>WINDOW;if(more)rows.pop();
  const result=ownReport(rows.map(unpack),filter),last=rows.at(-1);
  return {scope:'me',private:true,asOf,coverage:{stored,scanned:rows.length,selected:result.rows.length,partial:more||!!before,next:more?`${last.created_at}:${last.id}`:null,limit:WINDOW},
    kpis:result.kpis,trend:result.trend,tables:result.tables,matches:result.rows,decisions:result.decisions,players:null};
}
async function community(params,filter,scope,session,db,env){
  const args=[];let where='m.eligible=1 AND m.verified_at IS NOT NULL AND m.finished_at IS NOT NULL';
  if(scope!=='world'){const context=sessionContext(session);check(context&&session.discord_user_id,403,'Open a fresh /play link from Discord to view this community.');where+=' AND m.guild_id=?';args.push(context.guildId);if(scope==='channel'){where+=' AND m.channel_id=?';args.push(context.channelId);}}
  const from=`FROM matches m JOIN users u ON u.discord_user_id=m.discord_user_id WHERE ${where}`,newest=`SELECT m.id ${from} ORDER BY m.finished_at DESC,m.id DESC LIMIT ${COMMUNITY}`;
  // The audit is reduced to per-match counts and means inside SQLite; no turn is read out for anyone but its owner.
  const rows=await all(db,`WITH newest AS (${newest}),j AS (SELECT n.id AS id,json_extract(d.value,'$.source') AS source,json_extract(d.value,'$.latencyMs') AS latency,json_extract(d.value,'$.confidence') AS confidence,json_extract(d.value,'$.attempts') AS attempts
      FROM newest n JOIN matches m ON m.id=n.id,json_each(m.audit_json) d),
    a AS (SELECT id,SUM(source='jev') AS jev,SUM(source='forced') AS forced,SUM(attempts) AS attempts,COUNT(CASE WHEN source='jev' THEN latency END) AS ln,AVG(CASE WHEN source='jev' THEN latency END) AS lm,MIN(CASE WHEN source='jev' THEN latency END) AS lo,MAX(CASE WHEN source='jev' THEN latency END) AS hi,
      COUNT(CASE WHEN source='jev' THEN confidence END) AS cn,AVG(CASE WHEN source='jev' THEN confidence END) AS cm FROM j GROUP BY id)
    SELECT m.discord_user_id,u.display_name,m.config_id,m.difficulty,m.outcome,m.finish_reason,m.human_cost,m.jev_cost,m.created_at,m.finished_at,m.id,a.jev,a.forced,a.attempts,a.ln,a.lm,a.lo,a.hi,a.cn,a.cm FROM newest n JOIN matches m ON m.id=n.id JOIN users u ON u.discord_user_id=m.discord_user_id LEFT JOIN a ON a.id=m.id ORDER BY m.finished_at DESC,m.id DESC`,...args);
  const errors=await all(db,`WITH newest AS (${newest}) SELECT n.id AS id,e.value AS error,COUNT(*) AS n FROM newest n JOIN matches m ON m.id=n.id,json_each(m.audit_json) d,json_each(d.value,'$.errors') e GROUP BY n.id,e.value`,...args);
  const stored=(await one(db,`SELECT COUNT(*) AS n ${from}`,...args)).n,faults=new Map();for(const e of errors)faults.set(e.id,{...faults.get(e.id),[code(e.error)??'other']:e.n});
  // A keyed code names a player inside this one scope and place, and works nowhere else. The Discord account id never leaves the server.
  const place=JSON.stringify([scope,...args]),keys=new Map();for(const r of rows)if(!keys.has(r.discord_user_id))keys.set(r.discord_user_id,(await sha256(`report-player|${env.QUOTA_SALT||'local-only'}|${place}|${r.discord_user_id}`)).slice(0,16));
  for(const key of ['mode','source','place'])delete filter[key];
  const summaries=rows.map((r,i)=>{const fail=faults.get(r.id)??{};return {id:`result-${i}`,createdAt:r.created_at,finishedAt:r.finished_at,status:'finished',result:r.outcome,reason:r.finish_reason,difficulty:r.difficulty,mode:'ranked',source:'jev',config:r.config_id,eligible:true,durationMs:r.finished_at-r.created_at,you:r.human_cost,opp:r.jev_cost,
    player:{key:keys.get(r.discord_user_id),name:r.display_name,isYou:r.discord_user_id===session.discord_user_id},jev:{jev:r.jev??0,forced:r.forced??0,fallback:0,local:0,attempts:r.attempts??0,failed:Object.values(fail).reduce((a,b)=>a+b,0),errors:fail,confidence:{n:r.cn??0,mean:r.cm,min:null,max:null},latency:{n:r.ln??0,mean:r.lm,min:r.lo,max:r.hi}}};});
  const wanted=params.get('player');if(wanted)check(/^[a-f0-9]{16}$/.test(wanted),422,'Invalid report filter.');
  const everyone=communityReport(summaries,filter),shown=wanted?communityReport(summaries.filter(r=>r.player.key===wanted),filter):everyone;
  return {scope,private:false,asOf:Date.now(),coverage:{stored,scanned:rows.length,selected:shown.rows.length,partial:stored>rows.length,next:null,limit:COMMUNITY},
    kpis:shown.kpis,trend:wanted?null:shown.trend,tables:shown.tables,players:players(everyone.rows,ESTABLISHED),player:wanted??null,establishedAt:ESTABLISHED,matches:null,decisions:null};
}
const FEATURES=[['canBeSecret','Could be the code','text'],['expectedRemaining','Expected codes left','num'],['worstBucket','Worst case left','int'],['feedbackOutcomes','Possible answers','int'],['distinctSymbols','Different symbols','int'],['unusedSymbolCount','New symbols','int']];
const number=v=>finite(v)?v:null,code=v=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,80}$/.test(v)?v:null,option=id=>({id:actionId(id),label:guessLabel(id)});
/** Every opponent turn, rebuilt from its own guesses and answers. Reads neither secret code. */
export async function jevTurns(match){
  const leg=match.state.legs.jev.history,turns=[];
  for(let i=0;i<leg.length;i++){
    const d=match.audit[i]??{},source=match.audit[i]?sourceOf(d.source):'unknown',history=leg.slice(0,i),missing=[],possible=consistentSecrets(history),after=consistentSecrets(leg.slice(0,i+1)).length;
    const built=buildCandidates(history,match.difficulty),stored=Array.isArray(d.candidateIds)?d.candidateIds.filter(id=>/^g:\d{4}$/.test(id)&&Number(id.slice(2))<1296):null,same=!!stored&&stored.length===built.candidates.length&&stored.every((id,k)=>id===built.candidates[k].actionId);
    const offered=stored&&!same?stored.map(id=>({actionId:id,guessId:parseActionId(id)})):built.candidates,view={difficulty:match.difficulty,attemptNumber:i+1,attemptsRemaining:MAX_GUESSES-i,history},requests=Number.isInteger(d.attempts)?d.attempts:null;
    const asked=source==='jev'||source==='fallback'&&requests!==0;let request=null,confirmed=null;
    if(asked&&same&&code(d.modelVersion)&&code(d.requestHash)){request=buildRequest(view,built,d.modelVersion);confirmed=false;for(const game of [GAME_ID,...LEGACY_GAME_IDS])if(await sha256({...request,state:{...request.state,game}})===d.requestHash){confirmed=true;request.state.game=game;break;}}
    if(!match.audit[i])missing.push('No decision record was stored for this turn.');
    if(!stored)missing.push('The list of options was not stored. The options shown are worked out again from the current policy.');else if(!same)missing.push('The current policy no longer gives the stored options, so their measures are not shown.');
    if(asked&&!code(d.promptVersion))missing.push('The prompt version was not stored.');
    if(confirmed===false)missing.push('The stored request fingerprint does not match the current question text, so the question is not shown.');if(asked&&confirmed===null)missing.push('The question text cannot be confirmed from what was stored.');
    const chances=Object.values(d.probabilities??{}).filter(finite),top=chances.length?Math.max(...chances):null,ties=chances.filter(p=>p===top).length,applied=leg[i].guessId;
    if(source==='jev'){if(!chances.length)missing.push('Jev’s probabilities were not stored.');if(!finite(d.confidence))missing.push('Jev’s confidence was not stored.');if(ties>1)missing.push(`Jev’s raw pick is not stored. ${ties} codes tied for the top probability, and the game takes the first one.`);}
    const log=Array.isArray(d.attemptLog)?d.attemptLog:null,errors=(d.errors??[]).map(code);if(requests&&!log)missing.push('The time and status of each request were not stored.');if(d.unobservedReservedAttempts)missing.push('An earlier try at this turn was cut off, and what it sent was not recorded.');
    const chosen=Number.isInteger(d.guessId)?d.guessId:null,remaining=offered.map(c=>c.expectedRemaining).filter(finite),mine=offered.find(c=>c.guessId===applied)?.expectedRemaining,quality=rankQuality(d);
    turns.push({turn:i+1,at:null,source,sourceName:SOURCE_NAMES[source]??'Not recorded',model:code(d.modelVersion),promptVersion:code(d.promptVersion),policyVersion:code(d.policyVersion),requestHash:code(d.requestHash),
      position:{summary:[['Guess number',i+1],['Guesses left',MAX_GUESSES-i],['Codes still possible',possible.length]],remaining:possible.slice(0,LISTED).map(guessLabel),remainingTotal:possible.length,history:history.map(h=>({label:`Guess ${guessLabel(h.guessId)}`,answer:feedbackLabel(h)}))},
      asked,question:confirmed?{id:'choose_guess',type:'choice',rules:null,instructions:request.questions.choose_guess.instructions,criteria:'Each option carried the measures shown in the option table.'}:null,requestMatches:confirmed,
      optionsFrom:stored?'recorded':'rules',options:offered.map((c,k)=>({order:k+1,...option(c.guessId),probability:number(d.probabilities?.[c.actionId]),selected:c.guessId===applied,features:Object.fromEntries(FEATURES.map(([key])=>[key,key==='canBeSecret'?(typeof c[key]==='boolean'?(c[key]?'Yes':'No'):null):number(c[key])]))})),
      otherLegal:[],freeEntry:'Or type another code: four letters from A to F',proposal:source==='jev'&&chosen!==null?{...option(chosen),exact:ties===1}:null,applied:option(applied),override:source==='jev'&&chosen!==null?chosen!==applied:null,ties,
      confidence:number(d.confidence),margin:lead(d.probabilities),entropy:null,quality:{...quality,expectedCodesLeft:number(mine),bestOfferedExpectedCodesLeft:remaining.length?Math.min(...remaining):null},
      timing:{totalMs:number(d.latencyMs),buildMs:null,requestBytes:number(d.requestBytes),attempts:requests===null?null:Array.from({length:requests},(_,k)=>({attempt:k+1,status:number(log?.[k]?.status),latencyMs:number(log?.[k]?.latencyMs),error:errors[k]??null,detail:null,inputTokens:requests===1?number(d.usage?.input_tokens):null,outputTokens:requests===1?number(d.usage?.output_tokens):null})),inputTokens:number(d.usage?.input_tokens),outputTokens:number(d.usage?.output_tokens),usageComplete:d.usageComplete??null},
      search:null,fallbackReason:source==='fallback'?code(d.reason):null,result:feedbackLabel(leg[i]),left:after,missing});
  }
  return turns;
}
const finishedMatch=async(id,session,db)=>{let match=await getMatch(db,id);assertOwner(match,session);match=await expireMatch(match,db);check(isTerminal(match.state),409,'The log and evidence open when the match ends.');return match;};
export async function matchLog(id,session,db){
  await quota(db,`report-log:${session.owner_key}`,60,60000);
  const match=await finishedMatch(id,session,db),turns=await jevTurns(match),moves=[],index={human:0,jev:0};
  for(const turn of turns)turn.blocked=turn.source==='jev'?null:`${turn.sourceName}. Only a move Jev chose can be reported.`;
  for(const a of match.state.actions){
    if(a.type!=='GUESS'){moves.push({turn:index.human+1,actor:'human',label:a.type==='EXPIRE'?'Match expired':'Resigned',result:'',before:null,after:null,at:null});continue;}
    const history=match.state.legs[a.actor].history,i=index[a.actor]++;moves.push({turn:i+1,actor:a.actor,label:`Guess ${guessLabel(a.guessId)}`,result:feedbackLabel(history[i]),before:consistentSecrets(history.slice(0,i)).length,after:consistentSecrets(history.slice(0,i+1)).length,at:null});
  }
  return {match:matchRow(match),columns:FEATURES.map(([key,label,format])=>({key,label,format})),turns,moves,replay:`/api/matches/${id}/replay`};
}
/** Everything a report file may contain is named here. Ids, both secret codes, salts and the player's own leg and result are not. */
function evidenceOf(match,turn,expected,reason){
  const leg=match.state.legs.jev;
  return {format:'jevplay-jagged-1',label:'Jagged',purpose:'A player reports one Jev decision to TypeSafe for review.',game:GAME_ID,difficulty:match.difficulty,versions:{rules:match.state.rulesVersion,prompt:turn.promptVersion,policy:turn.policyVersion,model:turn.model},
    decision:{turn:turn.turn,position:{guessNumber:turn.turn,guessesLeft:MAX_GUESSES-turn.turn+1,codesStillPossible:turn.position.remainingTotal,history:turn.position.history},question:turn.question,requestSha256:turn.requestHash,requestTextConfirmed:turn.requestMatches,options:turn.options,jevChoice:turn.proposal,appliedMove:turn.applied,changedByGame:turn.override,tiedTopOptions:turn.ties,
      confidence:turn.confidence,topMargin:turn.margin,comparedWithOffered:turn.quality,timing:turn.timing},
    outcome:{answer:turn.result,codesLeft:turn.left,jevFoundTheCode:leg.status==='solved',jevGuesses:leg.history.length},playerReport:{note:'Written by the player. An opinion, not a verified error.',expectedMove:expected,reason},notRecorded:turn.missing,
    definitions:{confidence:'How concentrated Jev’s answer was. Not a chance of solving or winning.',codes:'Four symbols from A to F, repeats allowed.',expectedRemaining:'Average number of codes left after this guess, if every possible code were equally likely.'}};
}
const privateValues=match=>[match.id,match.owner_key,match.discord_user_id,match.create_request_id,match.create_request_hash,match.guild_id,match.channel_id,match.config_id,match.secrets.humanTargetSalt,match.secrets.jevTargetSalt,...Object.values(match.state.commitments??{}),...match.receipts.flatMap(r=>[r.id,r.hash]),...match.audit.map(d=>d.decisionRef)].filter(v=>typeof v==='string'&&v.length>5);
export async function evidence(id,body,session,db){
  await quota(db,`report-evidence:${session.owner_key}`,30,60000);onlyKeys(body,['turn','expectedActionId','reason']);
  check(Number.isInteger(body.turn)&&typeof body.expectedActionId==='string'&&typeof body.reason==='string'&&body.reason.length<=1000,422,'Choose a better move and give a reason of up to 1,000 characters.');
  const match=await finishedMatch(id,session,db),turn=(await jevTurns(match)).find(t=>t.turn===body.turn);check(turn,404,'That turn is not in this match.');check(turn.source==='jev',422,'Jev did not choose this move, so it cannot be reported as a Jev decision.');
  const typed=body.expectedActionId.trim().toUpperCase();let guessId=null;if(/^[A-F]{4}$/.test(typed))guessId=encodeGuess([...typed].map(s=>SYMBOLS.indexOf(s)));else if(/^G:\d{4}$/.test(typed)&&Number(typed.slice(2))<CODES.length)guessId=Number(typed.slice(2));
  check(guessId!==null,422,'Choose one of the options, or type four letters from A to F.');check(actionId(guessId)!==turn.applied.id,422,'Choose a different move from the one that was played.');
  const user=session.discord_user_id?await one(db,'SELECT display_name FROM users WHERE discord_user_id=?',session.discord_user_id):null,reason=cleanReason(body.reason,[user?.display_name]);
  check(reason.text.replace(/\[\w+ removed\]/g,'').trim().length>=10,422,'Write at least 10 characters, not counting private details that are cut.');
  const expected={id:actionId(guessId),label:codeLabel(CODES[guessId]),offeredToJev:turn.options.some(o=>o.id===actionId(guessId))},file=evidenceOf(match,turn,expected,reason.text),text=JSON.stringify(file);
  check(!privateValues(match).some(v=>text.includes(v)),500,'The evidence file failed its privacy check.');
  return {evidence:file,removedFromReason:reason.removed,filename:`jagged-${GAME_ID}-guess-${turn.turn}.json`};
}
