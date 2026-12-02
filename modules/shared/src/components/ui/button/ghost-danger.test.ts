import { describe, expect, it } from "vitest"
import { buttonVariants } from "."

describe("ghost-danger", () => {
  it("is red at rest and on hover, with a red tint instead of the ghost's grey", () => {
    const cls = buttonVariants({ variant: "ghost-danger" })
    expect(cls).toContain("text-destructive")
    expect(cls).toContain("hover:text-destructive")
    expect(cls).toContain("hover:bg-destructive/10")
    expect(cls).not.toContain("hover:text-accent-foreground")
  })
  it("drops the hover tint while off but still hoverable", () => {
    expect(buttonVariants({ variant: "ghost-danger", soft: true })).toContain("hover:bg-transparent")
  })
})
