import type { WeeklyReport } from "../domain/analytics";
import type {
  ExtractWorkoutContext,
  PhraseQueryAnswerContext,
  WorkoutExtractionResult,
  WorkoutExtractor,
} from "../domain/extraction";
import {
  buildExtractionSystemPrompt,
  buildExtractionUserPrompt,
  buildQueryAnswerSystemPrompt,
  buildQueryAnswerUserPrompt,
  buildWeeklySummarySystemPrompt,
  buildWeeklySummaryUserPrompt,
} from "./prompt";
import { parseExtractionResult } from "./validate";

export const DEFAULT_OPENROUTER_MODEL = "deepseek/deepseek-chat";
const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

export interface OpenRouterConfig {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

interface OpenRouterResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

/** OpenRouter chat-completions adapter for workout extraction. */
export function createOpenRouterExtractor(
  config: OpenRouterConfig,
): WorkoutExtractor {
  const model = config.model?.trim() || DEFAULT_OPENROUTER_MODEL;
  const baseUrl = (config.baseUrl ?? DEFAULT_OPENROUTER_BASE_URL).replace(
    /\/+$/,
    "",
  );
  const fetchImpl = config.fetchImpl ?? fetch;

  return {
    async extract(ctx: ExtractWorkoutContext): Promise<WorkoutExtractionResult> {
      const response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: buildExtractionSystemPrompt() },
            {
              role: "user",
              content: buildExtractionUserPrompt(
                ctx.messageText,
                ctx.messageDate,
                ctx.targetWorkout,
              ),
            },
          ],
        }),
      });

      if (!response.ok) {
        throw new Error(`OpenRouter request failed with HTTP ${response.status}`);
      }

      const payload = (await response.json()) as OpenRouterResponse;
      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw new Error("OpenRouter returned an empty response");
      }

      return parseExtractionResult(content);
    },

    async phraseQueryAnswer(ctx: PhraseQueryAnswerContext): Promise<string> {
      const response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            { role: "system", content: buildQueryAnswerSystemPrompt() },
            {
              role: "user",
              content: buildQueryAnswerUserPrompt(ctx.question, ctx.result),
            },
          ],
        }),
      });

      if (!response.ok) {
        throw new Error(`OpenRouter request failed with HTTP ${response.status}`);
      }

      const payload = (await response.json()) as OpenRouterResponse;
      const content = payload.choices?.[0]?.message?.content?.trim();
      if (!content) {
        throw new Error("OpenRouter returned an empty response");
      }
      return content;
    },

    async phraseWeeklySummary(report: WeeklyReport): Promise<string> {
      const response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          messages: [
            { role: "system", content: buildWeeklySummarySystemPrompt() },
            { role: "user", content: buildWeeklySummaryUserPrompt(report) },
          ],
        }),
      });

      if (!response.ok) {
        throw new Error(`OpenRouter request failed with HTTP ${response.status}`);
      }

      const payload = (await response.json()) as OpenRouterResponse;
      const content = payload.choices?.[0]?.message?.content?.trim();
      if (!content) {
        throw new Error("OpenRouter returned an empty response");
      }
      return content;
    },
  };
}
