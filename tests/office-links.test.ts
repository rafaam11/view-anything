import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ opened: [] as string[], alerts: [] as string[], refuse: null as Error | null }));
vi.mock("../src/platform", () => ({ platform: {
  openExternal: async (url: string) => { if (state.refuse) throw state.refuse; state.opened.push(url); },
  alert: async (message: string) => { state.alerts.push(message); },
} }));
import { openExternalLink } from "../src/office/links";
import { errorMessage } from "../src/ui/strings";

const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));

beforeEach(() => { state.opened = []; state.alerts = []; state.refuse = null; });

test("web and mail links open outside the app", async () => {
  for (const href of ["https://a.example/", "http://a.example/x?y=1", "mailto:a@b.example"]) openExternalLink(href);
  await settle();
  expect(state.opened).toEqual(["https://a.example/", "http://a.example/x?y=1", "mailto:a@b.example"]);
});

test("scripts, files and things that are not URLs open nothing", async () => {
  for (const href of ["javascript:alert(1)", "file:///C:/x", "not a url", "", "#top"]) openExternalLink(href);
  await settle();
  expect(state.opened).toEqual([]);
  expect(state.alerts).toEqual([]);
});

test("a link the system refuses to open is reported", async () => {
  state.refuse = new Error("Error: no browser");
  openExternalLink("https://a.example/");
  await settle();
  expect(state.alerts).toEqual([errorMessage(state.refuse)]);
});
