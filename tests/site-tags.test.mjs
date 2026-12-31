// The Google Tag Manager loader (public/site-tags.js) and the events (public/track.js), offline: nothing here contacts Google.
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {harness,fakeJev} from './helpers.mjs';
import {openPage} from './browser-stub.mjs';
import {run,getMatch} from '../server/db.js';
const read=name=>readFile(new URL('../public/'+name,import.meta.url),'utf8');
const loader=await read('site-tags.js'),html=await read('index.html'),LIVE='https://mastermind.jevplay.games/';
function load(href,referrer=''){
  const scripts=[],window={};
  vm.runInNewContext(loader,{window,location:{href},document:{referrer,createElement:()=>({}),head:{append:s=>scripts.push(s.src)}},URL,URLSearchParams,Date});
  // Array.from: the loader pushes the arguments object, as gtag.js requires.
  return {scripts,layer:window.dataLayer&&JSON.parse(JSON.stringify(window.dataLayer.map(e=>e.length===undefined?e:Array.from(e))))};
}
test('the loader is in the head before every module and is the only place with the container id',async()=>{
  assert.ok(html.indexOf('<script src="/site-tags.js"></script>')>0&&html.indexOf('/site-tags.js')<html.indexOf('type="module"'));
  assert.equal(html.match(/GTM-|googletagmanager/g),null,'no inline snippet and no noscript frame');
  assert.equal(loader.match(/GTM-[A-Z0-9]+/g).length,1);
  for(const file of ['game.js','reports.js','track.js'])assert.doesNotMatch(await read(file),/GTM-/);
});
test('the loader runs on the live host only, and never for a Discord Activity',()=>{
  for(const href of ['http://127.0.0.1:8787/','https://typecrack.jevplay.games/','https://jevplay.games/','https://mastermind.jevplay.games.evil.example/','https://123.discordsays.com/?frame_id=1',LIVE+'?frame_id=1&instance_id=2'])
    assert.deepEqual(load(href),{scripts:[],layer:undefined},href);
  assert.deepEqual(load(LIVE).scripts,['https://www.googletagmanager.com/gtm.js?id=GTM-PK3C7KPB']);
});
test('consent defaults come first, then the cleaned address, then the container',()=>{
  const {layer}=load(LIVE+'play/typecrack?utm_source=x&launch=SECRET&utm_campaign=y#SECRET','https://ref.example/private?q=SECRET');
  assert.deepEqual(layer.map(e=>Array.isArray(e)?e.slice(0,2).map(v=>typeof v==='string'?v:'values').join(' '):Object.keys(e).join(' ')),
    ['consent default','consent default','set values','page_location page_referrer','gtm.start event']);
  for(const [,,values] of layer.slice(0,2))for(const ad of ['ad_storage','ad_user_data','ad_personalization'])assert.equal(values[ad],'denied');
  assert.equal(layer[0][2].analytics_storage,'granted');assert.equal(layer[0][2].region,undefined);
  assert.equal(layer[1][2].analytics_storage,'denied');assert.equal(new Set(layer[1][2].region).size,32);
  for(const code of ['DE','FR','IS','LI','NO','GB','CH'])assert.ok(layer[1][2].region.includes(code),code);
  const page={page_location:LIVE+'play/typecrack?utm_source=x&utm_campaign=y',page_referrer:'https://ref.example'};
  assert.deepEqual(layer[2],['set',page]);assert.deepEqual(layer[3],page);assert.doesNotMatch(JSON.stringify(layer),/SECRET|private/);
});
test('the referrer keeps its path only for this site',()=>{
  assert.equal(load(LIVE,LIVE+'x?launch=1#y').layer[3].page_referrer,LIVE+'x');
  assert.equal(load(LIVE,'https://jevplay.games/a?b=1').layer[3].page_referrer,'https://jevplay.games');
  assert.equal(load(LIVE).layer[3].page_referrer,'');
});
test('only pages outside Discord may load Google, and nothing inline is allowed',async t=>{
  const h=await harness({production:true});t.after(()=>h.close());
  const csp=async path=>(await h.request(path,{raw:true})).response.headers.get('content-security-policy');
  const page=await csp('/');
  assert.match(page,/script-src 'self' https:\/\/www\.googletagmanager\.com;/);
  assert.match(page,/img-src 'self' data: https:\/\/www\.googletagmanager\.com https:\/\/\*\.google-analytics\.com;/);
  assert.match(page,/connect-src 'self' https:\/\/www\.googletagmanager\.com https:\/\/\*\.google-analytics\.com;/);
  assert.doesNotMatch(page,/unsafe/);
  assert.doesNotMatch(await csp('/?frame_id=1'),/google/);assert.doesNotMatch(await csp('/api/health'),/google/);
});

