/** Убирает управляющие символы и лишние пробелы, сохраняя текст в одну строку. */
export function cleanInline(value: string): string {
  let result = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    result += code < 32 || code === 127 ? " " : char;
  }
  return result.replace(/\s+/g, " ").trim();
}
