import React from "react";
import { expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { ThemeProvider, useTheme } from "./ThemeProvider.jsx";

function Picker() {
  const { themeId, setTheme } = useTheme();
  return <button onClick={() => setTheme("signal")}>{themeId}</button>;
}

it("keeps a newer theme on reload without losing the rest of the incoming link", () => {
  const app = <ThemeProvider><Picker /></ThemeProvider>;
  localStorage.setItem("cabin-theme", "modern");
  history.replaceState({ panel: 1 }, "", "/?theme=clean&kiosk=1#settings");
  const first = render(app);
  fireEvent.click(first.getByRole("button", { name: "clean" }));
  expect(localStorage.getItem("cabin-theme")).toBe("signal");
  first.unmount();
  const reload = render(app);
  expect(reload.getByRole("button").textContent).toBe("signal");
  expect(location.search).toBe("?kiosk=1");
  expect(location.hash).toBe("#settings");
  expect(history.state).toEqual({ panel: 1 });
  reload.unmount();
});
