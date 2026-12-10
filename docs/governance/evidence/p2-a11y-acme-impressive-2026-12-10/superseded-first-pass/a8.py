import json,io,re,sys,hashlib
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright
AXE=open('/tmp/a11y/node_modules/axe-core/axe.min.js').read()
sites={"acme":"https://acmeoptix.com/","imp":"https://www.impressive.llc/"}
def lin(c):
    c=c/255.0; return np.where(c<=0.03928,c/12.92,((c+0.055)/1.055)**2.4)
def lum(rgb):
    l=lin(rgb.astype(float)); return 0.2126*l[...,0]+0.7152*l[...,1]+0.0722*l[...,2]
def ratio(a,b):
    hi=np.maximum(a,b);lo=np.minimum(a,b);return (hi+0.05)/(lo+0.05)
INFO=r"""(el)=>{const cs=getComputedStyle(el);let op=1,clip=false,img=false,grad=false;let e=el;
 while(e&&e.nodeType==1){const s=getComputedStyle(e);op*=parseFloat(s.opacity);
   if((s.webkitBackgroundClip||s.backgroundClip)==='text')clip=true;
   if(s.backgroundImage&&s.backgroundImage!=='none'){ if(/gradient/.test(s.backgroundImage))grad=true; else img=true;}
   e=e.parentElement}
 const hasImgChild=!!el.querySelector('img,svg,canvas,video');
 return {color:cs.color,fs:parseFloat(cs.fontSize),fw:parseInt(cs.fontWeight)||400,op,clip,img,grad,hasImgChild,
  text:(el.innerText||'').trim().replace(/\s+/g,' ').slice(0,40),shadow:cs.textShadow!=='none'}}"""
def parse(c):
    m=re.findall(r'[\d.]+',c); v=[float(x) for x in m]
    return np.array(v[:3]),(v[3] if len(v)>3 else 1.0)
def run_state(b,sn,url,vn,vp,state):
    pg=b.new_page(viewport={"width":vp[0],"height":vp[1]})
    pg.goto(url,wait_until="networkidle"); pg.wait_for_timeout(500)
    if state=="light":
        pg.click('button.icon-button'); pg.wait_for_timeout(600)
    pg.add_script_tag(content=AXE)
    r=pg.evaluate("axe.run(document,{runOnly:{type:'rule',values:['color-contrast']},resultTypes:['violations','incomplete']})")
    out=[]
    for kind in('violations','incomplete'):
        for v in r[kind]:
            for n in v['nodes']:
                tgt=n['target'][0] if isinstance(n['target'][0],str) else str(n['target'][0])
                d=(n.get('any') or [{}])[0].get('data') or {}
                row={"site":sn,"state":state,"vp":vn,"axe":kind,"sel":tgt[-70:],"axe_ratio":d.get('contrastRatio'),"axe_msg":d.get('messageKey')}
                try:
                    loc=pg.locator(tgt).first
                    loc.scroll_into_view_if_needed(timeout=3000)
                    info=loc.evaluate(INFO)
                    row.update({"text":info['text'],"fs":info['fs'],"fw":info['fw'],"op":round(info['op'],2)})
                    flags=[k for k in('clip','img','grad','hasImgChild','shadow') if info[k]]
                    row['flags']=flags
                    col,al=parse(info['color']); al*=info['op']
                    loc.evaluate("e=>{e.setAttribute('data-a8','1')}")
                    pg.add_style_tag(content='[data-a8],[data-a8] *{color:transparent !important;text-shadow:none !important;-webkit-text-fill-color:transparent !important}')
                    png=loc.screenshot(timeout=5000)
                    loc.evaluate("e=>e.removeAttribute('data-a8')")
                    bg=np.array(Image.open(io.BytesIO(png)).convert('RGB')).reshape(-1,3).astype(float)
                    fg=bg*(1-al)+col*al
                    rr=ratio(lum(fg),lum(bg))
                    large=info['fs']>=24 or (info['fs']>=18.66 and info['fw']>=700)
                    req=3.0 if large else 4.5
                    row.update({"req":req,"worst":round(float(rr.min()),2),"median":round(float(np.median(rr)),2),"best":round(float(rr.max()),2),"bgpix":len(bg)})
                    if info['clip'] or info['img'] or info['hasImgChild'] or info['grad'] or info['shadow']:
                        disp="MANUAL"; why="composite not fully resolved ("+",".join(flags)+")"
                        # still a hard fail if even the best pixel fails
                        if rr.max()<req: disp="FAIL"; why+=" ; even best sampled pixel below requirement"
                    elif rr.min()>=req: disp,why="PASS","worst sampled pixel meets requirement"
                    elif rr.max()<req: disp,why="FAIL","best sampled pixel below requirement"
                    else: disp,why="MANUAL","background varies; some pixels pass, some fail"
                    row.update({"disp":disp,"why":why})
                except Exception as e:
                    row.update({"disp":"MANUAL","why":"could not sample: "+str(e)[:80]})
                out.append(row)
    pg.close(); return out
allrows=[]
with sync_playwright() as p:
    b=p.chromium.launch()
    for sn,url in sites.items():
        for vn,vp in [("1280",(1280,800)),("390",(390,844))]:
            allrows+=run_state(b,sn,url,vn,vp,"default")
        if sn=="imp": allrows+=run_state(b,sn,url,"1280",(1280,800),"light")
    b.close()
json.dump(allrows,open('/tmp/a6/a8.json','w'),indent=1)
import collections
print(collections.Counter((r['site'],r['state'],r['vp'],r['disp']) for r in allrows))
