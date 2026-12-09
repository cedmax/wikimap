import assert from "node:assert/strict"
import { test } from "node:test"
import { dateWindow, median, rank, summarize } from "../scripts/refresh-rankings.mjs"

test("median resists spikes and handles even windows", () => {
  assert.equal(median([1, 3, 1000]), 3)
  assert.equal(median([2, 4]), 3)
  assert.equal(median([]), null)
})

test("date window is inclusive and rejects impossible dates", () => {
  assert.equal(dateWindow("2025-01-01", "2025-01-03").days, 3)
  assert.throws(() => dateWindow("2025-02-30", "2025-03-01"))
  assert.throws(() => dateWindow("2025-03-02", "2025-03-01"))
})

test("omitted days are zero only after the project coverage check", () => {
  const window = dateWindow("2025-01-01", "2025-01-02")
  const a = { timestamp: "2025010100", views: 0 }
  const b = { timestamp: "2025010200", views: 10 }
  assert.equal(summarize([a, b], window).medianDailyViews, 5)
  assert.equal(summarize([a], window).medianDailyViews, null)
  assert.deepEqual(summarize([b], window, true), {
    observedDays: 1,
    imputedZeroDays: 1,
    medianDailyViews: 5,
    totalObservedViews: 10,
  })
  assert.equal(summarize([], window, true).medianDailyViews, null)
  assert.equal(summarize([a], window, true).medianDailyViews, 0)
  assert.throws(() => summarize([a, a], window))
  assert.throws(() => summarize([{ ...a, timestamp: "2025010112" }], window))
})

test("deduplicate and rank known scores ahead of missing scores", () => {
  const scores = new Map([
    ["A", { medianDailyViews: null }],
    ["B", { medianDailyViews: 0 }],
    ["C", { medianDailyViews: 10 }],
  ])
  assert.deepEqual(rank(["A", "B", "C", "C"], scores).map((p) => p.page), ["C", "B", "A"])
})
