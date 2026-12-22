// Reports: private turns stay with their owner, shared scopes hold summaries only, Jev is never blamed for another
// source's move, missing data is said to be missing, and a Jagged file holds nothing outside its allowlist.
import test from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {harness,createBody,actionBody} from './helpers.mjs';
import {openPage,textOf,press,walk} from './browser-stub.mjs';
import {all,one,run,getMatch} from '../server/db.js';
import {codeLabel,decodeGuess,encodeGuess} from '../public/typecrack/rules.js';
import {rankQuality,matchRow} from '../public/typecrack/reports.js';
import {pool,interval,trend} from '../public/typecrack/report-kit.js';
import {cleanReason} from '../server/report-people.js';
/** Answers like the real provider: a spread of probabilities, and a pick that is not the first option. */
const spread=(index=1)=>async(_url,{body})=>{const input=JSON.parse(body),ids=Object.keys(input.questions.choose_guess.criteria),pick=ids[index%ids.length],rest=.4/(ids.length-1);
  return Response.json({model:input.model,answers:{choose_guess:{type:'choice',choice:pick,confidence:.6,probabilities:Object.fromEntries(ids.map(id=>[id,id===pick?.6:rest]))}},usage:{input_tokens:100,output_tokens:10},private_dump:'PROVIDER-DUMP'});};
const world=async(t,options={})=>{const h=await harness({production:true,provider:spread(),...options});t.after(()=>h.close());h.env.TYPESAFE_API_KEY=options.provider===null?'':'SECRET-API-KEY';return h;};
const A=['111111111111111111','Test Player'],B=['999999999999999999','Rival Player'],place={guildId:'777777777777777777',channelId:'666666666666666666'};
const context=(h,session,value=place,expires=Date.now()+3600000)=>run(h.db,'UPDATE web_sessions SET context_json=?,context_expires_at=? WHERE token_hash=?',JSON.stringify(value),expires,session.hash);
async function play(h,{ranked=false,difficulty='normal',humanCode=[0,1,2,5],end='solve'}={}){
  let m=(await h.request('/api/matches',{method:'POST',body:createBody({ranked,difficulty,humanCode})})).data;assert.ok(m.matchId,JSON.stringify(m));const step=async action=>{const r=await h.request(`/api/matches/${m.matchId}/actions`,{method:'POST',body:actionBody(m.revision,action)});assert.equal(r.status,200,JSON.stringify(r.data));m=r.data;};
  await step({type:'GUESS',guess:[0,0,1,1]});if(end==='resign'){await step({type:'RESIGN'});return getMatch(h.db,m.matchId);}if(end==='open')return getMatch(h.db,m.matchId);
  if(m.phase==='human_break')await step({type:'GUESS',guess:(await getMatch(h.db,m.matchId)).secrets.targetForHuman});
  if(end==='jev')await step({type:'STEP_JEV'});else while(m.phase==='jev_break')await step({type:'STEP_JEV'});return getMatch(h.db,m.matchId);
}
const report=async(h,q='')=>(await h.request('/api/reports'+q)).data,log=(h,id)=>h.request(`/api/reports/matches/${id}/log`),make=(h,id,body)=>h.request(`/api/reports/matches/${id}/evidence`,{method:'POST',body});
const jevTurn=m=>m.audit.findIndex(d=>d.source==='jev')+1,otherThan=(m,turn)=>m.audit[turn-1].candidateIds.find(id=>Number(id.slice(2))!==m.audit[turn-1].guessId);

