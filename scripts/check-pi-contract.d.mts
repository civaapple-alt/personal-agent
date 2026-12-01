export interface PiContractViolation {
	file: string;
	rule: string;
	reason: string;
}

export const LEGACY_PI_CONTRACT_ALLOWLIST: Readonly<Record<string, readonly string[]>>;

export function isZeroExemptionPath(fileRel: string): boolean;

export function checkPiContractContent(
	fileRel: string,
	source: string,
	allowlist?: Readonly<Record<string, readonly string[]>>,
): PiContractViolation[];

export function checkPiContract(
	rootDir: string,
	allowlist?: Readonly<Record<string, readonly string[]>>,
): {
	filesChecked: number;
	allowlistedFiles: number;
	violations: PiContractViolation[];
};
