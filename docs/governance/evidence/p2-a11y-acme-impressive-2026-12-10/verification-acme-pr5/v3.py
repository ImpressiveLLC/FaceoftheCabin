import json
from playwright.sync_api import sync_playwright
res={}
with sync_playwright() as p:
    b=p.chromium.launch()
    for vn,vp in [("390",(390,844)),("1280",(1280,800))]:
        pg=b.new_page(viewport={"width":vp[0],"height":vp[1]}); pg.goto("https://acmeoptix.com/",wait_until="networkidle"); pg.wait_for_timeout(400)
        before=pg.evaluate("[...document.querySelectorAll('dialog,[role=dialog],[aria-modal]')].map(e=>e.tagName+'#'+e.id+' open='+e.open)")
        ent=pg.locator("button.unicorn-entry").first; ent.scroll_into_view_if_needed(); ent.focus()
        pg.keyboard.press("Enter"); pg.wait_for_timeout(1200)
        after=pg.evaluate("""()=>[...document.querySelectorAll('dialog,[role=dialog],[aria-modal]')].map(e=>({id:e.id,tag:e.tagName,open:e.open,visible:e.getBoundingClientRect().width>0&&getComputedStyle(e).visibility!=='hidden',label:e.getAttribute('aria-label')||(document.getElementById(e.getAttribute('aria-labelledby')||'x')||{}).textContent,btns:[...e.querySelectorAll('button')].map(x=>(x.innerText||x.getAttribute('aria-label')||'').trim().slice(0,20))}))""")
        act=pg.evaluate("document.activeElement.tagName+'#'+document.activeElement.id+'.'+document.activeElement.className+' '+(document.activeElement.innerText||document.activeElement.getAttribute('aria-label')||'').slice(0,20)")
        res[vn]={"before":before,"after":after,"active_after_open":act}
        pg.screenshot(path=f"ss-{vn}.png")
        pg.close()
    b.close()
print(json.dumps(res,indent=1))
