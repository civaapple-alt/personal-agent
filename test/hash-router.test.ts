import assert from "node:assert/strict";
import test from "node:test";
import { formatHashRoute, parseHashRoute } from "../apps/web/src/hashRouter.ts";

test("customizations market pages round-trip through the hash", () => {
	const detail = parseHashRoute("#/customizations/market/claude-plugins-official/code-review");
	assert.equal(detail.customizationView, "detail");
	assert.equal(detail.customizationMarketId, "claude-plugins-official");
	assert.equal(detail.customizationItemId, "code-review");
	assert.equal(formatHashRoute(detail), "#/customizations/market/claude-plugins-official/code-review");

	const packaged = parseHashRoute("#/customizations/package/%2Ftmp%2Fpstack");
	assert.equal(packaged.customizationView, "package");
	assert.equal(packaged.customizationPath, "/tmp/pstack");
	assert.equal(formatHashRoute(packaged), "#/customizations/package/%2Ftmp%2Fpstack");

	assert.equal(parseHashRoute("#/customizations/market").customizationView, "market");
	assert.equal(parseHashRoute("#/customizations/manage").customizationView, "manage");
	assert.equal(parseHashRoute("#/customizations").customizationView, undefined);
});
