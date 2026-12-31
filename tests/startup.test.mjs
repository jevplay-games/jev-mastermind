// Opening the page must leave a guest ready to enter a first guess, without duplicate matches, ranked matches or
// provider calls. Loads the real public/game.js (tests/browser-stub.mjs) against the real Worker handler.
import test from 'node:test';import assert from 'node:assert/strict';
import {harness,createBody,actionBody,fakeJev} from './helpers.mjs';
import {openPage} from './browser-stub.mjs';
import {all,run,getMatch} from '../server/db.js';
import {discordReady} from '../public/activity.js';
async function world(t,options={}){
  let calls=0;const jev=fakeJev(),h=await harness({production:true,provider:(...a)=>{calls++;return jev(...a);},...options});t.after(()=>h.close());
  const w={h,log:[],intercept:()=>null,calls:()=>calls};
  w.fetch=async(url,{method='GET',body,headers={}}={})=>{
    w.log.push(`${method} ${url}`);const forced=await w.intercept(method,url,body);if(forced)return forced;
    const {data,status}=await h.request(url,{method,body,headers:method==='GET'?{}:{'X-CSRF-Token':headers['X-CSRF-Token']}});return Response.json(data,{status});
  };
  w.open=options=>openPage(t,{fetch:w.fetch,ready:$=>!$('guessComposer').classList.contains('hidden')&&!$('resign').disabled,...options});
  w.matches=()=>all(h.db,'SELECT * FROM matches ORDER BY created_at');
  w.create=async body=>(await h.request('/api/matches',{method:'POST',body:createBody(body)})).data;
  return w;
}
const fail=(status,code='x')=>Response.json({error:{code,message:'Refused.'}},{status});
const playable=async $=>{ // the four palette taps a first guess needs
  assert.equal($('guessComposer').classList.contains('hidden'),false);assert.equal($('setup').classList.contains('hidden'),true);
  for(const symbol of [0,1,2,3])await $('guessPalette').children[symbol].click();assert.equal($('submitGuess').disabled,false);
};
test('a clean guest can guess at once: one unranked match and no provider call',async t=>{
  const w=await world(t),$=await w.open();await playable($);
  const rows=await w.matches();assert.equal(rows.length,1);assert.equal(rows[0].started_ranked,0);assert.equal(w.calls(),0);assert.equal($('modeBadge').textContent,'JEV / PRACTICE');
  await $('submitGuess').click();assert.equal($('humanScore').textContent,'1 / 10');
});
test('without a Jev key the same start is labelled as the local solver',async t=>{
  const w=await world(t,{provider:null}),$=await w.open();await playable($);assert.equal($('modeBadge').textContent,'LOCAL OPPONENT / NOT JEV');assert.equal($('jev-title').textContent,'Local solver');
});
test('a signed-in player is never put into a ranked match by opening the page',async t=>{
  const w=await world(t);await w.h.signIn();const $=await w.open();await playable($);
  assert.equal($('ranked').disabled,false,'ranked is available to this player');assert.equal($('ranked').checked,false);assert.deepEqual((await w.matches()).map(m=>m.started_ranked),[0]);
});
test('a match in progress is resumed, not duplicated',async t=>{
  const w=await world(t),match=await w.create(),$=await w.open();await playable($);
  assert.deepEqual((await w.matches()).map(m=>m.id),[match.matchId]);assert.ok(!w.log.includes('POST /api/matches'));
});
test('an opponent leg left mid-way continues by itself after a reload',async t=>{
  const w=await world(t,{provider:null}),match=await w.create(),guess=(await getMatch(w.h.db,match.matchId)).secrets.targetForHuman;
  await w.h.request(`/api/matches/${match.matchId}/actions`,{method:'POST',body:actionBody(match.revision,{type:'GUESS',guess})});
  await w.open({ready:$=>!$('nextMatch').classList.contains('hidden')&&!$('stepJev').disabled});
  const rows=await w.matches();assert.equal(rows.length,1);assert.equal(rows[0].phase,'complete');
});
test('a stored match that finished, or expired while the player was away, does not hold the board',async t=>{
  for(const expired of [false,true])await t.test(expired?'expired':'finished',async t=>{
    const w=await world(t),match=await w.create();
    if(expired)await run(w.h.db,'UPDATE matches SET expires_at=? WHERE id=?',Date.now()-1,match.matchId);
    else await w.h.request(`/api/matches/${match.matchId}/actions`,{method:'POST',body:actionBody(match.revision,{type:'RESIGN'})});
    await playable(await w.open({local:{'mm:currentMatchId':JSON.stringify(match.matchId)}}));
    assert.deepEqual((await w.matches()).map(m=>m.phase).sort(),['forfeit','human_break']);
  });
});
test('a match in progress that cannot be loaded is left alone and no second match opens',async t=>{
  const w=await world(t),match=await w.create();w.intercept=(m,u)=>u===`/api/matches/${match.matchId}`?fail(503):null;
  const $=await w.open({ready:$=>/could not be loaded/.test($('notice').textContent)});
  assert.equal($('localStart').disabled,false);assert.equal((await w.matches()).length,1);assert.equal((await getMatch(w.h.db,match.matchId)).revision,0);
});
test('a start that the server never confirmed is not replaced by another match',async t=>{
  const w=await world(t);w.intercept=async(method,url,body)=>{if(method==='POST'){await w.h.request(url,{method,body});throw new TypeError('Failed to fetch');}};
  await w.open({ready:$=>/did not confirm/.test($('notice').textContent)});assert.equal((await w.matches()).length,1);
});
test('a failed session or a refused start still leaves a playable board labelled as practice, not Jev',async t=>{
  const cases={'session endpoint 503':(m,u)=>u==='/api/me'?fail(503):null,unreachable:()=>{throw new TypeError('Failed to fetch');},
    'start quota reached':m=>m==='POST'?fail(429,'rate_limit'):null,'cookies blocked':m=>m==='POST'?fail(401):null};
  for(const [name,intercept] of Object.entries(cases))await t.test(name,async t=>{
    const w=await world(t);w.intercept=intercept;const $=await w.open();await playable($);
    assert.equal((await w.matches()).length,0);assert.equal(w.calls(),0);assert.equal($('modeBadge').textContent,'BROWSER PRACTICE / NOT JEV');assert.match($('notice').textContent,/not Jev/);
  });
});
test('a silent Discord client cannot hold the game back',async()=>{
  await assert.rejects(discordReady({ready:()=>new Promise(()=>{})},10),/did not answer/);await discordReady({ready:async()=>{}},10);
});
