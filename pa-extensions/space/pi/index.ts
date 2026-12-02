import {
	createTeamBridgeClient,
	type PiHostToolExtensionApi,
} from "../../../pi-extensions/shared/team-bridge-client.ts";

export default function spaceExtension(pi: PiHostToolExtensionApi): void {
	const env = { ...process.env };
	const post = createTeamBridgeClient(env);

	pi.registerTool({
		name: "read_space",
		label: "读取资料空间",
		description:
			"List this project's shared space entries (optionally filtered by ownerDir or docType: docs | artifacts) or read an entry by pageId. Every project agent can read all directories in the project space.",
		promptSnippet: "List or read documents and artifacts across all directories in this project's shared space",
		parameters: {
			type: "object",
			properties: {
				pageId: { type: "string" },
				ownerDir: { type: "string", description: "Optional owner directory filter, e.g. 'main' or 'agents/scout'" },
				docType: { type: "string", enum: ["docs", "artifacts"] },
				subPath: { type: "string" },
			},
			additionalProperties: false,
		},
		async execute(callId, args, signal) {
			const result = await post("/tool", { tool: "read_space", callId, args }, signal);
			return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
		},
	});

	if (env.PA_CAN_SAVE_SPACE !== "false") {
		pi.registerTool({
			name: "save_space_page",
			label: "保存空间资料",
			description:
				"Save a document (docType='docs') or artifact/bundle (docType='artifacts') to your own isolated directory in this project's shared space (main/ or agents/<instanceName>/). Provide title and at least one of content, sourcePath, or files.",
			promptSnippet: "Publish finished docs or artifacts to your own directory in the project space",
			promptGuidelines: [
				"Use save_space_page with docType='docs' for plans, specs, research, or review reports, and docType='artifacts' for handoff bundles or static HTML outputs.",
				"Each agent writes only to its own directory (main/ or agents/<instanceName>/) and can read all directories in the same project space.",
				"Before updating an existing space document in your own directory, read it first with read_space and pass its pageId and current revision.",
			],
			parameters: {
				type: "object",
				properties: {
					docType: { type: "string", enum: ["docs", "artifacts"] },
					entryKind: { type: "string", enum: ["file", "folder"] },
					ownerDir: { type: "string" },
					filePath: { type: "string" },
					subPath: { type: "string" },
					files: {
						type: "array",
						minItems: 1,
						maxItems: 50,
						items: {
							type: "object",
							properties: {
								path: { type: "string" },
								content: { type: "string" },
							},
							required: ["path", "content"],
							additionalProperties: false,
						},
					},
					title: { type: "string" },
					content: { type: "string" },
					sourcePath: { type: "string" },
					summary: { type: "string" },
					pageId: { type: "string" },
					revision: { type: "integer", minimum: 1 },
				},
				required: ["title"],
				additionalProperties: false,
			},
			async execute(callId, args, signal) {
				const result = await post("/tool", { tool: "save_space_page", callId, args }, signal);
				return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
			},
		});
	}
}
