import { capitalizeFirstLetter, normalizeCapitalizedTitle } from "../textNormalization";

describe("textNormalization", () => {
  it("capitalizes the first letter", () => {
    expect(capitalizeFirstLetter("хочется спать")).toBe("Хочется спать");
    expect(capitalizeFirstLetter("  бодрствуйте")).toBe("  Бодрствуйте");
  });

  it("skips leading punctuation when capitalizing the first letter", () => {
    expect(capitalizeFirstLetter('"впереди развитие')).toBe('"Впереди развитие');
    expect(capitalizeFirstLetter("«впереди развитие»")).toBe("«Впереди развитие»");
    expect(capitalizeFirstLetter("— бодрствуйте")).toBe("— Бодрствуйте");
  });

  // The owner, 2026-12-05: «1-Ое путешествие» on the structure page — a title that opens with a number keeps
  // its words as typed, and an ordinal's ending is never a capital.
  it("leaves a title that opens with a number as typed", () => {
    expect(capitalizeFirstLetter("123 проблема")).toBe("123 проблема");
    expect(capitalizeFirstLetter("3 вопроса")).toBe("3 вопроса");
    expect(capitalizeFirstLetter("1-ое путешествие")).toBe("1-ое путешествие");
    expect(capitalizeFirstLetter("2-ых посланий")).toBe("2-ых посланий");
    expect(capitalizeFirstLetter("1-й шаг")).toBe("1-й шаг");
    expect(capitalizeFirstLetter("2 Царств: Давид")).toBe("2 Царств: Давид");
  });

  it("leaves a title stored with the old raised letter as stored: the person retypes it", () => {
    expect(capitalizeFirstLetter("1-Ое путешествие")).toBe("1-Ое путешествие");
  });

  it("holds the number rule a keystroke at a time", () => {
    let typed = "";
    for (const key of "1-ое путешествие") typed = capitalizeFirstLetter(typed + key);
    expect(typed).toBe("1-ое путешествие");
    expect(capitalizeFirstLetter("ин 3:16 — любовь")).toBe("Ин 3:16 — любовь");
  });

  it("leaves already-capitalized and blank values stable", () => {
    expect(capitalizeFirstLetter("Проблема последних дней")).toBe("Проблема последних дней");
    expect(capitalizeFirstLetter("   ")).toBe("   ");
    expect(capitalizeFirstLetter('"')).toBe('"');
  });

  it("trims after capitalization for persisted titles", () => {
    expect(normalizeCapitalizedTitle('  "хочется спать  ')).toBe('"Хочется спать');
  });
});
