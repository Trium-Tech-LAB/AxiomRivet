// R140: the memory beside the assistant's answers, as the screen shows it.

export const MEMORY_KINDS = ["reply", "requirement", "decision"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

/** Items shown per kind under one exchange; the total says how many more matched. */
export const MEMORY_PER_KIND = 3;

export type MemoryItem = {
  kind: MemoryKind;
  itemId: string;
  text: string;
  /** For a reply, the remark it answered. */
  context: string | null;
  meetingOn: string | null;
  status: string | null;
  /** E-mail of the person who validated it; null for a former member. */
  decidedBy: string | null;
  decidedAt: string;
};

export type ExchangeMemory = {
  items: MemoryItem[];
  totals: Partial<Record<MemoryKind, number>>;
};
