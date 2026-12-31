export * from "./schema";
export * from "./profiles";
export * from "./evaluate";

import type { StudyInput } from "./schema";
import type { StudyResult } from "./evaluate";
export type Study = {
  id: string;
  createdAt: string;
  parentId?: string;
  input: StudyInput;
  result: StudyResult;
};
export type StudySummary = Pick<Study, "id" | "createdAt" | "parentId"> &
  Pick<StudyInput, "kind" | "question"> &
  Pick<StudyResult, "verdict" | "leaders" | "coverage"> & {
    profiles: number;
    variants: number;
    bookingContrast?: boolean;
  };
