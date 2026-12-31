// The smallest browser that public/game.js needs, so node:test can load the real page script against the real Worker
// handler. It has no layout, CSS or focus rules: tests/ui.spec.js covers those in Chromium.
class Node {
  constructor(tag='div'){Object.assign(this,{tagName:tag.toUpperCase(),kids:[],dataset:{},listeners:{},attributes:{},textContent:'',value:'',disabled:false,checked:false,style:{removeProperty(){}}});
    let names=new Set();Object.defineProperty(this,'className',{get:()=>[...names].join(' '),set:v=>{names=new Set(v.split(' ').filter(Boolean));}});
    this.classList={add:n=>names.add(n),remove:n=>names.delete(n),contains:n=>names.has(n),toggle:(n,on=!names.has(n))=>{on?names.add(n):names.delete(n);return on;}};}
  get children(){return this.kids;}
  append(...nodes){this.kids.push(...nodes);}
  prepend(...nodes){this.kids.unshift(...nodes);}
  replaceChildren(...nodes){this.kids=nodes;}
  setAttribute(name,value){this.attributes[name]=value;}
  removeAttribute(name){delete this.attributes[name];}
  addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);}
  querySelector(){return null;}
  focus(){}
  async click(){for(const fn of this.listeners.click??[])await fn({target:this,preventDefault(){}});}
}
/** All text under an element, and the first control whose own text or label matches: what a player could read or press. */
export const textOf=node=>[node.textContent,...node.children.map(textOf)].filter(Boolean).join(' ');
export const walk=node=>[node,...node.children.flatMap(walk)];
export const press=(root,match)=>{const found=walk(root).find(n=>n.tagName==='BUTTON'&&(match.test(textOf(n))||match.test(n.attributes['aria-label']??'')));if(!found)throw Error(`no button ${match}`);return found.click();};
const memory=seed=>{const map=new Map(Object.entries(seed));return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};};
let loads=0;
/** Opens the page once with the controls index.html ticks or disables. Resolves when `ready($)` is true; fails after 8 s. */
export async function openPage(t,{fetch,ready,local={},session={}}){
  const elements=new Map(),$=id=>{if(!elements.has(id))elements.set(id,new Node());return elements.get(id);};
  $('autoJev').checked=true;$('ranked').disabled=true;for(const id of ['guessComposer','jevControls','matchStatus','view-reports'])$(id).className='hidden';
  const globals={Node,localStorage:memory(local),sessionStorage:memory(session),location:{href:'http://127.0.0.1:8787/',pathname:'/'},history:{replaceState(){}},fetch,
    document:{getElementById:$,createElement:tag=>new Node(tag),createElementNS:(_,tag)=>new Node(tag),createTextNode:text=>Object.assign(new Node('#text'),{textContent:text}),querySelector:$,querySelectorAll:()=>[],addEventListener(){}}};
  const before=Object.fromEntries(Object.keys(globals).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  for(const [k,value] of Object.entries(globals))Object.defineProperty(globalThis,k,{value,configurable:true,writable:true});
  t.after(()=>{for(const [k,d] of Object.entries(before))d?Object.defineProperty(globalThis,k,d):delete globalThis[k];});
  await import(`../public/game.js?load=${++loads}`);
  for(const end=Date.now()+8000;!ready($);await new Promise(r=>setTimeout(r,5)))if(Date.now()>end)throw Error(`page never became ready: ${$('resultTitle').textContent} / ${$('notice').textContent}`);
  await new Promise(r=>setTimeout(r,20)); // let the last awaits of bootstrap() finish
  return $;
}
