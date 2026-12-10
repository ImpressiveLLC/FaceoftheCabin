#!/usr/bin/env python3
"""Read-only A6 (target geometry, tiny text) and A8 (color-contrast dispositions) evidence capture.
Usage: python3 a11y_evidence.py OUT_DIR  (needs playwright+chromium, numpy, pillow, axe-core at AXE_PATH env)
No repo write, no form submit, no login. Public pages only."""
import json,io,os,re,sys,math,hashlib,datetime,platform
import numpy as np
from PIL import Image
import playwright
from playwright.sync_api import sync_playwright
OUT=sys.argv[1]; os.makedirs(OUT,exist_ok=True)
AXE=open(os.environ["AXE_PATH"]).read()
SITES={"acme":"https://acmeoptix.com/","imp":"https://www.impressive.llc/"}
VPS=[("1280",(1280,800)),("390",(390,844)),("320",(320,640))]
# ---------- in-page helpers ----------
PATHJS=r"""
const fullpath=e=>{const p=[];while(e&&e.nodeType==1&&e!==document.documentElement){let i=1,s=e;while(s=s.previousElementSibling)if(s.tagName===e.tagName)i++;p.unshift(e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+':nth-of-type('+i+')');e=e.parentElement}return 'html>'+p.join('>')};
const closedDetails=e=>{let n=e.parentElement;while(n){if(n.tagName==='DETAILS'&&!n.open){ if(!(e.tagName==='SUMMARY'&&e.parentElement===n))return true}n=n.parentElement}return false};
const vis=e=>{const r=e.getBoundingClientRect();const s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&parseFloat(s.opacity)>0};
"""
A6JS="()=>{"+PATHJS+r"""
 const sel='a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[tabindex]:not([tabindex="-1"])';
 const inl=e=>{if(e.tagName!=='A')return false;if(getComputedStyle(e).display!=='inline')return false;return [...e.parentElement.childNodes].some(n=>n.nodeType==3&&n.textContent.trim().length>0)};
 const rows=[...document.querySelectorAll(sel)].map(e=>{const r=e.getBoundingClientRect();return {id:fullpath(e),tag:e.tagName,text:(e.innerText||'').trim().replace(/\s+/g,' ').slice(0,60),aria:e.getAttribute('aria-label')||null,labelledby:e.getAttribute('aria-labelledby')||null,href:e.getAttribute('href')||null,visible:vis(e),inClosedDetails:closedDetails(e),x:r.x+scrollX,y:r.y+scrollY,w:r.width,h:r.height,inline:inl(e)}});
 const tiny=[],seen=new Set(),tw=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;
 while(n=tw.nextNode()){const t=n.textContent.trim();if(!t)continue;const p=n.parentElement;if(!p)continue;const cs=getComputedStyle(p);const fs=parseFloat(cs.fontSize);if(fs<12){const k=fullpath(p)+'|'+t.slice(0,30);if(seen.has(k))continue;seen.add(k);tiny.push({id:fullpath(p),text:t.replace(/\s+/g,' ').slice(0,60),size:fs,color:cs.color,visible:vis(p),inClosedDetails:closedDetails(p),chrome:(p.closest('footer,header,nav,label,figcaption')||{tagName:'BODY'}).tagName.toLowerCase()})}}
 return {rows,tiny}}"""
INFO="(el)=>{"+PATHJS+r"""
 const cs=getComputedStyle(el);let op=1,clip=false,grad=false,img=false;let e=el;
 while(e&&e.nodeType==1){const s=getComputedStyle(e);op*=parseFloat(s.opacity);if((s.webkitBackgroundClip||s.backgroundClip)==='text')clip=true;if(s.backgroundImage&&s.backgroundImage!=='none'){if(/gradient/.test(s.backgroundImage))grad=true;else img=true}e=e.parentElement}
 let hid=false,inInt=false;e=el;while(e&&e.nodeType==1){if(e.getAttribute('aria-hidden')==='true')hid=true;if(e!==el&&/^(A|BUTTON|SUMMARY)$/.test(e.tagName))inInt=true;e=e.parentElement}
 return {id:fullpath(el),color:cs.color,fs:parseFloat(cs.fontSize),fw:parseInt(cs.fontWeight)||400,op,clip,grad,img,hasImgChild:!!el.querySelector('img,svg,canvas,video'),shadow:cs.textShadow!=='none',text:(el.innerText||'').trim().replace(/\s+/g,' ').slice(0,60),ariaHidden:hid,insideInteractive:inInt,ownText:[...el.childNodes].some(n=>n.nodeType==3&&n.textContent.trim())}}"""
def lin(c):
    c=c/255.0; return np.where(c<=0.03928,c/12.92,((c+0.055)/1.055)**2.4)
def lum(rgb): l=lin(rgb.astype(float)); return 0.2126*l[...,0]+0.7152*l[...,1]+0.0722*l[...,2]
def ratio(a,b): return (np.maximum(a,b)+0.05)/(np.minimum(a,b)+0.05)
def parse(c):
    v=[float(x) for x in re.findall(r'[\d.]+',c)]; return np.array(v[:3]),(v[3] if len(v)>3 else 1.0)
