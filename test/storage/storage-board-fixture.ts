import {
	type loadRoleTemplatesFromDir,
	type PersonalAgentStore,
	type RpcWorkerLike,
	TeamOrchestrator,
} from "../../packages/server/src/index.ts";

export function createStubOrchestrator(
	store: PersonalAgentStore,
	templates: Awaited<ReturnType<typeof loadRoleTemplatesFromDir>>,
) {
	return new TeamOrchestrator({
		store,
		templates,
		noSession: true,
		workerFactory: (opts) =>
			({
				options: opts,
				onEvent: () => () => {},
				onNotice: () => () => {},
				setDialogHandler: () => {},
				start: async () => {},
				stop: async () => {},
				getState: async () => ({ sessionId: "stub-session", isStreaming: false }),
				runPromptAndWait: async () => ({
					disposition: "started",
					aborted: false,
					assistantText: "ok",
					assistantMessages: [],
					toolExecutions: [],
					notices: [],
					dialogs: [],
					events: [],
				}),
			}) as unknown as RpcWorkerLike,
	});
}
