/** Operating-system leftovers of a folder or an archive, never contract pieces. */
export const isJunk = (path: string) =>
  path.split("/").some((part) => part === "__MACOSX" || part.startsWith("."));
