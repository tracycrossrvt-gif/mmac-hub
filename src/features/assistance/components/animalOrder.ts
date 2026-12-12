// The order an applicant entered their animals in (Slice 2b, docs/slice2b-multiple-animals.md §5).
// Shared by the request list and the request detail page.

type OrderedRequestAnimal = { sort_order: number | null; created_at: string; id: string };

// sort_order first (null last: not set by the public form), then created_at, then
// id, so the order is always the same for the same rows.
export function sortRequestAnimals<T extends OrderedRequestAnimal>(animals: readonly T[]): T[] {
  return [...animals].sort((a, b) => {
    if ((a.sort_order === null) !== (b.sort_order === null)) return a.sort_order === null ? 1 : -1;
    return (a.sort_order ?? 0) - (b.sort_order ?? 0)
      || Date.parse(a.created_at) - Date.parse(b.created_at)
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
}

export const unnamedAnimal = "Unnamed animal";
export const noAnimalsRecorded = "No animals recorded";

// Request list line: "Belikin · dog" for one animal (unchanged from before Slice 2b);
// "3 animals: Pepper (cat), Biscuit (dog), Unnamed animal (cat)" for more.
export function requestAnimalsLine(animals: readonly { animal: { name: string | null; species: string } }[]) {
  if (animals.length === 0) return noAnimalsRecorded;
  if (animals.length === 1) {
    const [{ animal }] = animals;
    return `${animal.name || unnamedAnimal}${animal.species ? ` · ${animal.species}` : ""}`;
  }
  return `${animals.length} animals: ${animals.map(({ animal }) => `${animal.name || unnamedAnimal} (${animal.species})`).join(", ")}`;
}
