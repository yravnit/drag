import OpenAI from "openai";
import { serverEnv } from "@/data/serverEnv";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Max silence between stream chunks before the answer is failed instead of spinning forever. */
const STREAM_IDLE_TIMEOUT_MS = 60_000;

export interface LLMGenerateOptions {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  model?: string;
}

interface LLMProvider {
  generate(options: LLMGenerateOptions): Promise<string>;
  stream(options: LLMGenerateOptions): Promise<AsyncIterable<string>>;
}

export class NimLLMProvider implements LLMProvider {
  private client: OpenAI | null = null;
  private defaultModel?: string;

  constructor(options?: { model?: string }) {
    this.defaultModel = options?.model;
  }

  private getClient(): OpenAI {
    if (this.client) return this.client;

    const apiKey = serverEnv.NVIDIA_API_KEY;
    if (!apiKey || apiKey.trim() === "") {
      throw new Error(
        "NVIDIA_API_KEY environment variable is missing. Please set NVIDIA_API_KEY to use the LLM provider.",
      );
    }

    this.client = new OpenAI({
      apiKey,
      baseURL: serverEnv.LLM_BASE_URL,
      // One retry, not two: a stalled provider otherwise leaves the chat on "Generating..." for
      // three full timeouts before the error reaches the user.
      timeout: 60_000,
      maxRetries: 1,
    });

    return this.client;
  }

  async generate(options: LLMGenerateOptions): Promise<string> {
    const client = this.getClient();
    const model = options.model || this.defaultModel || serverEnv.LLM_MODEL;
    const response = await client.chat.completions.create({
      model,
      messages: options.messages,
      temperature: options.temperature ?? 0.2,
      max_tokens: options.maxTokens ?? 2048,
      stream: false,
    });

    const choice = response.choices[0];
    const message = choice?.message as
      | { content?: string | null; reasoning_content?: string | null }
      | undefined;
    if (message?.reasoning_content && message?.content) {
      return `<think>${message.reasoning_content}</think>${message.content}`;
    }
    return message?.content || message?.reasoning_content || "";
  }

  async stream(options: LLMGenerateOptions): Promise<AsyncIterable<string>> {
    const client = this.getClient();
    const model = options.model || this.defaultModel || serverEnv.LLM_MODEL;
    // The SDK timeout covers the initial request, not a stream that opens and then goes quiet.
    // Without this, a stalled provider keeps the chat locked on "Generating response..." until the
    // SDK burns its retries (minutes), and the user has no cancel control.
    const controller = new AbortController();
    const responseStream = await client.chat.completions.create(
      {
        model,
        messages: options.messages,
        temperature: options.temperature ?? 0.2,
        max_tokens: options.maxTokens ?? 2048,
        stream: true,
      },
      { signal: controller.signal },
    );

    // Create an async generator to yield strings chunk by chunk
    async function* makeGenerator() {
      let inReasoning = false;
      const iterator = responseStream[Symbol.asyncIterator]();
      let idleTimer: ReturnType<typeof setTimeout> | undefined;

      try {
        while (true) {
          const next = iterator.next();
          // If the idle timeout fires first, aborting the stream rejects this promise; observe it
          // so the rejection is not reported as unhandled.
          next.catch(() => {});

          const idle = new Promise<never>((_, reject) => {
            idleTimer = setTimeout(() => {
              controller.abort();
              reject(
                new Error(
                  `The model stopped responding (no data for ${STREAM_IDLE_TIMEOUT_MS / 1000}s). Please retry.`,
                ),
              );
            }, STREAM_IDLE_TIMEOUT_MS);
          });

          let result: IteratorResult<{ choices: Array<{ delta?: unknown }> }>;
          try {
            result = await Promise.race([next, idle]);
          } finally {
            clearTimeout(idleTimer);
          }

          if (result.done) break;

          const delta = (
            result.value as {
              choices: Array<{
                delta?: { content?: string | null; reasoning_content?: string | null };
              }>;
            }
          ).choices[0]?.delta;
          const reasoning = delta?.reasoning_content;
          const content = delta?.content;

          if (reasoning) {
            if (!inReasoning) {
              inReasoning = true;
              yield "<think>";
            }
            yield reasoning;
          }

          if (content) {
            if (inReasoning) {
              inReasoning = false;
              yield "</think>";
            }
            yield content;
          }
        }
        if (inReasoning) {
          yield "</think>";
        }
      } finally {
        clearTimeout(idleTimer);
        // Abort the provider request when the generator is finished or abandoned, so an early
        // consumer break (a title call hitting its limit, a disconnected answer loop) stops the
        // upstream fetch instead of leaking it. Aborting an already completed response is
        // harmless. Then close the underlying iterator so the SDK releases the stream.
        controller.abort();
        try {
          await iterator.return?.();
        } catch {
          // Best-effort cleanup: the request may already be aborted, and a close failure must not
          // mask the generator's own completion or error.
        }
      }
    }

    return makeGenerator();
  }
}
