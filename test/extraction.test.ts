import { describe, expect, it, vi } from "vitest";
import {
  createOpenRouterExtractor,
  DEFAULT_OPENROUTER_MODEL,
} from "../src/llm/openrouter";
import { parseExtractionResult } from "../src/llm/validate";

const samplePayload = {
  status: "extracted",
  confidence: 0.92,
  workout: {
    workoutDate: "2026-11-27",
    workoutType: "push",
    notes: null,
    exercises: [
      {
        name: "Incline Dumbbell Press",
        muscleGroup: "chest",
        equipment: "dumbbell",
        sets: [
          { reps: 10, weight: 15, weightUnit: "kg", notes: "each hand" },
          { reps: 8, weight: null, weightUnit: null, notes: null },
        ],
      },
    ],
  },
  clarificationQuestion: null,
};

describe("parseExtractionResult", () => {
  it("parses valid JSON and strips optional markdown code fences", () => {
    const fenced = "```json\n" + JSON.stringify(samplePayload) + "\n```";
    const parsed = parseExtractionResult(fenced);

    expect(parsed.status).toBe("extracted");
    expect(parsed.confidence).toBe(0.92);
    expect(parsed.workout?.exercises[0]?.sets).toHaveLength(2);
    expect(parsed.workout?.exercises[0]?.sets[0]?.notes).toBe("each hand");
  });

  it("coerces empty strings and omitted nullable fields to null", () => {
    const parsed = parseExtractionResult(
      JSON.stringify({
        status: "extracted",
        confidence: 0.9,
        workout: {
          workoutDate: "",
          workoutType: "push",
          notes: "   ",
          exercises: [
            {
              name: "Bench Press",
              muscleGroup: "",
              sets: [{ reps: 10, weight: 40, weightUnit: "kg", notes: "" }],
            },
          ],
        },
        clarificationQuestion: "",
      }),
    );

    expect(parsed.clarificationQuestion).toBeNull();
    expect(parsed.workout?.workoutDate).toBeNull();
    expect(parsed.workout?.notes).toBeNull();
    expect(parsed.workout?.exercises[0]?.muscleGroup).toBeNull();
    expect(parsed.workout?.exercises[0]?.equipment).toBeNull();
    expect(parsed.workout?.exercises[0]?.sets[0]?.notes).toBeNull();
  });

  it("rejects weightUnit without weight", () => {
    const bad = {
      ...samplePayload,
      workout: {
        ...samplePayload.workout,
        exercises: [
          {
            name: "Bench Press",
            muscleGroup: "chest",
            equipment: "barbell",
            sets: [{ reps: 10, weight: null, weightUnit: "kg", notes: null }],
          },
        ],
      },
    };

    expect(() => parseExtractionResult(JSON.stringify(bad))).toThrow();
  });

  it("rejects invalid dates, out-of-range confidence, and malformed JSON", () => {
    const badDate = structuredClone(samplePayload);
    badDate.workout.workoutDate = "2026-02-31";
    expect(() => parseExtractionResult(JSON.stringify(badDate))).toThrow();

    const badConfidence = { ...samplePayload, confidence: 1.5 };
    expect(() =>
      parseExtractionResult(JSON.stringify(badConfidence)),
    ).toThrow();

    expect(() => parseExtractionResult("not json")).toThrow();
  });
});

describe("createOpenRouterExtractor", () => {
  it("posts chat completions with json_object response_format and parses output", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(samplePayload) } }],
        }),
        { status: 200 },
      );
    });

    const extractor = createOpenRouterExtractor({
      apiKey: "or-secret-key",
      fetchImpl: fetchMock,
    });

    const result = await extractor.extract({
      messageText: "incline db press 10x15kg each, 8",
      messageDate: "2026-11-27",
    });

    expect(result.status).toBe("extracted");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer or-secret-key",
    );

    const body = JSON.parse(init?.body as string) as {
      model: string;
      temperature: number;
      response_format: { type: string };
    };
    expect(body.model).toBe(DEFAULT_OPENROUTER_MODEL);
    expect(body.temperature).toBe(0);
    expect(body.response_format).toEqual({ type: "json_object" });
  });

  it("throws without leaking the API key on HTTP or empty responses", async () => {
    const apiKey = "sk-or-v1-very-secret";
    const failing = createOpenRouterExtractor({
      apiKey,
      fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
    });

    await expect(
      failing.extract({ messageText: "bench 3x10", messageDate: "2026-11-27" }),
    ).rejects.toThrow("HTTP 401");
    await expect(
      failing.extract({ messageText: "bench 3x10", messageDate: "2026-11-27" }),
    ).rejects.not.toThrow(apiKey);

    const empty = createOpenRouterExtractor({
      apiKey,
      fetchImpl: async () =>
        new Response(JSON.stringify({ choices: [] }), { status: 200 }),
    });
    await expect(
      empty.extract({ messageText: "bench 3x10", messageDate: "2026-11-27" }),
    ).rejects.toThrow("empty response");
  });
});
