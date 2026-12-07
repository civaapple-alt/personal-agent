import assert from "node:assert/strict";
import test from "node:test";
import { parsePiUserPackages, piPackageShortName } from "../packages/pi-rpc/src/pi-packages.ts";

test("parsePiUserPackages reads every user package and stops before later sections", () => {
	const stdout = [
		"User packages:",
		"  git:github.com/civaapple-alt/pi-extensions",
		"    /Users/cch/.pi/agent/git/github.com/civaapple-alt/pi-extensions",
		"  git:github.com/backnotprop/pstack",
		"    /Users/cch/.pi/agent/git/github.com/backnotprop/pstack",
		"  npm:pi-web-access",
		"    /Users/cch/.pi/agent/npm/node_modules/pi-web-access",
		"",
		"Project packages:",
		"  npm:other",
		"    /tmp/other",
	].join("\n");
	assert.deepEqual(parsePiUserPackages(stdout), [
		{
			id: "git:github.com/civaapple-alt/pi-extensions",
			path: "/Users/cch/.pi/agent/git/github.com/civaapple-alt/pi-extensions",
		},
		{
			id: "git:github.com/backnotprop/pstack",
			path: "/Users/cch/.pi/agent/git/github.com/backnotprop/pstack",
		},
		{
			id: "npm:pi-web-access",
			path: "/Users/cch/.pi/agent/npm/node_modules/pi-web-access",
		},
	]);
	assert.equal(piPackageShortName("npm:pi-web-access@0.48.0"), "pi-web-access");
	assert.equal(piPackageShortName("git:github.com/backnotprop/pstack"), "pstack");
});
