import json
from playwright.sync_api import sync_playwright
Q="[...document.querySelectorAll('dialog')].filter(e=>e.id!=='cc-dialog'&&e.open).length"
res={}
with sync_playwright() as p:
    b=p.chromium.launch()
    for vn,vp in [("390",(390,844)),("1280",(1280,800))]:
        pg=b.new_page(viewport={"width":vp[0],"height":vp[1]}); pg.goto("https://acmeoptix.com/",wait_until="networkidle"); pg.wait_for_timeout(400)
        r={}
        ent=pg.locator("button.unicorn-entry").first; ent.scroll_into_view_if_needed(); ent.focus()
        pg.keyboard.press("Enter"); pg.wait_for_timeout(900)
        r["focus_on_open"]=pg.evaluate("document.activeElement.innerText.trim()")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(700)   # Enter on initially focused Close, keyboard only
        r["A_keyboard_only_close"]={"open":pg.evaluate(Q),"focus_on_entry":pg.evaluate("document.activeElement.classList.contains('unicorn-entry')")}
        # variant B: Close via mouse click
        ent.focus(); pg.keyboard.press("Enter"); pg.wait_for_timeout(900)
        pg.locator("dialog[open] button",has_text="Close").click(); pg.wait_for_timeout(700)
        r["B_click_close"]={"open":pg.evaluate(Q),"focus_on_entry":pg.evaluate("document.activeElement.classList.contains('unicorn-entry')")}
        # variant C: Pause then Tab to Close and Enter
        ent.focus(); pg.keyboard.press("Enter"); pg.wait_for_timeout(900)
        pg.keyboard.press("Tab"); pg.keyboard.press("Enter"); pg.wait_for_timeout(300)  # Tab -> Pause, Enter -> toggles
        r["C_after_tab_enter"]=pg.evaluate("[...document.querySelectorAll('dialog')].filter(e=>e.id!=='cc-dialog'&&e.open)[0].innerText.replace(/\\s+/g,' ').slice(0,60)")
        pg.keyboard.press("Tab"); r["C_focus_now"]=pg.evaluate("document.activeElement.innerText.trim()")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(700)
        r["C_close_after_pause"]={"open":pg.evaluate(Q),"focus_on_entry":pg.evaluate("document.activeElement.classList.contains('unicorn-entry')")}
        res[vn]=r; pg.close()
    b.close()
print(json.dumps(res,indent=1))
