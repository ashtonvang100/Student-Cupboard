export function availability(item, now = Date.now(), staleHours = 24) {
  const date = Date.parse(item.updatedAt || "");
  if (
    !Number.isFinite(date) ||
    now - date > staleHours * 3600000 ||
    date > now + 60000 ||
    item.unclear
  )
    return { label: "Needs update", current: false };
  return item.quantity > 0
    ? { label: "Available", current: true }
    : { label: "Not available", current: false };
}

const recipes = [
  {
    title: "Apple cinnamon oats",
    steps:
      "Cook the oats according to the package. Stir in chopped apple and add cinnamon if you have it.",
    ingredients: [["rolled oats", "old-fashioned oats"], ["fresh apples"]],
  },
  {
    title: "Black bean and rice bowl",
    steps:
      "Cook the rice. Drain and rinse the beans, then warm them with the diced tomatoes and spoon them over the rice.",
    ingredients: [["brown rice"], ["black beans"], ["diced tomatoes"]],
  },
  {
    title: "Banana with peanut butter",
    steps:
      "Slice a banana and serve with a spoonful of peanut butter for dipping.",
    ingredients: [["bananas"], ["peanut butter"]],
  },
];

export function mealIdeas(products, staleHours = 24, preview = false) {
  const now = Date.now();
  const sample = products.filter(
    (item) => item.quantity > 0 && (item.sample || preview),
  );
  const confirmed = products.filter(
    (item) =>
      item.quantity > 0 &&
      !item.sample &&
      !preview &&
      availability(item, now, staleHours).current,
  );
  return recipes.flatMap(({ title, steps, ingredients }) => {
    for (const { catalog, usesSample } of [
      { catalog: confirmed, usesSample: false },
      { catalog: sample, usesSample: true },
    ]) {
      const items = ingredients.map((names) =>
        catalog.find((item) => names.includes(item.name.trim().toLowerCase())),
      );
      if (items.every(Boolean))
        return [{ title, steps, items, sample: usesSample }];
    }
    return [];
  });
}
export function validateImages(files) {
  if (files.length < 1 || files.length > 5)
    return "Choose between 1 and 5 photos.";
  if (
    files.some(
      (f) => !["image/jpeg", "image/png", "image/webp"].includes(f.type),
    )
  )
    return "Use JPEG, PNG, or WebP photos.";
  if (files.some((f) => f.size > 8 * 1024 * 1024))
    return "Each photo must be 8 MiB or smaller.";
  if (files.reduce((sum, f) => sum + f.size, 0) > 24 * 1024 * 1024)
    return "Photos must total 24 MiB or less.";
  return "";
}
export function canApprove(items) {
  return (
    items.length > 0 &&
    items.every(
      (i) =>
        i.reviewed &&
        (i.excluded || (Number.isInteger(i.quantity) && i.quantity >= 0)),
    )
  );
}
export function joinCatalog(products, categories, inventory) {
  const categoriesById = new Map(categories.map((c) => [c.id, c.name]));
  const inventoryByProductId = new Map(inventory.map((i) => [i.productId, i]));
  return products.map((p) => {
    const stock = inventoryByProductId.get(p.id);
    return {
      id: String(p.id),
      inventoryId: stock?.id,
      name: p.name,
      category: categoriesById.get(p.categoryId) || "Uncategorized",
      image: "/food-placeholder.svg",
      quantity: stock?.quantity ?? 0,
      sample: p.description?.startsWith("LOCAL SAMPLE DATA") ?? false,
      updatedAt: null,
      inventoryUpdatedAt: stock?.updatedAt ?? null,
      description: p.description || "No description recorded.",
      serving: p.nutrition?.servingSize || "Serving size not recorded",
      nutrition: p.nutrition
        ? {
            calories: p.nutrition.calories ?? null,
            protein: p.nutrition.proteinGrams ?? null,
            carbs: p.nutrition.totalCarbohydrateGrams ?? null,
            fat: p.nutrition.totalFatGrams ?? null,
          }
        : null,
    };
  });
}
