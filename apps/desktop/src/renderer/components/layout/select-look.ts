import { buttonVariants } from "@tavora/official-ui/components/ui/button";

/** A Select's button on the Overlay page wears the kit's secondary Button look, as the Picker beside it does (chevron at full strength). */
export const selectLook = [
  buttonVariants({ variant: "secondary", press: "dip" }),
  "max-w-56 min-w-44 justify-between border-0 pr-(--pill-px-icon) [--pill-border:0px]",
  // The Select's own dark fill gives way to the Button's.
  "dark:bg-secondary dark:hover:bg-[color-mix(in_srgb,var(--foreground)_10%,var(--secondary))]",
  "[&>svg]:opacity-100 [&_svg:not([class*='text-'])]:text-secondary-foreground",
];
