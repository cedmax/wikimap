import { mkdir, readFile, writeFile, rename } from "node:fs/promises"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { fileURLToPath, pathToFileURL } from "node:url"
import { readFolder } from "./audit-legacy.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const day = 86400000

export function dateWindow(start, end) {
  const parse = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error("Use YYYY-MM-DD dates")
    const date = new Date(value + "T00:00:00Z")
    if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value)
      throw Error("Invalid date: " + value)
    return +date
  }
  const first = parse(start)
  const last = parse(end)
  if (first > last || last >= Math.floor(Date.now() / day) * day)
    throw Error("Require a completed, nonempty date window")
  return { start, end, days: (last - first) / day + 1 }
}

export function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function summarize(items, window) {
  const dates = new Set()
  for (const item of items) {
    if (
      !/^\d{10}$/.test(item.timestamp) ||
      item.timestamp < window.start.replaceAll("-", "") + "00" ||
      item.timestamp > window.end.replaceAll("-", "") + "00" ||
      dates.has(item.timestamp) ||
      !Number.isSafeInteger(item.views) ||
      item.views < 0
    )
      throw Error("Invalid pageview response")
    dates.add(item.timestamp)
  }
  const values = items.map((item) => item.views)
  return {
    observedDays: values.length,
    medianDailyViews: values.length === window.days ? median(values) : null,
    totalObservedViews: values.reduce((a, b) => a + b, 0),
  }
}

export function rank(people, scores) {
  return [...new Set(people)]
    .map((page) => ({ page, ...scores.get(page) }))
    .sort(
      (a, b) =>
        (b.medianDailyViews ?? -1) - (a.medianDailyViews ?? -1) ||
        a.page.localeCompare(b.page, "it"),
    )
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function save(path, data) {
  await writeFile(path + ".tmp", JSON.stringify(data, null, 2) + "\n")
  await rename(path + ".tmp", path)
}

async function fetchScore(page, window, userAgent) {
  const article = encodeURIComponent(page.replaceAll(" ", "_"))
  const start = window.start.replaceAll("-", "") + "00"
  const end = window.end.replaceAll("-", "") + "00"
  const url =
    "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/" +
    "it.wikipedia/all-access/user/" + article + "/daily/" + start + "/" + end
  for (let attempt = 0; attempt < 5; attempt++) {
    let response
    try {
      response = await fetch(url, {
        headers: { "User-Agent": userAgent, Accept: "application/json" },
        signal: AbortSignal.timeout(30000),
      })
    } catch (error) {
      if (attempt === 4) throw error
      await sleep(1000 * 2 ** attempt)
      continue
    }
    if (response.status === 404)
      return { observedDays: 0, medianDailyViews: null, totalObservedViews: 0 }
    if (response.ok) {
      const data = await response.json()
      if (!Array.isArray(data.items)) throw Error("Missing pageview items")
      return summarize(data.items, window)
    }
    if (response.status !== 429 && response.status < 500)
      throw Error("Wikimedia HTTP " + response.status + ": " + page)
    if (attempt === 4) throw Error("Wikimedia retries exhausted: " + page)
    const retry = response.headers.get("Retry-After")
    const delay = retry
      ? /^\d+$/.test(retry)
        ? Number(retry) * 1000
        : Math.max(0, Date.parse(retry) - Date.now())
      : 0
    await sleep(Math.max(1000 * 2 ** attempt, delay || 0))
  }
}

async function main() {
  const [start, end, ...args] = process.argv.slice(2)
  const window = dateWindow(start ?? "", end ?? "")
  const limitArg = args.find((arg) => arg.startsWith("--limit="))
  const limit = limitArg ? Number(limitArg.slice(8)) : Infinity
  if (args.some((arg) => arg !== limitArg) || !(limit === Infinity || Number.isSafeInteger(limit) && limit > 0))
    throw Error("Usage: node scripts/refresh-rankings.mjs START END [--limit=N]")
  const userAgent = process.env.WIKIMAP_USER_AGENT
  if (!userAgent) throw Error("Set WIKIMAP_USER_AGENT with a project name and contact")
  const target = join(root, "snapshots", "historical-candidates-" + start + "_" + end)
  const cache = join(target, "cache")
  await mkdir(cache, { recursive: true })
  const modes = {}
  for (const [mode, folder] of [["related", "data"], ["born", "data-born"]]) {
    const { files, errors } = await readFolder(join(root, folder, "lists"))
    if (errors.length) throw Error("Unreadable candidate files: " + JSON.stringify(errors))
    modes[mode] = files
    for (const [file, list] of files) {
      if (typeof list?.name !== "string" || !Array.isArray(list.people) ||
          !list.people.every((page) => typeof page === "string" && page.trim()))
        throw Error("Invalid candidate list: " + file)
    }
  }
  const pages = [...new Set(Object.values(modes).flatMap((files) =>
    [...files.values()].flatMap((list) => list.people),
  ))].sort()
  const scores = new Map()
  let requested = 0
  for (const page of pages) {
    const path = join(cache, createHash("sha256").update(page).digest("hex") + ".json")
    let entry
    try {
      entry = JSON.parse(await readFile(path, "utf8"))
    } catch (error) {
      if (error.code !== "ENOENT") throw error
    }
    if (entry) {
      if (entry.page !== page) throw Error("Cache title mismatch")
      scores.set(page, entry.score)
      continue
    }
    if (requested >= limit) continue
    const score = await fetchScore(page, window, userAgent)
    await save(path, { page, score })
    scores.set(page, score)
    requested++
    if (requested % 100 === 0) console.log("Requests this run:", requested)
    await sleep(150)
  }
  const complete = scores.size === pages.length
  const metadata = {
    schemaVersion: 1,
    candidateSource: "2019 historical Wikipedia category lists",
    source: "Wikimedia Italian Wikipedia daily all-access user pageviews",
    metric: "Median daily pageviews for complete observed windows only",
    window,
    candidates: pages.length,
    scored: scores.size,
    complete,
  }
  if (complete) {
    for (const [mode, files] of Object.entries(modes)) {
      const places = [...files].map(([file, list]) => ({
        id: file.replace(/\.json$/, ""),
        name: list.name,
        people: rank(list.people, scores),
      }))
      await save(join(target, mode + ".json"), { ...metadata, places })
    }
  }
  await save(join(target, "status.json"), metadata)
  console.log(JSON.stringify(metadata, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
