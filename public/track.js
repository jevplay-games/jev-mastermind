// Events for Google Tag Manager. Without the loader (site-tags.js) there is no dataLayer and nothing here does anything.
// Never pass names, Discord ids, match ids, codes, guesses or tokens. The event plan is in docs/GOOGLE-ANALYTICS.md.
const TAG_KEYS=['game_name','opponent','difficulty','ranked','result','method','content_type','content_id','export_format','results_count'];
/** Data layer values persist between pushes, so every push sets every key. */
export function track(event,params={}){
  const values={game_name:'mastermind',...params};
  globalThis.dataLayer?.push({event,...Object.fromEntries(TAG_KEYS.map(key=>[key,values[key]]))});
}
/* The same match can be open in two tabs. The last report is noted in this browser, so the second tab does not repeat it. */
function counted(id,what){
  try{const last=localStorage.getItem('mm:counted');if(last===`${id} ${what}`||last===`${id} finish`)return true;localStorage.setItem('mm:counted',`${id} ${what}`);}catch{/* Storage is optional. */}
  return false;
}
let seen={};
/** Called on every render: the page only ever holds a match the server, or browser practice, has confirmed. A match is only a
    baseline when first seen, so a reload repeats nothing. A start is the player's first guess, because the page opens a
    match by itself. A match left before that guess has no finish. */
export function trackMatch(match,ended){
  if(!match||!globalThis.dataLayer)return;
  const moved=match.legs.human.history.length>0;
  if(match.matchId!==seen.id)seen={id:match.matchId,started:moved,ended};
  const game={opponent:match.opponent.startsWith('Local')?'local':'jev',difficulty:match.difficulty,ranked:Boolean(match.ranked)};
  if(moved&&!seen.started){seen.started=true;if(!counted(match.matchId,'start'))track('game_start',game);}
  if(!ended||seen.ended)return;
  seen.ended=true;
  if(seen.started&&!counted(match.matchId,'finish'))track('game_finish',{...game,result:{resign:'resigned',expire:'expired'}[match.finishReason]??match.outcome});
}
/* Sign-in leaves the page, so the click is remembered for this tab and counted once the server names a user. */
const TAG_LOGIN='mm:login-started';
export function loginStarted(){if(globalThis.dataLayer)try{sessionStorage.setItem(TAG_LOGIN,'1');}catch{/* The sign-in is not counted. */}}
export function loginSettled(signedIn){
  if(!globalThis.dataLayer)return;
  try{if(!sessionStorage.getItem(TAG_LOGIN))return;sessionStorage.removeItem(TAG_LOGIN);}catch{return;}
  if(signedIn)track('login',{method:'Discord'});
}
export const trackReport=section=>track('select_content',{content_type:'report',content_id:section});
/** Only the file type: the names contain match ids. */
export const trackExport=name=>track('export_data',{export_format:name.split('.').pop()});
