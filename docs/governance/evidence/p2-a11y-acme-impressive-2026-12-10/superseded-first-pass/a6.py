import json,sys,hashlib,math
from playwright.sync_api import sync_playwright
sites={"acme":"https://acmeoptix.com/","imp":"https://www.impressive.llc/"}
JS=r"""
() => {
 const sel='a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[tabindex]:not([tabindex="-1"])';
 const vis=e=>{const r=e.getBoundingClientRect();const s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&parseFloat(s.opacity)>0};
 const path=e=>{let p=[];while(e&&e.nodeType==1&&p.length<4){let n=e.tagName.toLowerCase();if(e.id)n+='#'+e.id;else if(e.classList.length)n+='.'+[...e.classList].slice(0,2).join('.');p.unshift(n);e=e.parentElement}return p.join('>')};
 const els=[...document.querySelectorAll(sel)].filter(vis);
 const inline=e=>{ if(e.tagName!=='A')return false; const cs=getComputedStyle(e); if(cs.display!=='inline')return false; const par=e.parentElement; const txt=[...par.childNodes].filter(n=>n.nodeType==3&&n.textContent.trim().length>0); return txt.length>0 };
 const rows=els.map(e=>{const r=e.getBoundingClientRect();return {sel:path(e),text:(e.innerText||e.getAttribute('aria-label')||e.value||'').trim().replace(/\s+/g,' ').slice(0,40),x:r.x+scrollX,y:r.y+scrollY,w:r.width,h:r.height,inline:inline(e)}});
 // tiny text
 const tw=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);const tiny=[];const seen=new Set();let n;
 while(n=tw.nextNode()){const t=n.textContent.trim();if(!t)continue;const p=n.parentElement;if(!p||!vis(p))continue;const cs=getComputedStyle(p);const fs=parseFloat(cs.fontSize);if(fs<12){const k=path(p)+'|'+t.slice(0,20);if(seen.has(k))continue;seen.add(k);tiny.push({sel:path(p),text:t.replace(/\s+/g,' ').slice(0,40),size:fs,color:cs.color,tag:(p.closest('footer,header,nav,label,figcaption')||{tagName:'body'}).tagName.toLowerCase()})}}
 return {rows,tiny,dpr:devicePixelRatio,w:innerWidth};
}
"""
def rect_dist(a,b):
    dx=max(a['x']-(b['x']+b['w']),b['x']-(a['x']+a['w']),0);dy=max(a['y']-(b['y']+b['h']),b['y']-(a['y']+a['h']),0);return math.hypot(dx,dy)
def circle_ok(t,others):
    # 24px circle centred on target bbox centre must not intersect other target's box or other target's circle
    cx,cy=t['x']+t['w']/2,t['y']+t['h']/2
    for o in others:
        if o is t: continue
        ox,oy=o['x']+o['w']/2,o['y']+o['h']/2
        # other box intersects circle?
        nx=min(max(cx,o['x']),o['x']+o['w']);ny=min(max(cy,o['y']),o['y']+o['h'])
        if math.hypot(nx-cx,ny-cy)<12: return False,o['sel']+' "'+o['text']+'"'
        # other circle intersects: only if other is also undersized
        if (o['w']<24 or o['h']<24) and math.hypot(ox-cx,oy-cy)<24: return False,o['sel']+' "'+o['text']+'" (circle)'
    return True,None
out={"snapshot_utc":None,"rows":[],"tiny":[],"summary":{}}
import datetime;out["snapshot_utc"]=datetime.datetime.utcnow().isoformat()+"Z"
with sync_playwright() as p:
    b=p.chromium.launch()
    for sn,url in sites.items():
        for vn,vp in [("1280",(1280,800)),("390",(390,844)),("320",(320,640))]:
            pg=b.new_page(viewport={"width":vp[0],"height":vp[1]})
            pg.goto(url,wait_until="networkidle"); pg.wait_for_timeout(500)
            # open details so hidden summary content counted? record separately: keep default state only
            d=pg.evaluate(JS)
            html=pg.content(); out.setdefault("html_sha256",{})[f"{sn}-{vn}"]=hashlib.sha256(html.encode()).hexdigest()[:16]
            rows=d['rows']
            cnt={"total":len(rows),"pass24":0,"fail":0,"pass_spacing":0,"inline_exempt":0,"ge44":0}
            for r in rows:
                small=r['w']<24 or r['h']<24
                if r['w']>=44 and r['h']>=44: cnt['ge44']+=1
                if not small: res,why="pass-size",None; cnt['pass24']+=1
                elif r['inline']: res,why="inline-exception (manual)",None; cnt['inline_exempt']+=1
                else:
                    ok,why=circle_ok(r,[o for o in rows if o is not r])
                    if ok: res="pass-spacing"; cnt['pass_spacing']+=1
                    else: res="FAIL"; cnt['fail']+=1
                out['rows'].append({"site":sn,"vp":vn,"sel":r['sel'],"text":r['text'],"w":round(r['w'],1),"h":round(r['h'],1),"result":res,"blocked_by":why,"state":"default"})
            out['summary'][f"{sn}-{vn}"]=cnt
            for t in d['tiny']:
                t.update({"site":sn,"vp":vn,"state":"default"});out['tiny'].append(t)
            pg.close()
    b.close()
json.dump(out,open('/tmp/a6/a6.json','w'),indent=1)
for k,v in out['summary'].items(): print(k,v)
print('tiny rows',len(out['tiny']))
