/** Path parameters that are counts (R127: a file's place in its batch, a part's number), not ids. */
export const INTEGER_PARAMS: ReadonlySet<string> = new Set(["ordinal", "part"]);