test('my record has real counts and per-turn rows, and another player sees none of it',async t=>{
  const h=await world(t);await h.signIn(...A);const m=await play(h,{ranked:true});await play(h,{end:'resign'});const mine=await report(h);
  assert.equal(mine.coverage.stored,2);const row=mine.matches.find(r=>r.id===m.id),jev=m.audit.filter(d=>d.source==='jev').length;assert.ok(jev>0);assert.equal(row.jev.jev,jev);assert.equal(row.you,m.human_cost);assert.equal(row.eligible,true);
  assert.equal(mine.matches.find(r=>r.id!==m.id).source,'none','no opponent moved, so nothing is called Jev');assert.equal(mine.decisions.length,m.audit.length);assert.ok(mine.decisions.filter(d=>d.source==='jev').every(d=>d.confidence===.6&&d.attempts===1&&d.metric));
  assert.equal(mine.kpis.find(k=>k.label==='Jev decisions').value,jev);assert.equal(mine.tables.find(x=>x.id==='guesses').rows.reduce((n,r)=>n+r[1],0),2);assert.equal(mine.tables.find(x=>x.id==='solves').rows[0][1],1,'the resigned match is not counted as played to the end');
  await h.signIn(...B);const theirs=await report(h);assert.equal(theirs.coverage.stored,0);assert.deepEqual(theirs.matches,[]);assert.equal(theirs.kpis[1].value,null,'no matches means no win rate, not zero');
});
test('filters narrow the record, bad values are refused, and older pages continue without a gap',async t=>{
  const h=await world(t);await h.signIn(...A);await play(h,{difficulty:'easy',end:'resign'});await play(h,{end:'resign'});const count=async q=>(await report(h,q)).matches.length;
  assert.equal(await count('?difficulty=easy'),1);assert.equal(await count('?result=loss'),2);assert.equal(await count('?source=jev'),0);assert.equal(await count('?mode=ranked'),0);assert.equal(await count('?from=2020-01-01&to=2020-01-02'),0);assert.equal(await count('?place=direct&from=2020-01-01'),2);
  for(const bad of ['?difficulty=x','?scope=all','?from=yesterday','?before=nope','?scope=world&player=111111111111111111'])assert.equal((await h.request('/api/reports'+bad)).status,422);
  const cols=(await all(h.db,"SELECT name FROM pragma_table_info('matches')")).map(c=>c.name),source=(await one(h.db,'SELECT id FROM matches LIMIT 1')).id;
  for(let i=0;i<503;i++)await run(h.db,`INSERT INTO matches SELECT ${cols.map(c=>c==='id'?'?':c==='create_request_id'?'?':c==='created_at'?'created_at-?':c).join(',')} FROM matches WHERE id=?`,crypto.randomUUID(),'copy-'+i,1000+(i>>1),source);
  const first=await report(h),second=await report(h,'?before='+first.coverage.next);assert.equal(first.coverage.stored,505);assert.equal(first.matches.length,500);assert.equal(second.matches.length,5);assert.equal(second.coverage.next,null);assert.equal(new Set([...first.matches,...second.matches].map(r=>r.id)).size,505);
});
test('shared scopes and leaderboards name players but carry no match, turn, account or place id',async t=>{
  const h=await world(t),a=await h.signIn(...A);await context(h,a);const m=await play(h,{ranked:true});await h.signIn(...B);await play(h,{ranked:true});
  const world_=await report(h,'?scope=world'),board=(await h.request('/api/leaderboards?difficulty=normal')).data;assert.deepEqual(world_.players.map(p=>p.name).sort(),['Rival Player','Test Player']);assert.deepEqual(world_.players.filter(p=>p.isYou).map(p=>p.name),['Rival Player']);assert.equal(world_.matches,null);assert.equal(world_.decisions,null);
  assert.equal(board.rows.length,2);assert.equal(board.rows.filter(r=>r.isYou).length,1);
  for(const text of [JSON.stringify(world_),JSON.stringify(board)])for(const secret of [m.id,A[0],B[0],m.owner_key,place.guildId,place.channelId,m.secrets.humanTargetSalt,m.state.commitments.targetForJev,m.audit[0].requestHash])assert.ok(!text.includes(secret),'leaked '+secret);
  const pooled=world_.tables.find(x=>x.id==='jev-pooled').rows[0];assert.ok(pooled[2]>0);assert.equal(Math.round(pooled[5]*100),60);
  const rival=world_.players.find(p=>!p.isYou),only=await report(h,'?scope=world&player='+rival.key);assert.equal(only.coverage.selected,1);assert.equal(only.trend,null,'one player’s playing days are not shown to others');
  const b=await h.signIn(...B);await context(h,b);const here=await report(h,'?scope=server');assert.deepEqual(here.players.map(p=>p.name),['Test Player']);assert.notEqual(here.players[0].key,rival.key,'a player code from one scope is not the code in another');assert.equal((await report(h,'?scope=server&player='+rival.key)).coverage.selected,0,'and does not work there');
});
test('server and channel scopes need fresh verified context and use only that context',async t=>{
  const h=await world(t),a=await h.signIn(...A);await context(h,a);await play(h,{ranked:true});await play(h,{end:'resign'});const b=await h.signIn(...B);
  for(const scope of ['server','channel']){const q=`/api/reports?scope=${scope}&guildId=1&channelId=2`;await context(h,b,place,Date.now()-1);assert.equal((await h.request(q)).status,403);await context(h,b);assert.equal((await h.request(q)).data.players.length,1);await context(h,b,{guildId:'1',channelId:'2'});assert.equal((await h.request(q)).data.players.length,0);}
  await context(h,b,{...place,channelId:'2'});assert.equal((await h.request('/api/reports?scope=server')).data.players.length,1);assert.equal((await h.request('/api/reports?scope=channel')).data.players.length,0);
});
test('the log shows the position, ordered options, probabilities, request text and timing of each turn',async t=>{
  const h=await world(t);for(const difficulty of ['easy','normal','hard','jev']){
    const m=await play(h,{difficulty}),{data,status}=await log(h,m.id);assert.equal(status,200);assert.equal(data.turns.length,m.audit.length);assert.equal(data.moves.length,m.state.actions.length);
    data.turns.forEach((turn,i)=>{const d=m.audit[i];assert.equal(turn.source,d.source);assert.deepEqual(turn.options.map(o=>o.id),d.candidateIds);assert.equal(turn.options.filter(o=>o.selected).length,1);assert.equal(turn.position.remainingTotal,d.remainingCount);assert.deepEqual(turn.missing,[]);
      if(d.source!=='jev'){assert.equal(turn.question,null,'nothing was sent');assert.match(turn.blocked,/not a Jev choice/);return;}
      assert.equal(turn.requestMatches,true,difficulty);assert.match(turn.question.instructions,/Typecrack/);assert.deepEqual(turn.options.map(o=>o.probability),d.candidateIds.map(id=>d.probabilities[id]));assert.equal(turn.proposal.exact,true);assert.equal(turn.override,false);assert.equal(turn.timing.attempts.length,1);assert.equal(turn.timing.attempts[0].status,200);assert.ok(turn.timing.attempts[0].latencyMs>=0);assert.equal(turn.blocked,null);
      assert.equal(turn.quality.best===null,difficulty==='easy');});
    const text=JSON.stringify(data);for(const secret of [m.secrets.humanTargetSalt,m.secrets.jevTargetSalt,m.owner_key,'SECRET-API-KEY','PROVIDER-DUMP'])assert.ok(!text.includes(secret));
  }
});
test('nobody else can open a log or make a file, and both stay closed while a match is in progress',async t=>{
  const h=await world(t);await h.signIn(...A);const m=await play(h),turn=jevTurn(m),body={turn,expectedActionId:otherThan(m,turn),reason:'long enough reason'},open=await play(h,{end:'jev'});assert.equal(open.phase,'jev_break');
  assert.equal((await log(h,open.id)).status,409);assert.equal((await make(h,open.id,{...body,turn:1})).status,409);assert.equal((await report(h)).decisions.some(d=>d.matchId===open.id),false);
  assert.equal((await h.request(`/api/reports/matches/${m.id}/evidence`,{method:'POST',body,headers:{'X-CSRF-Token':'wrong'}})).status,403);assert.equal((await make(h,m.id,body)).status,200);
  await h.signIn(...B);assert.equal((await log(h,m.id)).status,404);assert.equal((await make(h,m.id,body)).status,404);
});
test('a Jagged file has exactly the allowed fields and none of the private ones',async t=>{
  const h=await world(t),a=await h.signIn(...A);await context(h,a);const m=await play(h,{ranked:true,difficulty:'hard',humanCode:[5,3,4,2]}),turn=jevTurn(m),audit=structuredClone(m.audit);
  // Junk a future or damaged record might carry next to the known fields.
  Object.assign(audit[turn-1],{rawResponse:'PROVIDER-DUMP',apiKey:'SECRET-API-KEY',reasoning:'PRIVATE-NOTE',errors:['free text with SECRET-API-KEY']});audit[turn-1].attemptLog[0].headers={authorization:'SECRET-API-KEY'};audit[turn-1].selectedFeatures.debug='PRIVATE-NOTE';await run(h.db,'UPDATE matches SET audit_json=? WHERE id=?',JSON.stringify(audit),m.id);
  const before=await one(h.db,'SELECT * FROM matches WHERE id=?',m.id),{data,status}=await make(h,m.id,{turn,expectedActionId:otherThan(m,turn),reason:'Test Player thinks this splits better, mail me@example.com or https://x.test/a?t=1 or <@123456789012345678>, key sk_live_abcdefghij0123456789'});assert.equal(status,200,JSON.stringify(data));const file=data.evidence;
  assert.deepEqual(Object.keys(file),['format','label','purpose','game','difficulty','versions','decision','outcome','playerReport','notRecorded','definitions']);assert.equal(file.label,'Jagged');
  assert.deepEqual(Object.keys(file.decision),['turn','position','question','requestSha256','requestTextConfirmed','options','jevChoice','appliedMove','changedByGame','tiedTopOptions','confidence','topMargin','comparedWithOffered','timing']);assert.deepEqual(Object.keys(file.outcome),['answer','codesLeft','jevFoundTheCode','jevGuesses']);
  assert.equal(data.removedFromReason,5);assert.match(file.playerReport.reason,/splits better/);assert.equal(file.playerReport.expectedMove.offeredToJev,true);assert.ok(!data.filename.includes(m.id));
  const text=JSON.stringify(file);for(const secret of [m.id,m.owner_key,A[0],place.guildId,place.channelId,m.config_id,m.create_request_id,m.secrets.humanTargetSalt,m.secrets.jevTargetSalt,...Object.values(m.state.commitments),...m.audit.map(d=>d.decisionRef),'Test Player','SECRET-API-KEY','PROVIDER-DUMP','PRIVATE-NOTE','example.com','x.test','sk_live','targetFor'])assert.ok(!text.includes(secret),'leaked '+secret);
  const target=codeLabel(m.secrets.targetForHuman),shown=[...file.decision.options.map(o=>o.label),...file.decision.position.history.map(x=>x.label)];if(!shown.some(l=>l.includes(target)))assert.ok(!text.includes(`"${target}"`),'the code the player had to find is not in the file');
  assert.deepEqual(await one(h.db,'SELECT * FROM matches WHERE id=?',m.id),before,'making a file stores nothing');
});
test('only Jev decisions with a different legal code can be reported; fallback and local moves are never Jev',async t=>{
  const h=await world(t);await h.signIn(...A);const m=await play(h),turn=jevTurn(m),ok={turn,expectedActionId:otherThan(m,turn),reason:'long enough reason'},refused=async(id,body)=>{const r=await make(h,id,body);return [r.status,r.data.error.message];};
  assert.match((await refused(m.id,{...ok,expectedActionId:m.audit[turn-1].candidateIds.find(id=>Number(id.slice(2))===m.audit[turn-1].guessId)}))[1],/different move/);assert.match((await refused(m.id,{...ok,expectedActionId:'ZZZZ'}))[1],/four letters/);assert.equal((await refused(m.id,{...ok,turn:99}))[0],404);assert.match((await refused(m.id,{...ok,reason:'a@b.co'}))[1],/10 characters/);assert.equal((await refused(m.id,{...ok,extra:1}))[0],422);
  const outside=Array.from({length:1296},(_,i)=>i).find(i=>!m.audit[turn-1].candidateIds.includes(`g:${String(i).padStart(4,'0')}`)),typed=(await make(h,m.id,{...ok,expectedActionId:codeLabel(decodeGuess(outside)).toLowerCase()})).data.evidence.playerReport.expectedMove;assert.equal(typed.offeredToJev,false);assert.equal(typed.id,`g:${String(outside).padStart(4,'0')}`);
  h.setFetch(async()=>new Response('{}',{status:401}));const failed=await play(h),view=(await log(h,failed.id)).data.turns[0];assert.equal(view.source,'fallback');assert.equal(view.proposal,null);assert.equal(view.fallbackReason,'http_401');assert.deepEqual([view.timing.attempts[0].status,view.timing.attempts[0].error],[401,'http_401']);assert.match(view.blocked,/not Jev/);assert.match((await refused(failed.id,{...ok,turn:1}))[1],/did not choose/);
  const local=await world(t,{provider:null}),own=await play(local);assert.ok(own.audit.every(d=>d.source==='local'));const quiet=(await log(local,own.id)).data;assert.equal(quiet.turns[0].question,null);assert.equal(quiet.turns[0].asked,false);assert.equal((await make(local,own.id,{...ok,turn:1})).status,422);assert.equal((await report(local)).kpis.find(k=>k.label==='Jev decisions').value,0);
});
test('records from before these fields existed still open and say what is missing',async t=>{
  const h=await world(t);await h.signIn(...A);const m=await play(h),turn=jevTurn(m),edit=async change=>{const audit=structuredClone(m.audit);change(audit[turn-1]);await run(h.db,'UPDATE matches SET audit_json=? WHERE id=?',JSON.stringify(audit),m.id);return (await log(h,m.id)).data.turns[turn-1];};
  const untimed=await edit(d=>{delete d.attemptLog;});assert.match(untimed.missing.join(),/time and status of each request/);assert.equal(untimed.timing.attempts[0].latencyMs,null);
  const bare=await edit(d=>{for(const k of ['attemptLog','candidateIds','probabilities','confidence','requestHash','promptVersion','attempts','selectedFeatures'])delete d[k];});assert.equal(bare.optionsFrom,'rules');assert.equal(bare.question,null);assert.equal(bare.confidence,null);assert.equal(bare.quality.best,null);assert.equal(bare.timing.attempts,null);assert.ok(bare.missing.length>=5);
  const older=await edit(d=>{d.candidateIds=['g:0001','g:0002'];});assert.deepEqual(older.options.map(o=>o.features.expectedRemaining),[null,null]);assert.match(older.missing.join(),/no longer gives/);
  const reworded=await edit(d=>{d.requestHash='0'.repeat(64);});assert.equal(reworded.requestMatches,false);assert.equal(reworded.question,null);
  const tied=await edit(d=>{for(const k of Object.keys(d.probabilities))d.probabilities[k]=.03;});assert.equal(tied.proposal.exact,false);assert.match(tied.missing.join(),/tied for the top/);
  // Rows the pre-rename server wrote: they belong to a guest and stay readable in the record.
  const legacy=JSON.parse(await readFile(new URL('./fixtures/legacy-mastermind-matches.json',import.meta.url),'utf8')),rows=legacy.matches??legacy.rows??legacy;assert.ok(rows.length);
  for(const row of rows){const r=matchRow({...row,audit:JSON.parse(row.audit_json??'[]'),config:JSON.parse(row.config_json??'{}')});assert.equal(r.status,'active');assert.equal(r.result,null);}
});
test('report arithmetic: pooling, intervals, trend and rank comparison',()=>{
  assert.deepEqual(pool([{n:1,mean:1,min:1,max:1},{n:3,mean:5,min:2,max:9},null]),{n:4,mean:4,min:1,max:9});assert.equal(interval(0,0),null);assert.deepEqual(trend([]).points,[]);
  assert.deepEqual(rankQuality({selectedFeatures:{expectedRank:3}}),{metric:'Rank by expected codes left',best:false,regret:2});assert.equal(rankQuality({selectedFeatures:{expectedRank:1}}).best,true);assert.equal(rankQuality({selectedFeatures:{guessId:1}}).best,null);assert.equal(encodeGuess([0,0,0,1]),1);
  assert.deepEqual(cleanReason('AABB leaves 12 codes, CDEF leaves 9.'),{text:'AABB leaves 12 codes, CDEF leaves 9.',removed:0});
});
test('the page has two top-level views, and every report tab names a panel that exists',async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8'),ids=[...html.matchAll(/ id="([\w-]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
  for(const place of ['nav','bar'])for(const view of ['play','reports'])assert.ok(ids.includes(`${place}-${view}`));const tabs=[...html.matchAll(/id="(tab-\w+)" data-page="(\w+)" role="tab"[^>]*aria-controls="([\w-]+)"/g)];assert.equal(tabs.length,9);
  for(const [,id,page,panel] of tabs){assert.equal(panel,'page-'+page);assert.match(html,new RegExp(`id="${panel}"[^>]*role="tabpanel" aria-labelledby="${id}"`));}assert.ok(html.indexOf('id="humanBoard"')<html.indexOf('id="view-reports"'));
});
test('the page keeps the match while Reports is open, and a player can inspect and download one decision',async t=>{
  const h=await world(t);await play(h,{difficulty:'hard'});const calls=[],fetch=async(url,{method='GET',body,headers={}}={})=>{assert.ok(String(url).startsWith('/'),'no outside request');calls.push(`${method} ${url}`);const {data,status}=await h.request(url,{method,body,headers:method==='GET'?{}:{'X-CSRF-Token':headers['X-CSRF-Token']}});return Response.json(data,{status});};
  const $=await openPage(t,{fetch,ready:$=>!$('guessComposer').classList.contains('hidden')&&!$('resign').disabled}),hidden=id=>$(id).classList.contains('hidden'),settle=async check=>{for(const end=Date.now()+5000;!check();await new Promise(r=>setTimeout(r,5)))if(Date.now()>end)throw Error('timed out: '+$('report-status').textContent+' / '+$('notice').textContent);};
  assert.ok(!calls.some(c=>c.includes('/api/reports')),'reports load only when opened');await $('guessPalette').children[2].click();const board=$('humanBoard').children,matches=(await one(h.db,'SELECT COUNT(*) AS n FROM matches')).n;
  await $('bar-reports').click();await settle(()=>/Finished matches/.test(textOf($('page-overview'))));assert.equal(hidden('page-play'),true);assert.equal(hidden('view-reports'),false);assert.equal($('nav-reports').attributes['aria-current'],'page');assert.match($('report-status').textContent,/Your own stored matches: 2 selected/);
  for(const name of ['players','matches','game','log']){await $('tab-'+name).click();await settle(()=>$('page-'+name).children.length&&!hidden('page-'+name));assert.equal($('tab-'+name).attributes['aria-selected'],'true');}
  await press($('page-log'),/^Inspect turn/);await settle(()=>/Match log ready/.test($('report-status').textContent));const text=textOf($('page-log'));for(const part of ['Position before the move','Options in order','Jev probability','Question sent to Jev','Versions, timing and requests','as Jagged'])assert.match(text,new RegExp(part));
  const form=walk($('page-log')).find(n=>n.tagName==='FORM'),move=walk(form).find(n=>n.tagName==='SELECT'),options=walk(move).filter(n=>n.tagName==='OPTION'&&n.value);move.value=options[0].value;walk(form).find(n=>n.tagName==='TEXTAREA').value='This would have left fewer codes on average.';
  await form.listeners.submit[0]({preventDefault(){}});await settle(()=>/Review before you download/.test(textOf($('page-log'))));const shown=JSON.parse(walk($('page-log')).find(n=>n.tagName==='PRE').children[0].textContent);assert.equal(shown.label,'Jagged');assert.equal(shown.playerReport.expectedMove.id,options[0].value);
  await $('bar-play').click();assert.equal(hidden('page-play'),false);assert.equal(hidden('view-reports'),true);assert.equal($('humanBoard').children,board,'the board was not rebuilt');assert.match($('guessSlots').children[0].attributes['aria-label'],/position 1: C/,'the half-typed guess is still there');assert.equal((await one(h.db,'SELECT COUNT(*) AS n FROM matches')).n,matches);
});
test('changing scope clears the old rows at once, a refusal leaves none behind, and a late answer is dropped',async t=>{
  const h=await world(t),b=await h.signIn(...B);await context(h,b,{...place,channelId:'444444444444444444'});await play(h,{ranked:true});const a=await h.signIn(...A);await context(h,a);await play(h,{ranked:true});
  let hold=null;const fetch=async(url,{method='GET',body,headers={}}={})=>{const {data,status}=await h.request(url,{method,body,headers:method==='GET'?{}:{'X-CSRF-Token':headers['X-CSRF-Token']}});if(hold&&url.includes('scope=server')){const wait=hold;hold=null;await wait;}return Response.json(data,{status});};
  const $=await openPage(t,{fetch,ready:$=>!$('guessComposer').classList.contains('hidden')&&!$('resign').disabled}),settle=async check=>{for(const end=Date.now()+5000;!check();await new Promise(r=>setTimeout(r,5)))if(Date.now()>end)throw Error('timed out: '+$('report-status').textContent);};
  const names=()=>['overview','players','matches','log','game'].map(n=>textOf($('page-'+n))).join(' '),scope=value=>{const box=walk($('report-filters')).find(n=>n.attributes.id==='rp-scope');box.value=value;box.listeners.change[0]();};
  await $('nav-reports').click();await $('tab-players').click();await settle(()=>$('report-filters').children.length);scope('server');await settle(()=>/Rival Player/.test(names())&&/Test Player/.test(names()));
  await context(h,a,place,Date.now()-1);scope('channel');assert.doesNotMatch(names(),/Rival Player/,'cleared before the answer arrives');await settle(()=>/fresh \/play link/.test($('report-status').textContent));assert.doesNotMatch(names(),/Rival Player/);
  await context(h,a);let release;hold=new Promise(r=>{release=r;});scope('server');scope('channel');await settle(()=>/Test Player/.test(names()));release();await new Promise(r=>setTimeout(r,60));assert.doesNotMatch(names(),/Rival Player/,'the late server answer is not shown under channel');
  const board=$('leaderTable'),pick=value=>{$('leaderScope').value=value;return $('leaderScope').listeners.change[0]();};$('leaderDifficulty').value='normal';pick('server');await settle(()=>/Rival Player/.test(textOf(board)));
  await context(h,a,place,Date.now()-1);pick('channel');assert.equal(textOf(board),'');await settle(()=>/fresh \/play link/.test(textOf(board)));assert.doesNotMatch(textOf(board),/Rival Player/);
});
