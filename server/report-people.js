// Report parts that only the server needs: the named player table, and cleaning of what a player typed into a report file.
import {tally,pool,total,keysOf} from '../public/typecrack/report-kit.js';
export function players(rows,established){
  return keysOf(rows,r=>r.player.key).map(k=>{const own=rows.filter(r=>r.player.key===k),t=tally(own),c=pool(own.map(r=>r.jev.confidence)),l=pool(own.map(r=>r.jev.latency));
    return {key:k,name:own[0].player.name,isYou:own[0].player.isYou,games:t.finished,wins:t.wins,losses:t.losses,draws:t.draws,winRate:t.winRate,interval:t.interval,you:t.you,opp:t.opp,
      jevDecisions:total(own.map(r=>r.jev.jev)),confidence:c.mean,latencyMs:l.mean,established:t.finished>=established};
  }).sort((a,b)=>b.established-a.established||b.interval[0]-a.interval[0]||b.games-a.games||a.key.localeCompare(b.key));
}
/** What a player typed is theirs to share, but slips are easy: contact details, links, long numbers and key-like strings are cut. */
export function cleanReason(text,privateWords=[]){
  let out=String(text).normalize('NFC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g,' ').replace(/\s+/g,' ').trim(),removed=0;
  const cut=(pattern,label)=>{out=out.replace(pattern,()=>{removed++;return `[${label} removed]`;});};
  cut(/[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/g,'email');cut(/\b(?:https?:\/\/|www\.|discord\.gg\/)\S+/gi,'link');cut(/<[@#][!&]?\d+>/g,'mention');cut(/(^|\s)@[\w.]{2,}/g,'mention');
  for(const word of privateWords)if(typeof word==='string'&&word.trim().length>=3)cut(new RegExp(word.trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'giu'),'name');
  cut(/\b(?=\w*\d)[\w-]{20,}\b/g,'code');cut(/\+?\d[\d\s().-]{7,}\d/g,'number');
  return {text:out,removed};
}
