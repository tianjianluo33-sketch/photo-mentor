import type { Look, Subject } from "./vision.ts";
import type { ShotSource } from "./scene.ts";

// Session-only. Neither photo data nor permission is serialized to browser storage.
let nextDraftId = 0;
export type Draft = {
  id: number;
  src: string;
  source: ShotSource;
  guided: boolean;
  look: Look;
  ev: number;
  skip: boolean;
  confirmed: boolean;
  recorded: boolean;
  suggestion?: { subject: Subject; look: Look };
};

export function draft(
  src: string,
  source: ShotSource,
  guided = false,
  suggestion?: Draft["suggestion"],
): Draft {
  return {
    id: ++nextDraftId,
    src,
    source,
    guided,
    look: "natural",
    ev: 0,
    skip: false,
    confirmed: false,
    recorded: false,
    suggestion,
  };
}

export function editDraft(
  photo: Draft,
  change: Partial<Pick<Draft, "look" | "ev">>,
): Draft {
  return { ...photo, ...change, confirmed: false };
}

export function canAutoAnalyze(
  allowed: boolean,
  source: ShotSource,
  intent: "creative" | "follow" | "quick" | "edit",
  demo = false,
) {
  return allowed && source !== "album" && intent === "creative" && !demo;
}
