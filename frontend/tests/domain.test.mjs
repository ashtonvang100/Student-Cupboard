import test from "node:test";
import assert from "node:assert/strict";
import {
  availability,
  validateImages,
  canApprove,
  joinCatalog,
  mealIdeas,
} from "../src/domain.mjs";
const now = Date.parse("2026-11-17T12:00:00Z");
test("availability never presents missing, stale, unclear, or future observations as current", () => {
  for (const item of [
    { updatedAt: null },
    { updatedAt: "bad" },
    { updatedAt: "2026-11-15T12:00:00Z" },
    { updatedAt: "2026-11-18T12:00:00Z" },
    { updatedAt: "2026-11-17T12:00:00Z", unclear: true },
  ])
    assert.equal(
      availability({ ...item, quantity: 3 }, now, 24).label,
      "Needs update",
    );
  assert.equal(
    availability({ updatedAt: "2026-11-17T12:00:00Z", quantity: 0 }, now, 24)
      .label,
    "Not available",
  );
  assert.equal(
    availability({ updatedAt: "2026-11-17T12:00:00Z", quantity: 3 }, now, 24)
      .label,
    "Available",
  );
});
test("scan uploads enforce documented limits", () => {
  const f = (size) => ({ type: "image/jpeg", size: size * 1024 * 1024 });
  assert.equal(validateImages([f(8), f(8), f(8)]), "");
  assert.ok(validateImages([f(8), f(8), f(8), f(1)]));
  assert.ok(validateImages([f(9)]));
  assert.ok(validateImages([]));
  assert.ok(validateImages(Array.from({ length: 6 }, () => f(1))));
  assert.ok(validateImages([{ type: "image/svg+xml", size: 10 }]));
});
test("all detections require review and whole nonnegative counts before approval", () => {
  assert.equal(canApprove([]), false);
  assert.equal(canApprove([{ reviewed: false, quantity: 2 }]), false);
  assert.equal(canApprove([{ reviewed: true, quantity: -1 }]), false);
  assert.equal(canApprove([{ reviewed: true, quantity: 1.5 }]), false);
  assert.equal(
    canApprove([
      { reviewed: true, quantity: 0 },
      { reviewed: true, excluded: true },
    ]),
    true,
  );
});
test("catalog joins on productId, keeps missing nutrition unknown, and never mistakes inventory edit for shelf freshness", () => {
  const rows = joinCatalog(
    [{ id: 10, name: "Rice", categoryId: 2, nutrition: { proteinGrams: 3 } }],
    [{ id: 2, name: "Grains" }],
    [
      {
        id: 99,
        productId: 10,
        quantity: 12,
        updatedAt: "2026-11-17T12:00:00Z",
      },
    ],
  );
  assert.equal(rows[0].inventoryId, 99);
  assert.equal(rows[0].quantity, 12);
  assert.equal(rows[0].category, "Grains");
  assert.equal(rows[0].nutrition.protein, 3);
  assert.equal(rows[0].nutrition.calories, null);
  assert.equal(rows[0].updatedAt, null);
  assert.equal(availability(rows[0], now, 24).label, "Needs update");
  assert.equal(rows[0].sample, false);
});

test("sample inventory stays distinguishable and never becomes a live shelf observation", () => {
  const [apple] = joinCatalog(
    [
      {
        id: 1,
        name: "Fresh apples",
        categoryId: 3,
        description: "LOCAL SAMPLE DATA — demo",
      },
    ],
    [{ id: 3, name: "Demo · Fruit" }],
    [{ productId: 1, quantity: 18, updatedAt: new Date().toISOString() }],
  );
  assert.equal(apple.sample, true);
  assert.equal(apple.quantity, 18);
  assert.equal(availability(apple).label, "Needs update");
});

test("meal ideas require stocked ingredients and distinguish sample and confirmed stock", () => {
  const apple = { name: "Fresh apples", quantity: 18, sample: true };
  const oats = { name: "Rolled oats", quantity: 10, sample: true };
  assert.deepEqual(mealIdeas([apple]), []);
  assert.deepEqual(mealIdeas([apple, { ...oats, quantity: 0 }]), []);
  const [sample] = mealIdeas([apple, oats]);
  assert.equal(sample.title, "Apple cinnamon oats");
  assert.equal(sample.sample, true);
  assert.deepEqual(sample.items, [oats, apple]);

  const live = [apple, oats].map((item) => ({
    ...item,
    sample: false,
    updatedAt: new Date().toISOString(),
  }));
  assert.equal(mealIdeas(live)[0].sample, false);
  assert.deepEqual(mealIdeas([apple, live[1]]), []);
  assert.deepEqual(mealIdeas([live[0], { ...live[1], updatedAt: null }]), []);
});
