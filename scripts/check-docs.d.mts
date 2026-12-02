export interface SpecFrontmatterNode {
	id: string;
	type: string;
	relPath?: string;
	status?: string;
	title?: string;
	parent?: string;
	"depends-on"?: string[];
	references?: string[];
	implements?: string[];
	covers?: string[];
	tags?: string[];
}

export function parseSpecFrontmatter(source: string): SpecFrontmatterNode | null;
export function validateSpecGraph(nodes: SpecFrontmatterNode[]): void;
export function findAntiDriftViolations(relPath: string, source: string): string[];
