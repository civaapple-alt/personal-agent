import type { TaskRunToolCard } from "@pa/contracts";

const MAX_TEXT = 500;
const MAX_QUESTIONS = 8;
const MAX_OPTIONS = 8;

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim().slice(0, MAX_TEXT) : undefined;
}

/** Compacts an `ask_user_question` call and its result into a transcript record (questions + user answers). */
export function buildAskUserQuestionCard(
	toolCallId: string,
	args: unknown,
	result: unknown,
	isError: boolean,
): TaskRunToolCard | null {
	if (isError || !isRecord(args) || !Array.isArray(args.questions)) return null;
	const questions = args.questions
		.filter(isRecord)
		.slice(0, MAX_QUESTIONS)
		.map((q) => ({
			header: text(q.header) ?? "",
			question: text(q.question) ?? "",
			options: (Array.isArray(q.options) ? q.options : [])
				.filter(isRecord)
				.slice(0, MAX_OPTIONS)
				.map((o) => text(o.label) ?? "")
				.filter(Boolean),
			...(q.multiSelect === true ? { multiSelect: true } : {}),
		}));
	if (questions.length === 0) return null;

	const details = isRecord(result) && isRecord(result.details) ? result.details : {};
	if (details.kind === "ack") {
		return {
			toolCallId,
			toolName: "ask_user_question",
			args: { questions, answers: [], cancelled: false, deferred: true },
		};
	}
	const answers = (Array.isArray(details.answers) ? details.answers : []).filter(isRecord).map((a) => ({
		questionIndex: typeof a.questionIndex === "number" ? a.questionIndex : -1,
		kind: text(a.kind) ?? "option",
		...(text(a.answer) ? { answer: text(a.answer) } : {}),
		...(Array.isArray(a.selected)
			? {
					selected: a.selected
						.map(text)
						.filter((v): v is string => Boolean(v))
						.slice(0, MAX_OPTIONS),
				}
			: {}),
		...(text(a.notes) ? { notes: text(a.notes) } : {}),
	}));
	return {
		toolCallId,
		toolName: "ask_user_question",
		args: { questions, answers, cancelled: details.cancelled === true },
	};
}
