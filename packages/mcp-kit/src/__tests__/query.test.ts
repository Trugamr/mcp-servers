import { Effect, Exit, Order, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  check,
  equals,
  type ListArguments,
  listQuery,
  range,
  requiredScope,
  sortBy,
  text,
  textSet,
} from "../query.js"

interface Item {
  readonly id: number
  readonly title: string
  readonly year: number | null
  readonly tags: ReadonlyArray<string>
}

const items: ReadonlyArray<Item> = [
  { id: 1, title: "Bravo", year: 2001, tags: ["drama"] },
  { id: 2, title: "alpha", year: null, tags: [] },
  { id: 3, title: "Charlie", year: 1999, tags: ["Drama", "anime"] },
]

const ranked = listQuery<Item>()({
  filter: {
    "owner.id": requiredScope(Schema.Number, "Scoped upstream."),
    id: equals(Schema.Number, (item: Item) => item.id, "Id."),
    title: text((item: Item) => item.title, "Title."),
    year: range(Schema.Number, (item: Item) => item.year, "Year."),
    tags: textSet((item: Item) => item.tags, "Tags."),
    untagged: check(Schema.Boolean, "No tags.", (item: Item, value) => value === !item.tags.length),
  },
  sort: { title: sortBy(Order.mapInput(Order.String, (item: Item) => item.title.toLowerCase())) },
})
type RankedArguments = ListArguments<typeof ranked.filter.Type, "title">

const run = (parameters: RankedArguments, source = Effect.succeed(items)) =>
  Effect.runPromiseExit(ranked.run(source, parameters, (item) => item.id))

const successOf = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isFailure(exit)) {
    throw new Error("expected success")
  }
  return exit.value
}

const ids = async (parameters: RankedArguments) => successOf(await run(parameters)).items

const scoped = { "owner.id": { eq: 7 } }

describe("listQuery", () => {
  it("keeps the upstream order without a sort or defaultSort, and ignores scope fields", async () => {
    expect(await ids({ filter: scoped })).toEqual([1, 2, 3])
  })

  it("sorts by the requested key and direction", async () => {
    expect(await ids({ filter: scoped, sort: [{ field: "title" }] })).toEqual([2, 1, 3])
    expect(await ids({ filter: scoped, sort: [{ field: "title", order: "desc" }] })).toEqual([
      3, 1, 2,
    ])
  })

  it("applies set semantics to a multi-valued field", async () => {
    expect(await ids({ filter: { ...scoped, tags: { in: ["Drama"] } } })).toEqual([3])
    expect(await ids({ filter: { ...scoped, tags: { contains: "drama" } } })).toEqual([1, 3])
    // An empty field passes the negative operators.
    expect(await ids({ filter: { ...scoped, tags: { nin: ["anime"] } } })).toEqual([1, 2])
  })

  it("fails a null value against any range constraint", async () => {
    expect(await ids({ filter: { ...scoped, year: { gte: 1990 } } })).toEqual([1, 3])
  })

  it("applies a bare-valued check filter only when given", async () => {
    expect(await ids({ filter: { ...scoped, untagged: true } })).toEqual([2])
  })

  it("pages with an opaque cursor that resumes where the last page ended", async () => {
    const first = successOf(await run({ filter: scoped, page: { size: 2 } }))
    expect(first).toMatchObject({ items: [1, 2], totalRecords: 3 })

    const second = successOf(
      await run({ filter: scoped, page: { size: 2, cursor: first.nextCursor } }),
    )
    expect(second.items).toEqual([3])
    expect(second).not.toHaveProperty("nextCursor")
  })

  it("fails an invalid cursor with InvalidCursor before running the source", async () => {
    let fetched = false
    const source = Effect.sync(() => {
      fetched = true
      return items
    })

    const exit = await run({ filter: scoped, page: { cursor: "not-a-cursor" } }, source)

    expect(Exit.isFailure(exit)).toBe(true)
    expect(JSON.stringify(exit)).toContain("InvalidCursor")
    expect(fetched).toBe(false)
  })
})

describe("listQuery defaults", () => {
  const releases = listQuery<Item>()({
    filter: {},
    sort: { year: sortBy(Order.mapInput(Order.Number, (item: Item) => item.year ?? 0)) },
    defaultDirection: "desc",
  })
  const movies = listQuery<Item>()({
    filter: {},
    sort: { title: sortBy(Order.mapInput(Order.String, (item: Item) => item.title.toLowerCase())) },
    defaultSort: [{ field: "title" }],
  })

  it("uses defaultDirection for a sort entry with no order", async () => {
    const page = await Effect.runPromise(
      releases.run(Effect.succeed(items), { sort: [{ field: "year" }] }, (item) => item.id),
    )
    expect(page.items).toEqual([1, 3, 2])
  })

  it("uses defaultSort when the caller passes none", async () => {
    const page = await Effect.runPromise(movies.run(Effect.succeed(items), {}, (item) => item.id))
    expect(page.items).toEqual([2, 1, 3])
  })
})
