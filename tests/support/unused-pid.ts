/** A fake child still gets its process group signalled, so its id must be one no process can have. */
export const unusedPid = 2 ** 30;
