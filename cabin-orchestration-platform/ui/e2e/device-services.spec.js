import { test, expect } from "@playwright/test";

for (const width of [390, 1280]) {
  test("Devices to personal Monitoring at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => {
      if (!localStorage.getItem("cabinSharedSession")) localStorage.setItem("cabinSharedSession", JSON.stringify({
        rev: 1, nonce: "fixture", cabin: { token: "fixture", email: "fixture@example.test", expiresAt: Date.now()+600000 }
      }));
    });
    const devices = Array.from({length: 14}, (_, i) => ({
      deviceId: "service-" + i, location: "cabin", type: "HOME_ASSISTANT_ENTITY", state: "ONLINE",
      name: "Phone " + i, attributes: {deviceLifecycle:"ASSIGNED", enabled:true, discoveredFrom:"Home Assistant",
        entityId:"sensor.phone_" + i, device_class:"battery", unit_of_measurement:"%", value:"48"}
    }));
    await page.route("**/*", route => {
      const {hostname,pathname} = new URL(route.request().url());
      if (hostname === "127.0.0.1" && !pathname.startsWith("/api/")) return route.continue();
      if (!pathname.startsWith("/api/") && !pathname.startsWith("/actuator/")) return route.abort();
      const json = pathname === "/api/devices" ? devices : pathname.includes("/alerts/active") ? {alerts:[]} :
        /events|workflows|locations|candidates|previously-exposed/.test(pathname) ? [] : {};
      return route.fulfill({json});
    });
    await page.goto("/?panel=DEVICE_MANAGER");
    await page.getByRole("button",{name:"All",exact:true}).click();
    await page.getByRole("button",{name:"Show all 14 devices"}).click();
    await page.getByText("Phone 13",{exact:true}).click();
    const add = page.getByRole("button",{name:"Add to my Monitoring"});
    await add.click();
    await expect(page.getByRole("button",{name:"Remove from my Monitoring"})).toBeVisible();
    await page.goto("/?panel=MONITORING");
    const shelf = page.getByRole("region",{name:"My services"});
    await expect(shelf.getByText("48%")).toBeVisible();
    await shelf.getByRole("button",{name:"Remove Phone 13"}).click();
    await expect(shelf.getByText("48%")).toHaveCount(0);
  });
}