def a6(rows):
    res=[]
    for r in rows:
        small=r['w']<24 or r['h']<24
        if not r['visible']: res.append(("NOT-RENDERED",None));continue
        if not small: res.append(("pass-size",None));continue
        if r['inline']: res.append(("inline-exception-MANUAL",None));continue
        cx,cy=r['x']+r['w']/2,r['y']+r['h']/2;blk=None
        for o in rows:
            if o is r or not o['visible']: continue
            nx=min(max(cx,o['x']),o['x']+o['w']);ny=min(max(cy,o['y']),o['y']+o['h'])
            if math.hypot(nx-cx,ny-cy)<12: blk=o['id'];break
            if (o['w']<24 or o['h']<24) and math.hypot(o['x']+o['w']/2-cx,o['y']+o['h']/2-cy)<24: blk=o['id']+' (circle)';break
        res.append(("pass-spacing",None) if blk is None else ("FAIL",blk))
    return res
meta={"utc":datetime.datetime.now(datetime.timezone.utc).isoformat(),"playwright":__import__("importlib.metadata").metadata.version("playwright"),"python":platform.python_version(),"script_sha256":hashlib.sha256(open(__file__,'rb').read()).hexdigest(),"axe_sha256":hashlib.sha256(AXE.encode()).hexdigest(),"sites":SITES}
A6=[];TINY=[];A8=[];HASH={}
with sync_playwright() as p:
    b=p.chromium.launch(); meta["chromium"]=b.version
    for sn,url in SITES.items():
        for vn,vp in VPS:
            for state in ("default","details-open"):
                pg=b.new_page(viewport={"width":vp[0],"height":vp[1]}); pg.goto(url,wait_until="networkidle"); pg.wait_for_timeout(500)
                if state=="details-open": pg.evaluate("document.querySelectorAll('details').forEach(d=>d.open=true)"); pg.wait_for_timeout(300)
                HASH[f"{sn}|{vn}|{state}"]=hashlib.sha256(pg.content().encode()).hexdigest()
                d=pg.evaluate(A6JS)
                for r,(res,blk) in zip(d['rows'],a6(d['rows'])):
                    A6.append({"site":sn,"vp":vn,"state":state,"id":r['id'],"tag":r['tag'],"text":r['text'],"aria":r['aria'],"labelledby":r['labelledby'],"href":r['href'],"w":round(r['w'],2),"h":round(r['h'],2),"rendered":r['visible'],"inClosedDetails":r['inClosedDetails'],"result":res,"blocked_by":blk})
                for t in d['tiny']: t.update({"site":sn,"vp":vn,"state":state}); TINY.append(t)
                pg.close()
        # A8
        states=[("default",None)]+([("light","button.icon-button")] if sn=="imp" else [])
        for vn,vp in [("1280",(1280,800)),("390",(390,844))]:
            for state,tog in states:
                if state=="light" and vn!="1280": continue
                pg=b.new_page(viewport={"width":vp[0],"height":vp[1]}); pg.goto(url,wait_until="networkidle"); pg.wait_for_timeout(500)
                if tog: pg.click(tog); pg.wait_for_timeout(600)
                pg.add_script_tag(content=AXE)
                r=pg.evaluate("axe.run(document,{runOnly:{type:'rule',values:['color-contrast']},resultTypes:['violations','incomplete','passes']})")
                for kind in('violations','incomplete','passes'):
                    for v in r[kind]:
                        for n in v['nodes']:
                            tgt=n['target'][0] if isinstance(n['target'][0],str) else json.dumps(n['target'][0])
                            dd=(n.get('any') or [{}])[0].get('data') or {}
                            row={"site":sn,"state":state,"vp":vn,"axe":kind,"axe_target":tgt,"axe_ratio":dd.get('contrastRatio'),"axe_msg":dd.get('messageKey')}
                            try:
                                loc=pg.locator(tgt).first; loc.scroll_into_view_if_needed(timeout=3000)
                                info=loc.evaluate(INFO); row.update(info)
                                col,al=parse(info['color']); al*=info['op']
                                loc.evaluate("e=>e.setAttribute('data-a8','1')"); pg.add_style_tag(content='[data-a8],[data-a8] *{color:transparent !important;text-shadow:none !important;-webkit-text-fill-color:transparent !important}')
                                png=loc.screenshot(timeout=5000); loc.evaluate("e=>e.removeAttribute('data-a8')")
                                bg=np.array(Image.open(io.BytesIO(png)).convert('RGB')).reshape(-1,3).astype(float)
                                rr=ratio(lum(bg*(1-al)+col*al),lum(bg))
                                large=info['fs']>=24 or (info['fs']>=18.66 and info['fw']>=700); req=3.0 if large else 4.5
                                row.update({"req":req,"worst":round(float(rr.min()),3),"median":round(float(np.median(rr)),3),"best":round(float(rr.max()),3),"pixels":len(bg)})
                                unres=info['clip'] or info['hasImgChild']
                                if row['best']<req: disp,why='FAIL','best sampled pixel below requirement'
                                elif unres: disp,why='MANUAL','content is itself gradient/image'
                                elif row['worst']>=req: disp,why=('MANUAL','pixels pass; text-shadow glow removed for sampling') if info['shadow'] else ('PASS','worst sampled pixel in box meets requirement')
                                else: disp,why='MANUAL','background varies; some pixels pass, some fail'
                                row.update({"disp":disp,"why":why})
                            except Exception as e: row.update({"disp":"MANUAL","why":"could not sample: "+str(e)[:100]})
                            A8.append(row)
                pg.close()
    b.close()
meta["page_html_sha256"]=HASH
for name,obj in (("meta",meta),("a6_targets",A6),("tiny_text",TINY),("a8_contrast",A8)): json.dump(obj,open(os.path.join(OUT,name+".json"),"w"),indent=1)
print("A6",len(A6),"tiny",len(TINY),"A8",len(A8))
