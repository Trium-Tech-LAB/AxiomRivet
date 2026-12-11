import { totalmem } from "node:os";
import { getHeapStatistics } from "node:v8";

/**
 * How much an Office file (.xlsx, .docx) may expand to once unzipped, and how many are held in
 * memory at once.
 *
 * exceljs reads a whole workbook into memory: measured with exceljs 4.4, a workbook takes 8 to 15
 * bytes of heap per byte of its expanded XML, while it loads and as long as it is held (a 122 MB
 * sheet held 1.2 GB once loaded and did not load under a 1 GB heap; a 202 MB one did not load
 * under 2 GB). A fixed cap cannot be both useful and safe on every server, so the cap follows the
 * memory the application has: what the process may use, divided by HEAP_PER_EXPANDED_BYTE. Over
 * it, a file is refused with a reason (`officeFileTooLarge`) instead of stopping the server.
 */
export const HEAP_PER_EXPANDED_BYTE = 16;

const MB = 1024 * 1024;
/** The cap when the operator sets none: the former cap on all the parts of one file. */
export const DEFAULT_CEILING_BYTES = 200 * MB;
/** The setting that lowers the cap, or raises it up to what the memory allows. */
export const SETTING = "AXR_OFFICE_MAX_EXPANDED_MB";
/** Most entries an Office file may declare; unchanged. */
export const MAX_OFFICE_ENTRIES = 5000;

type Memory = { heapLimit: number; constrained: number; total: number };

function memory(): Memory {
  return {
    heapLimit: getHeapStatistics().heap_size_limit,
    constrained: process.constrainedMemory?.() ?? 0,
    total: totalmem(),
  };
}

/**
 * Bytes of heap a workbook may take: the heap limit of the process, and at most half the memory
 * of its container or machine, since the rule engine and the Lean checks run beside it there and
 * Node's heap limit does not always follow a container's limit.
 */
export function memoryForOffice(m: Memory): number {
  const machine = m.constrained > 0 && m.constrained < m.total ? m.constrained : m.total;
  return Math.min(m.heapLimit, machine / 2);
}

export type ExpandedLimit = {
  bytes: number;
  /** Why the operator's setting was not taken as it is, for the server's log. */
  warning: string | null;
};

/** The cap on the expanded size of one Office file, from the memory and the operator's setting. */
export function expandedLimit(m: Memory, setting: string | undefined): ExpandedLimit {
  const safe = Math.floor(memoryForOffice(m) / HEAP_PER_EXPANDED_BYTE);
  const raw = setting?.trim();
  if (!raw) return { bytes: Math.min(safe, DEFAULT_CEILING_BYTES), warning: null };
  const mb = Number(raw);
  if (!Number.isInteger(mb) || mb < 1)
    return {
      bytes: Math.min(safe, DEFAULT_CEILING_BYTES),
      warning: `${SETTING}=${raw} is not a whole number of megabytes; the default applies`,
    };
  if (mb * MB > safe)
    return {
      bytes: safe,
      warning: `${SETTING}=${mb} needs more memory than the application has; capped at ${Math.floor(safe / MB)} MB (give the application more memory to raise it)`,
    };
  return { bytes: mb * MB, warning: null };
}

let cached: number | null = null;

/** The cap for this process, computed once; a refused setting is logged once. */
export function officeExpandedLimit(): number {
  if (cached === null) {
    const limit = expandedLimit(memory(), process.env[SETTING]);
    if (limit.warning) console.warn(limit.warning);
    cached = limit.bytes;
  }
  return cached;
}

/**
 * Admits a workbook into memory only while the workbooks already held add up to less than the
 * cap, so that two large files opened at once (two imports, two clicks on a citation of a large
 * sheet) wait for each other instead of exhausting the heap together. The weight is held for as
 * long as `use` runs, since a loaded workbook takes as much memory as its loading did.
 */
export class MemoryGate {
  private held = 0;
  /** Files waiting, first come first admitted: small files never pass a large one waiting. */
  private queue: { weight: number; admit: () => void }[] = [];

  constructor(private readonly budget: () => number) {}

  get inUse() {
    return this.held;
  }

  async run<T>(weight: number, use: () => Promise<T>): Promise<T> {
    if (this.queue.length > 0 || !this.fits(weight))
      await new Promise<void>((admit) => this.queue.push({ weight, admit }));
    else this.held += weight;
    try {
      return await use();
    } finally {
      this.held -= weight;
      this.admitWaiting();
    }
  }

  /** A file alone is always admitted: one over the cap was refused before it got here. */
  private fits(weight: number) {
    return this.held === 0 || this.held + weight <= this.budget();
  }

  private admitWaiting() {
    for (let next = this.queue[0]; next && this.fits(next.weight); next = this.queue[0]) {
      this.queue.shift();
      this.held += next.weight;
      next.admit();
    }
  }
}

export const officeMemory = new MemoryGate(officeExpandedLimit);
