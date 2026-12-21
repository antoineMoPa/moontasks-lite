import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { buildIcns, describeInfoPlist, describeLauncherCommand, describeLaunchModule, describeLoginShellCommand, isRepoWorthRemembering } from "./launcher_install.js";

test("an installed copy runs its own cli.js; one in npx's cache runs npx", () => {
  assert.deepEqual(describeLauncherCommand("/n/bin/node", "/g/lib/node_modules/moontasks-lite/dist/server/cli.js", "/repo"), {
    nodePath: "/n/bin/node",
    args: ["/g/lib/node_modules/moontasks-lite/dist/server/cli.js", "--from-launcher", "--repo-fallback", "/repo"],
  });
  const fromNpx = describeLauncherCommand("/n/bin/node", "/h/.npm/_npx/ab12/node_modules/moontasks-lite/dist/server/cli.js", "/repo");
  assert.deepEqual(fromNpx.args.slice(0, 3), ["/n/bin/npx", "--yes", "github:antoineMoPa/moontasks-lite#release"]);
});

test("the login shell command quotes paths with spaces and quotes, and parses as sh", () => {
  const line = describeLoginShellCommand({ nodePath: "/a b/node", args: ["/it's/cli.js", "--from-launcher"] });
  execFileSync("sh", ["-n", "-c", line]);
  assert.equal(line, `PATH='/a b':"$PATH" exec '/a b/node' '/it'\\''s/cli.js' '--from-launcher'`);
});

test("launch.mjs drops NODE_OPTIONS before it starts the board", () => {
  const module = describeLaunchModule({ nodePath: "/n/node", args: ["/c.js"] }, "/l/log");
  assert.ok(module.indexOf("delete process.env.NODE_OPTIONS") < module.indexOf("spawn("));
  assert.match(module, /"\/l\/log"/);
});

test("the plist names the icon and hides the launcher process from the Dock", () => {
  const plist = describeInfoPlist("1.2.3", "/A/My App.app/launch.mjs");
  assert.match(plist, /<string>moontasks-lite.icns<\/string>/);
  assert.match(plist, /<key>LSUIElement<\/key>\s*<true\/>/);
  assert.match(plist, /<string>1.2.3<\/string>/);
  assert.match(plist, /<string>--import "\/A\/My App.app\/launch.mjs"<\/string>/);
});

test("an icns is its magic, its length, then length-prefixed entries", () => {
  const icns = buildIcns((size) => Buffer.alloc(size % 7 + 1, 1));
  assert.equal(icns.subarray(0, 4).toString("latin1"), "icns");
  assert.equal(icns.readUInt32BE(4), icns.length);
  assert.equal(icns.subarray(8, 12).toString("latin1"), "icp5");
  assert.equal(icns.readUInt32BE(12), 32 % 7 + 1 + 8);
});

test("the launcher forgets boards in temp folders and dev servers", () => {
  const temps = ["/private/tmp", "/var/folders"];
  assert.equal(isRepoWorthRemembering("/Users/me/prog/app", {}, temps), true);
  assert.equal(isRepoWorthRemembering("/private/tmp/x/board", {}, temps), false);
  assert.equal(isRepoWorthRemembering("/private/tmpfoo/board", {}, temps), true);
  assert.equal(isRepoWorthRemembering("/Users/me/prog/app", { MOONTASKS_LITE_DEV_TOKEN: "t" }, temps), false);
});
