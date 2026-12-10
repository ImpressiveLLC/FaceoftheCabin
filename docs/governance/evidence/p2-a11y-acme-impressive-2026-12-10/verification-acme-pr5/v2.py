import json,hashlib,subprocess,urllib.request,datetime
from playwright.sync_api import sync_playwright
out={"utc":datetime.datetime.now(datetime.timezone.utc).isoformat(),"url":"https://acmeoptix.com/"}
# deployed vs merged html identity
live=urllib.request.urlopen(urllib.request.Request("https://acmeoptix.com/",headers={"User-Agent":"Mozilla/5.0"})).read()
out["live_sha256"]=hashlib.sha256(live).hexdigest()
m=subprocess.run(["gh","api","repos/ImpressiveLLC/AcmeOptix/contents/dist/index.html?ref=51eb74219466c8d18cbd33a6472305e5d706086e","-H","Accept: application/vnd.github.raw"],capture_output=True)
out["merged_dist_index_sha256"]=hashlib.sha256(m.stdout).hexdigest(); out["merged_fetch_rc"]=m.returncode
out["live_equals_merged_dist"]=out["live_sha256"]==out["merged_dist_index_sha256"]
res={}
with sync_playwright() as p:
    b=p.chromium.launch()
    for vn,vp in [("390",(390,844)),("1280",(1280,800))]:
        pg=b.new_page(viewport={"width":vp[0],"height":vp[1]}); pg.goto("https://acmeoptix.com/",wait_until="networkidle"); pg.wait_for_timeout(400)
        r={}
        # keyboard walk to scroller
        steps=0;found=False
        pg.evaluate("document.activeElement&&document.activeElement.blur();window.scrollTo(0,0)")
        while steps<400:
            pg.keyboard.press("Tab");steps+=1
            if pg.evaluate("document.activeElement&&document.activeElement.classList.contains('table-wrap')"): found=True;break
        r["tab_presses_to_scroller"]=steps;r["scroller_reached_by_tab"]=found
        if found:
            r["focus"]=pg.evaluate("""()=>{const e=document.activeElement,s=getComputedStyle(e),b=e.getBoundingClientRect();return {role:e.getAttribute('role'),tabindex:e.getAttribute('tabindex'),labelledby:e.getAttribute('aria-labelledby'),name:document.getElementById(e.getAttribute('aria-labelledby')).textContent,focusVisible:e.matches(':focus-visible'),outline:s.outlineWidth+' '+s.outlineStyle+' '+s.outlineColor,outlineOffset:s.outlineOffset,sw:e.scrollWidth,cw:e.clientWidth,scrollable:e.scrollWidth>e.clientWidth+1,inViewport:b.top<innerHeight&&b.bottom>0&&b.left>=0&&b.right<=innerWidth}}""")
            before=pg.evaluate("document.activeElement.scrollLeft")
            pg.keyboard.press("ArrowRight");pg.wait_for_timeout(250)
            after=pg.evaluate("document.activeElement.scrollLeft")
            r["arrowright"]={"before":before,"after":after,"moved":after>before}
            pg.keyboard.press("ArrowLeft");pg.wait_for_timeout(250)
            r["arrowleft_after"]=pg.evaluate("document.activeElement.scrollLeft")
            pg.keyboard.press("Tab")
            r["tab_exit"]=pg.evaluate("""()=>{const a=document.activeElement,w=document.querySelector('.table-wrap');return {leftWrap:!w.contains(a)||a===document.body,active:a.tagName+(a.id?'#'+a.id:'')+'.'+a.className,text:(a.innerText||'').trim().slice(0,40)}}""")
            pg.keyboard.press("Shift+Tab")
            r["shift_tab_back_to_scroller"]=pg.evaluate("document.activeElement.classList.contains('table-wrap')")
        r["page_hscroll"]=pg.evaluate("document.documentElement.scrollWidth>innerWidth")
        r["devices_group"]=pg.evaluate("""()=>({sampleGroups:[...document.querySelectorAll('[role=group][aria-label]')].map(e=>e.getAttribute('aria-label')+' x'+e.querySelectorAll('button,a').length),tables:document.querySelectorAll('table.dtable').length,captions:document.querySelectorAll('table.dtable caption').length})""")
        r["logo"]=pg.evaluate("""()=>{const a=document.querySelector('a.brand'),i=a&&a.querySelector('img');return {link:a&&a.getAttribute('aria-label'),alt:i&&i.alt,loaded:i&&i.complete&&i.naturalWidth>0,src:i&&i.getAttribute('src')}}""")
        # screen saver via keyboard
        ent=pg.locator("button.unicorn-entry").first
        ent.scroll_into_view_if_needed();ent.focus()
        pg.keyboard.press("Enter");pg.wait_for_timeout(700)
        r["screensaver_open"]=pg.evaluate("""()=>{const d=document.getElementById('cc-dialog');const t=d&&document.getElementById(d.getAttribute('aria-labelledby'));return {open:d&&d.open,title:t&&t.textContent.trim(),buttons:[...d.querySelectorAll('button')].map(x=>(x.innerText||x.getAttribute('aria-label')||'').trim()).slice(0,6),focusInside:d.contains(document.activeElement),active:document.activeElement.tagName+'.'+document.activeElement.className}}""")
        # close via the Close button, by keyboard Enter
        closed=False
        btn=pg.get_by_role("button",name="Close")
        try:
            btn.first.focus();pg.keyboard.press("Enter");pg.wait_for_timeout(500)
            r["screensaver_close_button"]=pg.evaluate("""()=>({open:document.getElementById('cc-dialog').open,focusReturned:document.activeElement.classList.contains('unicorn-entry'),active:document.activeElement.tagName+'.'+document.activeElement.className})""")
        except Exception as e: r["screensaver_close_button"]="could not: "+str(e)[:80]
        # Escape variant
        ent.focus();pg.keyboard.press("Enter");pg.wait_for_timeout(600);pg.keyboard.press("Escape");pg.wait_for_timeout(500)
        r["screensaver_escape"]=pg.evaluate("""()=>({open:document.getElementById('cc-dialog').open,focusReturned:document.activeElement.classList.contains('unicorn-entry')})""")
        res[vn]=r; pg.close()
    b.close()
out["checks"]=res
json.dump(out,open("v2.json","w"),indent=1); print(json.dumps(out,indent=1))
