import json
from playwright.sync_api import sync_playwright
Q="""()=>{const d=[...document.querySelectorAll('dialog')].filter(e=>e.id!=='cc-dialog')[0];if(!d)return null;return {open:d.open,label:d.getAttribute('aria-label')||d.getAttribute('aria-labelledby'),modal:d.matches(':modal'),btns:[...d.querySelectorAll('button')].map(x=>(x.innerText||x.getAttribute('aria-label')||'').trim()),focusInside:d.contains(document.activeElement),active:(document.activeElement.innerText||'').trim().slice(0,12)}}"""
res={}
with sync_playwright() as p:
    b=p.chromium.launch()
    for vn,vp in [("390",(390,844)),("1280",(1280,800))]:
        pg=b.new_page(viewport={"width":vp[0],"height":vp[1]}); pg.goto("https://acmeoptix.com/",wait_until="networkidle"); pg.wait_for_timeout(400)
        r={}
        ent=pg.locator("button.unicorn-entry").first; ent.scroll_into_view_if_needed(); ent.focus()
        pg.keyboard.press("Enter"); pg.wait_for_timeout(900)
        r["opened"]=pg.evaluate(Q)
        # tab cycling stays inside
        seq=[]
        for _ in range(4):
            pg.keyboard.press("Tab"); seq.append(pg.evaluate("(()=>{const d=[...document.querySelectorAll('dialog')].filter(e=>e.id!=='cc-dialog')[0];return d&&d.contains(document.activeElement)?(document.activeElement.innerText||'').trim().slice(0,10):'OUTSIDE:'+document.activeElement.tagName})()"))
        r["tab_sequence"]=seq
        # pause toggles
        pause=pg.get_by_role("button",name="Pause")
        try:
            pause.first.focus(); pg.keyboard.press("Enter"); pg.wait_for_timeout(300)
            r["after_pause_buttons"]=pg.evaluate(Q)["btns"]
        except Exception as e: r["pause"]="could not "+str(e)[:60]
        cl=pg.get_by_role("button",name="Close").first; cl.focus(); pg.keyboard.press("Enter"); pg.wait_for_timeout(600)
        r["after_close"]={"dialog_present_open":pg.evaluate("[...document.querySelectorAll('dialog')].filter(e=>e.id!=='cc-dialog'&&e.open).length"),"focus_on_entry":pg.evaluate("document.activeElement.classList.contains('unicorn-entry')"),"active":pg.evaluate("document.activeElement.tagName+'.'+document.activeElement.className")}
        ent.focus(); pg.keyboard.press("Enter"); pg.wait_for_timeout(700); pg.keyboard.press("Escape"); pg.wait_for_timeout(600)
        r["after_escape"]={"open_count":pg.evaluate("[...document.querySelectorAll('dialog')].filter(e=>e.id!=='cc-dialog'&&e.open).length"),"focus_on_entry":pg.evaluate("document.activeElement.classList.contains('unicorn-entry')")}
        res[vn]=r; pg.close()
    b.close()
json.dump(res,open('v4.json','w'),indent=1);print(json.dumps(res,indent=1))
