import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { pathToFileURL } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))

export async function readFolder(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = new Map()
  const errors = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue
    try {
      files.set(entry.name, JSON.parse(await readFile(join(directory, entry.name), "utf8")))
    } catch (error) {
      errors.push({ file: entry.name, reason: error.message })
    }
  }
  return { files, errors }
}

export function coordinates(feature) {
  const point = feature?.geometry?.coordinates
  return feature?.type === "Feature" &&
    feature.geometry?.type === "Point" &&
    Array.isArray(point) &&
    point.length === 2 &&
    point.every(Number.isFinite) &&
    Math.abs(point[0]) <= 180 &&
    Math.abs(point[1]) <= 90
    ? point
    : null
}

export async function audit(directory) {
  const [lists, results, geo] = await Promise.all(
    ["lists", "results", "geolocation"].map((name) => readFolder(join(directory, name))),
  )
  const issues = []
  for (const [kind, group] of Object.entries({ lists, results, geo })) {
    for (const error of group.errors) issues.push({ kind, ...error })
  }
  const people = new Set()
  const rankedPeople = new Set()
  let mapped = 0
  let associations = 0
  let missingResults = 0
  let missingCoordinates = 0
  for (const [file, list] of lists.files) {
    if (
      typeof list?.name !== "string" ||
      !Array.isArray(list.people) ||
      !list.people.every((name) => typeof name === "string" && name.trim())
    ) {
      issues.push({ file, reason: "Invalid candidate list" })
      continue
    }
    associations += new Set(list.people).size
    for (const name of list.people) people.add(name)
    if (!results.files.has(file)) {
      missingResults++
      issues.push({ file, reason: "Missing ranking" })
    }
    if (!coordinates(geo.files.get(file))) {
      missingCoordinates++
      issues.push({ file, reason: "Missing or invalid coordinates" })
    } else if (results.files.has(file)) mapped++
  }
  for (const [file, result] of results.files) {
    if (
      typeof result?.name !== "string" ||
      !Array.isArray(result.people) ||
      !result.people.every(
        (person) =>
          typeof person?.page === "string" &&
          Number.isFinite(person.pageView) &&
          person.pageView >= 0,
      )
    ) {
      issues.push({ file, reason: "Invalid ranking" })
      continue
    }
    for (const person of result.people) rankedPeople.add(person.page)
    if (!lists.files.has(file)) issues.push({ file, reason: "Ranking without candidate list" })
    if (result.people.some((p, i) => i > 0 && p.pageView > result.people[i - 1].pageView))
      issues.push({ file, reason: "Ranking not sorted" })
  }
  for (const file of geo.files.keys()) {
    if (!lists.files.has(file)) issues.push({ file, reason: "Coordinates without candidate list" })
  }
  return {
    lists: lists.files.size,
    rankings: results.files.size,
    coordinates: geo.files.size,
    associations,
    uniquePeople: people.size,
    uniqueRankedPeople: rankedPeople.size,
    mapped,
    missingResults,
    missingCoordinates,
    issues,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = {
    related: await audit(join(root, "data")),
    born: await audit(join(root, "data-born")),
  }
  console.log(JSON.stringify(report, null, 2))
}
