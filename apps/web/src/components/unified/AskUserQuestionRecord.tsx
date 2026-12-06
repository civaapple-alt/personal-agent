import type { TaskRunToolCard } from "@pa/contracts";
import { Badge } from "../../primitives/index.ts";

interface RecordQuestion {
	header: string;
	question: string;
}

interface RecordAnswer {
	questionIndex: number;
	kind: string;
	answer?: string;
	selected?: string[];
	notes?: string;
}

function asQuestions(value: unknown): RecordQuestion[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((q) =>
		q && typeof q === "object" && typeof q.question === "string"
			? [
					{
						header: typeof q.header === "string" ? q.header : "",
						question: q.question,
					},
				]
			: [],
	);
}

function asAnswers(value: unknown): RecordAnswer[] {
	if (!Array.isArray(value)) return [];
	return value.filter((a): a is RecordAnswer => !!a && typeof a === "object" && typeof a.questionIndex === "number");
}

function answerText(answer: RecordAnswer | undefined): string {
	if (!answer) return "未回答";
	if (answer.kind === "discuss") return answer.notes ? `想先讨论：${answer.notes}` : "想先讨论这个问题";
	if (answer.kind === "custom") return `自定义：${answer.answer ?? ""}`;
	if (answer.kind === "multi") {
		const parts = [...(answer.selected ?? []), ...(answer.answer ? [`自定义：${answer.answer}`] : [])];
		return parts.length > 0 ? parts.join("、") : "未回答";
	}
	return answer.answer ?? "未回答";
}

/** Read-only transcript record of an answered `ask_user_question` round. */
export function AskUserQuestionRecord({ card }: { card: TaskRunToolCard }) {
	const questions = asQuestions(card.args.questions);
	const answers = asAnswers(card.args.answers);
	const cancelled = card.args.cancelled === true;
	const deferred = card.args.deferred === true;
	if (questions.length === 0) return null;
	const status = deferred ? "转到对话中讨论" : cancelled ? "已取消" : "已回答";
	return (
		<section
			aria-label="向用户提问记录"
			className="rounded-md border border-line bg-surface px-3 py-2.5 flex flex-col gap-2.5"
		>
			<div className="flex items-center gap-1.5 text-micro text-ink-muted">
				<span className="font-semibold text-ink-secondary">向你提问</span>
				<Badge size="xs" tone={deferred || cancelled ? "neutral" : "success"}>
					{status}
				</Badge>
			</div>
			{questions.map((q, index) => {
				const answer = answers.find((a) => a.questionIndex === index);
				return (
					<div key={`${index}:${q.question}`} className="flex flex-col gap-1">
						<div className="text-sm text-ink leading-snug">
							{q.header && <span className="font-semibold">{q.header}：</span>}
							{q.question}
						</div>
						{!deferred && !cancelled && (
							<div className="text-xs text-ink-secondary">
								你的回答：<span className="text-ink font-medium">{answerText(answer)}</span>
							</div>
						)}
					</div>
				);
			})}
		</section>
	);
}
