/** Next runs this once when the server starts. */
export async function register() {
  // Next replaces this while building, so it has to be written out in full.
  // eslint-disable-next-line no-restricted-properties, turbo/no-undeclared-env-vars
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startTicking } = await import("./ticker");
    startTicking();
  }
}