// ---- Events: the real page script against the real Worker handler, with the provider stubbed. ----
const KEYS=['event','game_name','opponent','difficulty','ranked','result','method','content_type','content_id','export_format','results_count'];
const used=e=>Object.fromEntries(Object.entries(e).filter(([,v])=>v!==undefined));
const JEV={game_name:'mastermind',opponent:'jev',difficulty:'jev',ranked:false};
async function player(t,{tags=true,...options}={}){
  const h=await harness({production:true,provider:fakeJev(),...options}),v={h,events:[],id:null,intercept:null};
  t.after(()=>{delete globalThis.dataLayer;delete globalThis.confirm;h.close();});
  globalThis.confirm=()=>true;if(tags)globalThis.dataLayer=v.events;
  const serve=async(url,{method='GET',body,headers={}}={})=>{
    const {data,status}=await h.request(url,{method,body,headers:method==='GET'?{}:{'X-CSRF-Token':headers['X-CSRF-Token']}});if(data?.matchId)v.id=data.matchId;return Response.json(data,{status});};
  v.serve=serve;
  v.open=(more={})=>openPage(t,{fetch:async(url,init)=>await v.intercept?.(url,init)??serve(url,init),ready:$=>!$('guessComposer').classList.contains('hidden')&&!$('resign').disabled,...more});
  v.take=()=>{const all=v.events.splice(0);for(const e of all)assert.deepEqual(Object.keys(e),KEYS,'every push sets every key');return all.map(used);};
  v.guess=async($,code)=>{for(const symbol of code)await $('guessPalette').children[symbol].click();await $('submitGuess').click();};
  v.target=async()=>(await getMatch(h.db,v.id)).secrets.targetForHuman;
  v.wrong=async()=>{const [a,...rest]=await v.target();return [(a+1)%6,...rest];};
  return v;
}
const outcome=async v=>(await getMatch(v.h.db,v.id)).state.outcome;

