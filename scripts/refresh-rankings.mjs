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

export function summarize(items, window, projectComplete = false) {
  const expected = new Set(
    Array.from({ length: window.days }, (_, i) =>
      new Date(Date.parse(window.start + "T00:00:00Z") + i * day)
        .toISOString().slice(0, 10).replaceAll("-", "") + "00",
    ),
  )
  const dates = new Set()
  for (const item of items) {
    if (
      !expected.has(item.timestamp) ||
      dates.has(item.timestamp) ||
      !Number.isSafeInteger(item.views) ||
      item.views < 0
    )
      throw Error("Invalid pageview response")
    dates.add(item.timestamp)
  }
  const values = items.map((item) => item.views)
  const missingDays = window.days - values.length
  const imputedZeroDays = projectComplete && values.length ? missingDays : 0
  return {
    observedDays: values.length,
    imputedZeroDays,
    medianDailyViews:
      values.length && values.length + imputedZeroDays === window.days
        ? median([...values, ...Array(imputedZeroDays).fill(0)])
        : null,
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

// Use the best historical rank across all places and both modes. A person
// ranked first anywhere is requested before anyone whose best rank is second.
export function priorityPlan(modes, historical, size = 20) {
  const best = new Map()
  const shortlists = {}
  for (const [mode, files] of Object.entries(modes)) {
    shortlists[mode] = new Map()
    for (const [file, list] of files) {
      const result = historical[mode]?.get(file)
      if (!Array.isArray(result?.people) || result.name !== list.name)
        throw Error("Missing or invalid historical ranking: " + mode + "/" + file)
      const candidates = new Set(list.people)
      const ordered = [...new Set(result.people.map((p) => p?.page))]
      if (ordered.length !== candidates.size || ordered.some((page) => !candidates.has(page)))
        throw Error("Historical ranking membership mismatch: " + mode + "/" + file)
      const shortlist = ordered.slice(0, size)
      shortlists[mode].set(file, shortlist)
      shortlist.forEach((page, index) => {
        best.set(page, Math.min(best.get(page) ?? Infinity, index))
      })
    }
  }
  return {
    shortlists,
    priority: [...best.keys()].sort((a, b) => best.get(a) - best.get(b) || a.localeCompare(b, "it")),
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function save(path, data) {
  await writeFile(path + ".tmp", JSON.stringify(data, null, 2) + "\n")
  await rename(path + ".tmp", path)
}

const endpoint = "https://wikimedia.org/api/rest_v1/metrics/pageviews/"
const range = (window) =>
  window.start.replaceAll("-", "") + "00/" + window.end.replaceAll("-", "") + "00"

async function fetchSeries(url, userAgent) {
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
    if (response.status === 404) return null
    if (response.ok) {
      const data = await response.json()
      if (!Array.isArray(data.items)) throw Error("Missing pageview items")
      return data.items
    }
    if (response.status !== 429 && response.status < 500)
      throw Error("Wikimedia HTTP " + response.status + ": " + url)
    if (attempt === 4) throw Error("Wikimedia retries exhausted: " + url)
    const retry = response.headers.get("Retry-After")
    const delay = retry
      ? /^\d+$/.test(retry)
        ? Number(retry) * 1000
        : Math.max(0, Date.parse(retry) - Date.now())
      : 0
    await sleep(Math.max(1000 * 2 ** attempt, delay || 0))
  }
}

async function checkProjectCoverage(window, userAgent) {
  const items = await fetchSeries(
    endpoint + "aggregate/it.wikipedia/all-access/user/daily/" + range(window),
    userAgent,
  )
  if (
    !items ||
    summarize(items, window).observedDays !== window.days ||
    items.some((item) => item.views === 0)
  )
    throw Error("Incomplete project-wide pageviews; choose a verified date window")
}

async function fetchScore(page, window, userAgent) {
  const article = encodeURIComponent(page.replaceAll(" ", "_"))
  const items = await fetchSeries(
    endpoint + "per-article/it.wikipedia/all-access/user/" + article + "/daily/" + range(window),
    userAgent,
  )
  return summarize(items ?? [], window, true)
}

export function progressLine({ done, total, requested, elapsed }) {
  const fraction = total ? done / total : 1
  const filled = Math.floor(fraction * 24)
  const bar = "█".repeat(filled) + "░".repeat(24 - filled)
  const rate = elapsed > 0 ? requested / elapsed : 0
  const remaining = total - done
  const seconds = remaining === 0 ? 0 : rate > 0 ? Math.ceil(remaining / rate) : null
  const eta = seconds === null
    ? "estimating"
    : [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
        .map((part) => String(part).padStart(2, "0")).join(":")
  const count = (value) => value.toLocaleString("en-GB")
  return `[${bar}] ${(fraction * 100).toFixed(2)}% | ${count(done)}/${count(total)} | +${count(requested)} this run | ${rate.toFixed(1)} req/s | ETA ${eta}`
}

function reporter(total, label = "") {
  const tty = process.stderr.isTTY
  let last = 0
  let active = false
  return {
    update(done, requested, elapsed, force = false) {
      const now = Date.now()
      if (!force && (tty ? now - last < 1000 : requested % 100 !== 0)) return
      const line = label + progressLine({ done, total, requested, elapsed })
      process.stderr.write(tty ? "\r\x1b[2K" + line : line + "\n")
      active = !!tty
      last = now
    },
    finish() {
      if (active) process.stderr.write("\n")
    },
  }
}

async function main() {
  const [start, end, ...args] = process.argv.slice(2)
  const window = dateWindow(start ?? "", end ?? "")
  const limitArg = args.find((arg) => arg.startsWith("--limit="))
  const limit = limitArg ? Number(limitArg.slice(8)) : Infinity
  const priorityOnly = args.includes("--priority-only")
  if (args.some((arg) => arg !== limitArg && arg !== "--priority-only") ||
      new Set(args).size !== args.length ||
      !(limit === Infinity || Number.isSafeInteger(limit) && limit > 0))
    throw Error("Usage: node scripts/refresh-rankings.mjs START END [--limit=N] [--priority-only]")
  const userAgent = process.env.WIKIMAP_USER_AGENT
  if (!userAgent) throw Error("Set WIKIMAP_USER_AGENT with a project name and contact")
  const target = join(root, "snapshots", "historical-candidates-" + start + "_" + end)
  const cache = join(target, "cache", "v2")
  await checkProjectCoverage(window, userAgent)
  await mkdir(cache, { recursive: true })
  const modes = {}
  const historical = {}
  for (const [mode, folder] of [["related", "data"], ["born", "data-born"]]) {
    const { files, errors } = await readFolder(join(root, folder, "lists"))
    if (errors.length) throw Error("Unreadable candidate files: " + JSON.stringify(errors))
    modes[mode] = files
    const rankings = await readFolder(join(root, folder, "results"))
    if (rankings.errors.length)
      throw Error("Unreadable historical rankings: " + JSON.stringify(rankings.errors))
    historical[mode] = rankings.files
    for (const [file, list] of files) {
      if (typeof list?.name !== "string" || !Array.isArray(list.people) ||
          !list.people.every((page) => typeof page === "string" && page.trim()))
        throw Error("Invalid candidate list: " + file)
    }
  }
  const pages = [...new Set(Object.values(modes).flatMap((files) =>
    [...files.values()].flatMap((list) => list.people),
  ))].sort()
  const { priority, shortlists } = priorityPlan(modes, historical)
  const prioritySet = new Set(priority)
  const orderedPages = [...priority, ...pages.filter((page) => !prioritySet.has(page))]
  const scores = new Map()
  const pending = []
  console.error("Checking cached scores...")
  for (const page of orderedPages) {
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
    } else pending.push({ page, path })
  }
  console.error(`Resuming with ${scores.size.toLocaleString("en-GB")} cached scores.`)
  let priorityDone = priority.filter((page) => scores.has(page)).length
  console.error(`Priority pass: ${priorityDone.toLocaleString("en-GB")}/${priority.length.toLocaleString("en-GB")} unique articles (historical top 20 per place).`)
  const common = {
    schemaVersion: 2,
    candidateSource: "2019 historical Wikipedia category lists",
    source: "Wikimedia Italian Wikipedia daily all-access user pageviews",
    metric: "Median daily pageviews, omitted days treated as zero after project coverage check",
    projectCoverageDays: window.days,
    missingDayPolicy: "Imputed zeros are an assumption; empty series remain unscored",
    window,
  }
  async function writePriority() {
    if (priorityDone !== priority.length) return
    for (const [mode, files] of Object.entries(modes)) {
      const places = [...files].map(([file, list]) => ({
        id: file.replace(/\.json$/, ""),
        name: list.name,
        candidateCount: new Set(list.people).size,
        people: rank(shortlists[mode].get(file), scores),
      }))
      await save(join(target, mode + "-priority.json"), {
        ...common,
        provisional: true,
        complete: false,
        priorityComplete: true,
        shortlistSize: 20,
        priorityCandidates: priority.length,
        places,
      })
    }
    console.error("Priority snapshots written (provisional; not full rankings).")
  }

  let requested = 0
  async function runPhase(entries, total, done, label) {
    const progress = reporter(total, label + " ")
    let phaseRequested = 0
    const started = performance.now()
    const elapsed = () => (performance.now() - started) / 1000
    progress.update(done(), phaseRequested, elapsed(), true)
    try {
      for (const { page, path } of entries) {
        if (requested >= limit) break
        const score = await fetchScore(page, window, userAgent)
        await save(path, { page, score })
        scores.set(page, score)
        if (prioritySet.has(page)) priorityDone++
        requested++
        phaseRequested++
        progress.update(done(), phaseRequested, elapsed())
        await sleep(150)
      }
      progress.update(done(), phaseRequested, elapsed(), true)
    } finally {
      progress.finish()
    }
  }

  if (priorityDone < priority.length)
    await runPhase(pending.filter(({ page }) => prioritySet.has(page)), priority.length, () => priorityDone, "Priority")
  await writePriority()
  console.error(`Overall: ${scores.size.toLocaleString("en-GB")}/${pages.length.toLocaleString("en-GB")}`)
  if (!priorityOnly && requested < limit && scores.size < pages.length)
    await runPhase(pending.filter(({ page }) => !prioritySet.has(page)), pages.length, () => scores.size, "Overall")

  const complete = scores.size === pages.length
  const metadata = {
    ...common,
    priorityCandidates: priority.length,
    priorityScored: priorityDone,
    priorityComplete: priorityDone === priority.length,
    ranked: [...scores.values()].filter((score) => score.medianDailyViews !== null).length,
    noData: [...scores.values()].filter((score) => score.observedDays === 0).length,
    withImputedDays: [...scores.values()].filter((score) => score.imputedZeroDays > 0).length,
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
