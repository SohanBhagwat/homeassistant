// Real MDI paths make the standalone harness useful for visual review too.
import * as mdi from '/node_modules/@mdi/js/mdi.js';
export class HarnessIcon extends HTMLElement {
  static get observedAttributes() { return ['icon']; }
  constructor() { super(); this.attachShadow({mode:'open'}); }
  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }
  render() {
    const name=(this.getAttribute('icon')||'').replace(/^mdi:/,'');
    const key='mdi'+name.split('-').map(x=>x[0]?.toUpperCase()+x.slice(1)).join('');
    const path=mdi[key];
    if(this.lastPath===path&&this.shadowRoot.childElementCount)return;
    this.lastPath=path;
    if(!this.shadowRoot.childElementCount)this.shadowRoot.innerHTML=`<style>:host{display:inline-flex;width:var(--mdc-icon-size,24px);height:var(--mdc-icon-size,24px);flex:none;vertical-align:middle}svg{width:100%;height:100%;fill:currentColor}</style><svg viewBox="0 0 24 24" aria-hidden="true"><path></path></svg>`;
    this.shadowRoot.querySelector('path').setAttribute('d',path||'');
  }
}
