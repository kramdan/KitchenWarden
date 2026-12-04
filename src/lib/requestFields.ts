// Form and query values arrive as unknown. Anything that is not a string becomes an empty string.
export function formText(value: unknown): string {
  return typeof value === "string" ? value : "";
}
