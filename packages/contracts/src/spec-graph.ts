/** Read-only Spec Graph wire contracts (P-1008 S3). Runtime-neutral (zero node:* imports). */

export interface SpecGraphValidationIssueDto {
	kind: "duplicate-id" | "dangling-link" | "parent-cycle";
	specId: string;
	path: string;
	field?: "parent" | "depends-on" | "references" | "implements";
	targetId?: string;
	message: string;
}

export interface SpecGraphNodeDto {
	id: string;
	type: string;
	status: string;
	title: string;
	path: string;
	parent: string | null;
	dependsOn: string[];
	references: string[];
	implements: string[];
	covers: string[];
	tags: string[];
}

export interface SpecGraphResponseDto {
	/** Project id when loaded via Project; null for workspace-scoped repo-chat Specs. */
	projectId: string | null;
	workspaceId: string | null;
	workspaceName: string | null;
	hasDurableSpecs: boolean;
	nodes: SpecGraphNodeDto[];
	validationIssues: SpecGraphValidationIssueDto[];
}

export interface SpecDocumentDto extends SpecGraphNodeDto {
	children: string[];
	dependents: string[];
	referencedBy: string[];
	implementedBy: string[];
	body: string;
}
