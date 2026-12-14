// The Google adapters report the successful HTTP response to `onResponse`, like the other adapters.
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { stream as streamGoogle } from "../src/api/google-generative-ai.ts";
import { stream as streamVertex } from "../src/api/google-vertex.ts";
import type { Api, AssistantMessageEventStream, Model, ProviderResponse, StreamOptions } from "../src/types.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 0 }] });

let server: Server | undefined;

afterEach(async () => {
	await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
	server = undefined;
});

/** Answers every request with one streamed Gemini chunk. */
async function startServer(): Promise<string> {
	server = createServer((_req, res) => {
		res.writeHead(200, { "content-type": "text/event-stream", "x-request-id": "req-1" });
		const chunk = {
			candidates: [{ content: { role: "model", parts: [{ text: "hello" }] }, finishReason: "STOP" }],
			usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
		};
		res.end(`data: ${JSON.stringify(chunk)}\n\n`);
	});
	await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Expected TCP test server address");
	return `http://127.0.0.1:${address.port}`;
}

function testModel<TApi extends Api>(api: TApi, baseUrl: string): Model<TApi> {
	return {
		id: "test-model",
		name: "Test Model",
		api,
		provider: "test",
		baseUrl,
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 1000,
		maxTokens: 100,
	};
}

type StreamFn = (model: Model<Api>, options: StreamOptions) => AssistantMessageEventStream;

const adapters: { api: Api; stream: StreamFn }[] = [
	{ api: "google-generative-ai", stream: (m, o) => streamGoogle(m as Model<"google-generative-ai">, context, o) },
	{ api: "google-vertex", stream: (m, o) => streamVertex(m as Model<"google-vertex">, context, o) },
];

describe("google success responses", () => {
	for (const adapter of adapters) {
		it(`${adapter.api} reports the successful response to onResponse`, async () => {
			const baseUrl = await startServer();
			const responses: ProviderResponse[] = [];

			const result = await adapter
				.stream(testModel(adapter.api, baseUrl), {
					apiKey: "test-key",
					onResponse: (response) => void responses.push(response),
				})
				.result();

			expect(result.errorMessage).toBeUndefined();
			expect(result.stopReason).toBe("stop");
			expect(responses).toHaveLength(1);
			expect(responses[0].status).toBe(200);
			expect(responses[0].headers["x-request-id"]).toBe("req-1");
		});
	}
});
