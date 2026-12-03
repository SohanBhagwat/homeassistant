export interface Entity { entity_id: string; state: string; attributes: Record<string, any>; last_changed?: string; }
export interface Hass { states: Record<string, Entity>; entities?: Record<string, any>; devices?: Record<string, any>; areas?: Record<string, any>; floors?: Record<string, any>; user?: {name?: string; is_admin?: boolean}; themes?: {darkMode?: boolean}; locale?: {language?: string}; config?: {unit_system?: {temperature?: string}}; connection?: {connected?: boolean}; callService: (domain:string, service:string, data?:Record<string,unknown>)=>Promise<unknown>; callWS?: (message:Record<string,unknown>)=>Promise<any>; }
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] { const e=document.createElement(tag); if(className)e.className=className; if(text!==undefined)e.textContent=text; return e; }
export function icon(name:string) { const e=document.createElement('ha-icon');e.setAttribute('icon',name);return e; }
export function button(label:string, glyph:string, action:()=>void, cls='icon-button') {const e=el('button',cls);e.type='button';e.setAttribute('aria-label',label);e.title=label;e.append(icon(glyph));e.addEventListener('click',action);return e;}
export function moreInfo(target:HTMLElement, id:string) {if(id)target.dispatchEvent(new CustomEvent('hass-more-info',{detail:{entityId:id},bubbles:true,composed:true}));}
export function readable(value?:string) {return !value||value==='unknown'||value==='unavailable'?'Unavailable':value.replace(/_/g,' ').replace(/^./,c=>c.toUpperCase());}
export function connected(hass?:Hass) {return !!hass && hass.connection?.connected!==false;}
export function emitError(target:HTMLElement, message:string) {target.dispatchEvent(new CustomEvent('hass-notification',{detail:{message},bubbles:true,composed:true}));}
export function loadPrefs(key:string):Record<string,string> {try{return JSON.parse(localStorage.getItem(key)||'{}')}catch{return {}}}
export function savePrefs(key:string,prefs:Record<string,string>) {try{localStorage.setItem(key,JSON.stringify(prefs))}catch{}}
export function syncRange(target:EventTarget|null){const r=target as HTMLInputElement|null;if(!r||r.tagName!=='INPUT'||r.type!=='range')return;const min=Number(r.min||0),max=Number(r.max||100);r.style.setProperty('--v',`${Math.max(0,Math.min(100,(Number(r.value)-min)/((max-min)||1)*100))}%`);}
export function fillRanges(root:ParentNode){for(const r of root.querySelectorAll<HTMLInputElement>('input[type=range]'))syncRange(r);}

/**
 * Leading + trailing throttle for live controls: the device follows a drag while it happens
 * (one call every `ms`), and the final value always lands. `final` sends immediately.
 */
export function throttle(send:(value:number)=>void, ms=300){let last=0,timer:number|undefined,value=0;return (v:number,final=false)=>{value=v;if(timer!==undefined){clearTimeout(timer);timer=undefined;}const go=()=>{last=Date.now();timer=undefined;send(value);};const wait=ms-(Date.now()-last);if(final||wait<=0)go();else timer=window.setTimeout(go,wait);};}
