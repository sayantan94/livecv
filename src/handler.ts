import { anthropic } from "@ai-sdk/anthropic";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  streamText,
  type UIMessage,
} from "ai";
import { pipeJsonRender } from "@json-render/core";
import type { PersonaConfig } from "./types";
import { buildSystemPrompt } from "./prompt";

interface HandlerOptions {
  config: PersonaConfig;
  temperature?: number;
  maxDuration?: number;
}

/**
 * Create a Next.js App Router POST handler for the live persona.
 *
 * Usage in `app/api/generate/route.ts`:
 *
 *   import { createHandler } from "livecv/handler";
 *   import config from "@/livecv.config";
 *   export const POST = createHandler({ config });
 *   export const maxDuration = 60;
 */
/**
 * Visitor lens — the UI lets a visitor self-identify, and the system prompt
 * is biased per-request so the SAME question composes differently per lens.
 * This is the "same site, different shapes per visitor" pitch made literal.
 */
const LENS_NOTES: Record<string, string> = {
  recruiter: `

# Visitor lens: RECRUITER
The visitor self-identified as a recruiter. Lead with VERIFIABLE PROOF: metrics, the patent, years/scope/seniority, role-fit. Prefer ProofPoints and LeadershipStories over abstract prose. Surface what they'd screen for.`,
  founder: `

# Visitor lens: FOUNDER
The visitor self-identified as a founder / hiring for a founding team. Lead with how the persona THINKS: agent-infrastructure point of view, zero-to-one projects, opinions and tradeoffs. Prefer PrincipleList, ProjectDeepDive, Callout(insight). Show judgment, not just output.`,
  engineer: `

# Visitor lens: ENGINEER
The visitor self-identified as an engineer. Go DEEP technically: architecture, tradeoffs, tech choices, how things actually work. Prefer ProjectDeepDive, TechStack, CareerTimeline(highlightTech). Numbers and named systems over adjectives.`,
};

export function createHandler({ config, temperature = 0.85 }: HandlerOptions) {
  const systemPrompt = buildSystemPrompt(config);
  const model = anthropic(config.model ?? "claude-haiku-4-5");

  return async function POST(req: Request): Promise<Response> {
    const body = await req.json();
    const uiMessages: UIMessage[] = body.messages;

    if (!uiMessages || !Array.isArray(uiMessages) || uiMessages.length === 0) {
      return new Response(JSON.stringify({ error: "messages array is required" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const lensNote =
      typeof body.lens === "string" ? LENS_NOTES[body.lens] ?? "" : "";

    const modelMessages = await convertToModelMessages(uiMessages);

    const result = streamText({
      model,
      system: systemPrompt + lensNote,
      messages: modelMessages,
      temperature,
    });

    const stream = createUIMessageStream({
      execute: async ({ writer }) => {
        writer.merge(pipeJsonRender(result.toUIMessageStream()));
      },
    });

    return createUIMessageStreamResponse({ stream });
  };
}
