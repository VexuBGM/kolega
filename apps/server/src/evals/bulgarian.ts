/** Името на продукта се пише на латиница и не издава езика на отговора. */
const PRODUCT_NAME = /KOLEGA/g;

/** Каква част от буквите в текста са на кирилица: от 0 до 1. Текст без букви дава 0. */
export function cyrillicShare(text: string): number {
  const letters = text.replace(PRODUCT_NAME, "").match(/\p{L}/gu) ?? [];
  if (letters.length === 0) {
    return 0;
  }
  const cyrillic = letters.filter((letter) => /\p{Script=Cyrillic}/u.test(letter));
  return cyrillic.length / letters.length;
}