test('a server match reports one start at the first confirmed guess and one finish, and a reload repeats neither',async t=>{
  const v=await player(t);let $=await v.open();
  assert.deepEqual(v.take(),[],'opening the page starts a match but nobody has played');
  await v.guess($,await v.wrong());assert.deepEqual(v.take(),[{event:'game_start',...JEV}]);
  await v.guess($,await v.wrong());assert.deepEqual(v.take(),[],'a second guess is not a second start');
  const id=v.id;$=await v.open();assert.equal(v.id,id);assert.deepEqual(v.take(),[],'a resumed match does not start again');
  await v.guess($,await v.target());assert.equal($('phaseLabel').textContent,'MATCH COMPLETE');
  assert.deepEqual(v.take(),[{event:'game_finish',...JEV,result:await outcome(v)}]);
  await v.open({local:{'mm:currentMatchId':JSON.stringify(id)}});assert.notEqual(v.id,id,'the finished match was loaded, then a new one opened');
  assert.deepEqual(v.take(),[],'a finished match does not finish again');
});
test('a refused guess reports nothing, and one accepted unseen is reported after the retry',async t=>{
  const v=await player(t),$=await v.open(),code=await v.wrong(),action=/actions$/;
  v.intercept=url=>action.test(url)?Response.json({error:{code:'x',message:'Refused.'}},{status:503}):null;
  await v.guess($,code);assert.deepEqual(v.take(),[]);
  v.intercept=async(url,init)=>{if(!action.test(url))return null;v.intercept=null;await v.serve(url,init);throw new TypeError('Failed to fetch');};
  await $('submitGuess').click();assert.deepEqual(v.take(),[]);
  await $('retryRequest').click();assert.equal($('humanScore').textContent,'1 / 10');assert.deepEqual(v.take(),[{event:'game_start',...JEV}]);
});
test('resignation and the deadline have their own results, and a match never played has no finish',async t=>{
  const v=await player(t),$=await v.open();
  await $('resign').click();assert.equal($('phaseLabel').textContent,'MATCH COMPLETE');assert.deepEqual(v.take(),[]);
  for(const result of ['resigned','expired']){
    await $('nextMatch').click();$('difficulty').value='easy';await $('start').click();await v.guess($,await v.wrong());
    assert.deepEqual(v.take(),[{event:'game_start',...JEV,difficulty:'easy'}]);
    if(result==='expired')await run(v.h.db,'UPDATE matches SET expires_at=? WHERE id=?',Date.now()-1,v.id);
    await $('resign').click();assert.deepEqual(v.take(),[{event:'game_finish',...JEV,difficulty:'easy',result}]);
  }
});
test('the local solver, on the server or in the browser, is reported as local',async t=>{
  const v=await player(t,{provider:null}),$=await v.open(),LOCAL={...JEV,opponent:'local'};
  await v.guess($,await v.wrong());await $('resign').click();
  await $('nextMatch').click();await $('localStart').click();await v.guess($,[0,1,2,3]);await $('resign').click();
  const both=[{event:'game_start',...LOCAL},{event:'game_finish',...LOCAL,result:'resigned'}];assert.deepEqual(v.take(),[...both,...both]);
});
test('a match open in two tabs is counted once',async t=>{
  const v=await player(t),first=await v.open();await v.guess(first,await v.wrong());assert.equal(v.take().length,1);
  const {trackMatch}=await import('../public/track.js?tab=2'),state=(history,ended)=>[{matchId:v.id,legs:{human:{history}},opponent:'Jev + deterministic analysis',difficulty:'jev',ranked:false,finishReason:'resign',outcome:'loss'},ended];
  trackMatch(...state([],false));trackMatch(...state([1],false));assert.deepEqual(v.take(),[],'the other tab already reported the start');
  trackMatch(...state([1],true));assert.equal(v.take()[0].event,'game_finish');
  await first('resign').click();assert.deepEqual(v.take(),[],'and here the finish');
});
test('reports and exports: chosen by the player, once, with no value left over and no private data',async t=>{
  const v=await player(t),$=await v.open();await v.guess($,await v.wrong());await $('resign').click();v.take();
  const report=content_id=>({event:'select_content',game_name:'mastermind',content_type:'report',content_id});
  await $('nav-reports').click();await $('bar-reports').click();await $('tab-benchmarks').click();await $('tab-benchmarks').click();
  await $('nav-play').click();await $('nav-reports').click();
  assert.deepEqual(v.take(),['overview','benchmarks','benchmarks'].map(report));
  const url=Object.getOwnPropertyDescriptor(URL,'createObjectURL');URL.createObjectURL=()=>'blob:test';
  try{await $('exportRecord').click();}finally{Object.defineProperty(URL,'createObjectURL',url);}
  assert.deepEqual(v.take(),[{event:'export_data',game_name:'mastermind',export_format:'json'}]);
});
test('a completed sign-in is reported once, and an abandoned one never',async t=>{
  const v=await player(t);let $=await v.open();await $('login').click();assert.equal(sessionStorage.getItem('mm:login-started'),'1');
  const started={session:{'mm:login-started':'1'}};
  await v.open(started);assert.equal(sessionStorage.getItem('mm:login-started'),null);assert.deepEqual(v.take(),[],'returned as a guest');
  await v.h.signIn();await v.open();assert.deepEqual(v.take(),[],'already signed in');
  await v.open(started);assert.deepEqual(v.take(),[{event:'login',game_name:'mastermind',method:'Discord'}]);assert.equal(sessionStorage.getItem('mm:login-started'),null);
});
test('without the loader the page plays and nothing is recorded',async t=>{
  const v=await player(t,{tags:false}),$=await v.open();await v.guess($,await v.wrong());assert.equal($('humanScore').textContent,'1 / 10');
  await $('login').click();assert.equal(globalThis.dataLayer,undefined);assert.equal(sessionStorage.getItem('mm:login-started'),null);assert.equal(localStorage.getItem('mm:counted'),null);
});
