import assert from "node:assert/strict"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { audit, coordinates } from "../scripts/audit-legacy.mjs"

const point = {
  type: "Feature",
  geometry: { type: "Point", coordinates: [12.48, 41.89] },
}

test("accept only valid point features", () => {
  assert.deepEqual(coordinates(point), [12.48, 41.89])
  assert.equal(coordinates({ type: "FeatureCollection", features: [point] }), null)
  assert.equal(coordinates({ type: "Feature" }), null)
  assert.equal(
    coordinates({ ...point, geometry: { type: "Point", coordinates: [181, 0] } }),
    null,
  )
})

test("audit reports coverage, deduplicates candidates and flags missing inputs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wikimap-audit-"))
  try {
    for (const name of ["lists", "results", "geolocation"]) await mkdir(join(directory, name))
    const write = (folder, file, value) =>
      writeFile(join(directory, folder, file), JSON.stringify(value))
    await write("lists", "Roma.json", { name: "Roma", people: ["A", "A", "B"] })
    await write("lists", "Torino.json", { name: "Torino", people: ["B"] })
    await write("results", "Roma.json", {
      name: "Roma",
      people: [{ page: "A", pageView: 20 }],
    })
    await write("geolocation", "Roma.json", point)
    const report = await audit(directory)
    assert.equal(report.lists, 2)
    assert.equal(report.associations, 3)
    assert.equal(report.uniquePeople, 2)
    assert.equal(report.mapped, 1)
    assert.equal(report.missingResults, 1)
    assert.equal(report.missingCoordinates, 1)
    assert.equal(report.issues.length, 2)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
