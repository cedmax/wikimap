import assert from "node:assert/strict"
import { test } from "node:test"
import { dateWindow, median, priorityPlan, progressLine, rank, summarize } from "../scripts/refresh-rankings.mjs"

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

test("progress includes cached scores but estimates from new requests", () => {
  const line = progressLine({ done: 750, total: 1000, requested: 50, elapsed: 25 })
  assert.match(line, /75\.00%/)
  assert.match(line, /750\/1,000/)
  assert.match(line, /\+50 this run/)
  assert.match(line, /2\.0 req\/s/)
  assert.match(line, /ETA 00:02:05/)
})

test("progress handles startup and complete caches", () => {
  assert.match(progressLine({ done: 50, total: 100, requested: 0, elapsed: 0 }), /ETA estimating/)
  assert.match(progressLine({ done: 100, total: 100, requested: 0, elapsed: 0 }), /ETA 00:00:00/)
})

test("priority pass covers each place and deduplicates across modes", () => {
  const list = (name, people) => ({ name, people })
  const result = (name, people) => ({ name, people: people.map((page) => ({ page })) })
  const modes = {
    related: new Map([["Roma.json", list("Roma", ["C", "A", "B"])]]),
    born: new Map([["Torino.json", list("Torino", ["A", "D", "E"])]]),
  }
  const historical = {
    related: new Map([["Roma.json", result("Roma", ["B", "A", "C"])]]),
    born: new Map([["Torino.json", result("Torino", ["D", "A", "E"])]]),
  }
  const { priority, shortlists } = priorityPlan(modes, historical, 2)
  assert.deepEqual(priority, ["B", "D", "A"])
  assert.deepEqual(shortlists.related.get("Roma.json"), ["B", "A"])
  assert.deepEqual(shortlists.born.get("Torino.json"), ["D", "A"])
  assert.throws(() => priorityPlan(modes, { ...historical, born: new Map() }, 2))
})
