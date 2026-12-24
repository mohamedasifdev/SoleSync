/** First value of a search param, or undefined. */
export function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}
