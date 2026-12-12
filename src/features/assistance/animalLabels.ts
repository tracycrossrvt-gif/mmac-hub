// Wording for the multi-animal Get Help form (docs/slice2b-multiple-animals.md
// §0 D4, D8, D10 and §4). Shared by the form and its tests; no React, no I/O.

// D8: "Animal 2", or "Animal 2 (Pepper)" once a name is entered. Positions are 1-based.
export function animalLabel(position: number, name?: string | null) {
  const trimmed = name?.trim();
  return trimmed ? `Animal ${position} (${trimmed})` : `Animal ${position}`;
}

// D4: shown instead of the add button once three animals are on the form.
export const animalLimitNotice = "You can add up to 3 animals. If you have more, tell us about them under “Anything else?”";

export const animalAddedNotice = (position: number) => `Animal ${position} added.`;
export const animalRemovedNotice = (label: string, remaining: number) =>
  `${label} removed. ${remaining} ${remaining === 1 ? "animal" : "animals"} in this request.`;

// D10: success card names. A named animal shows its name; an unnamed one its D8
// label ("Animal 3"), by position in the submission.
export function receivedNames(names: readonly (string | null | undefined)[]) {
  return names.map((name, index) => name?.trim() || `Animal ${index + 1}`);
}

// "Biscuit", "Biscuit and Pepper", "Biscuit, Pepper and Animal 3".
export function joinNames(names: readonly string[]) {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

// Success card body (D10, merged with the existing confirmation text per Tracy,
// 2026-12-12). Without names (a reload after confirmed success keeps no submitted
// data), the existing confirmation text is shown unchanged.
export const receivedFallback = "Macon Moves Animal Care has received your request and will review it.";
export function receivedMessage(names: readonly string[] | null) {
  return names && names.length > 0
    ? `We received your request for ${joinNames(names)}. Macon Moves Animal Care will review it.`
    : receivedFallback;
}
