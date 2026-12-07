import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	fileArtifactView,
	reportedSpaceTitle,
	spaceArtifactView,
} from "../apps/web/src/components/unified/run-artifact-view.ts";
import type { SpaceDocumentMetaDto } from "../packages/contracts/src/space.ts";

function doc(
	partial: Pick<SpaceDocumentMetaDto, "id" | "title" | "ownerDir" | "filePath" | "revision" | "updatedAt">,
): SpaceDocumentMetaDto {
	return {
		spaceId: "sp",
		matterId: null,
		docType: "docs",
		entryKind: "file",
		linkedOrgId: null,
		linkedWorkspaceId: null,
		linkedFilePath: null,
		createdBy: "a",
		updatedBy: "a",
		createdAt: partial.updatedAt,
		...partial,
	};
}

describe("reported artifact chips", () => {
	it("uses the space document title and owner instead of the model's Space copy label", () => {
		assert.equal(reportedSpaceTitle("Space copy: initial patch review (r1)"), "initial patch review (r1)");
		const view = spaceArtifactView(
			{
				kind: "space_doc",
				label: "Space copy: Re-Review r2 — SEC-004 hunk verdict RESOLVES",
				docId: "doc_1",
				path: "agents/sec-auditor-2/docs/doc_1.md",
			},
			[
				doc({
					id: "doc_1",
					title: "Re-Review r2 — demo-vuln SEC-004",
					ownerDir: "agents/sec-auditor-2",
					filePath: "agents/sec-auditor-2/docs/doc_1.md",
					revision: 1,
					updatedAt: "2026-12-07T12:46:07.052Z",
				}),
			],
		);
		assert.equal(view.owner, "@sec-auditor-2");
		assert.equal(view.title, "Re-Review r2 — demo-vuln SEC-004");
		assert.equal(view.revision, 1);
	});

	it("shows a workspace file by its filename", () => {
		const view = fileArtifactView({
			kind: "workspace_file",
			label: "Patch review report with appended re-review r2 (patch_review.md)",
			path: "/Users/cch/.pa/workspaces/default/analysis/demo-vuln/patch_review.md",
		});
		assert.equal(view.name, "patch_review.md");
		assert.match(view.detail, /Patch review report/);
	});
});
