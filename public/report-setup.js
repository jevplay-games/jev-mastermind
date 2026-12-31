// Connects the shared Reports view to Typecrack: its filters, words and API.
import {mountReports} from './reports.js';
import {DIFFICULTY_NAMES,MODE_NAMES,REASON_NAMES} from './typecrack/reports.js';
import {SOURCE_NAMES} from './typecrack/report-kit.js';
import {csvText} from './typecrack/analytics.js';
const $=id=>document.getElementById(id),options=names=>Object.entries(names);
export function startReports({api,download,online,open}){
  // Browser practice is never sent to the server, so without a session there is nothing stored to report on.
  const ready=()=>{if(!online())throw new Error('Reports need the server, which is not reachable. Browser practice stays on this page: open Match analysis when that match ends.');};
  return mountReports({panel:name=>$(`page-${name}`),filters:$('report-filters'),status:$('report-status'),save:download,csv:csvText,open,
    get:async path=>{ready();return api(path);},post:async(path,body)=>{ready();return api(path,{method:'POST',body});},
    replay:async id=>download(`typecrack-${id}-replay.json`,JSON.stringify(await api(`/matches/${id}/replay`),null,2)),
    words:{slug:'typecrack',moves:'guesses',gameTitle:'Codes and guesses',difficulties:DIFFICULTY_NAMES,modes:MODE_NAMES,reasons:REASON_NAMES,sources:{...SOURCE_NAMES,forced:'Forced by the rules'},
      filters:[{key:'difficulty',label:'Difficulty',options:options(DIFFICULTY_NAMES)},{key:'mode',label:'Match type',ownOnly:true,options:options(MODE_NAMES)},{key:'source',label:'Opponent',ownOnly:true,options:[['jev','Jev'],['fallback','Jev with fallback'],['local','Local solver, not Jev'],['none','No opponent moves']]},
        {key:'result',label:'Result',options:[['win','Player won'],['loss','Player lost'],['draw','Draw'],['active','In progress']]},{key:'place',label:'Opened from',ownOnly:true,options:[['server','Verified Discord launch'],['direct','Directly']]}]}});
}
