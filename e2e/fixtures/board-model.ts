import type { ServerResponse } from "node:http";

function localChatChunk(id: string, delta: Record<string, string>, finishReason: string | null = null): string {
	return JSON.stringify({
		id,
		object: "chat.completion.chunk",
		created: 1,
		model: "fake-chat",
		choices: [{ index: 0, delta, finish_reason: finishReason }],
	});
}

export function finishLocalChatResponse(response: ServerResponse, responseNo: number): void {
	const id = `chatcmpl-e2e-${responseNo}`;
	response.writeHead(200, {
		"content-type": "text/event-stream",
		"cache-control": "no-cache",
		connection: "keep-alive",
	});
	response.write(`data: ${localChatChunk(id, { role: "assistant" })}\n\n`);
	response.write(`data: ${localChatChunk(id, { content: `Local Board response ${responseNo}` })}\n\n`);
	response.write(`data: ${localChatChunk(id, {}, "stop")}\n\n`);
	response.end("data: [DONE]\n\n");
}

export function finishLocalToolCallResponse(
	response: ServerResponse,
	responseNo: number,
	command: string,
	toolName: string,
): void {
	const id = `chatcmpl-e2e-tool-${responseNo}`;
	response.writeHead(200, {
		"content-type": "text/event-stream",
		"cache-control": "no-cache",
		connection: "keep-alive",
	});
	response.write(`data: ${localChatChunk(id, { role: "assistant" })}\n\n`);
	response.write(
		`data: ${JSON.stringify({
			id,
			object: "chat.completion.chunk",
			created: 1,
			model: "fake-chat",
			choices: [
				{
					index: 0,
					delta: {
						tool_calls: [
							{
								index: 0,
								id: `call-e2e-${responseNo}`,
								type: "function",
								function: { name: toolName, arguments: JSON.stringify({ command }) },
							},
						],
					},
					finish_reason: null,
				},
			],
		})}\n\n`,
	);
	response.write(`data: ${localChatChunk(id, {}, "tool_calls")}\n\n`);
	response.end("data: [DONE]\n\n");
}
