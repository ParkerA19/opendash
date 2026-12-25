import { cn } from "@opendash/ui";

/**
 * Simple line drawings of food on a tint, in place of photos nobody has
 * taken yet. They are decoration: the words next to them say everything.
 */
const BOWL = "M6 24h36a18 18 0 0 1-12 17H18A18 18 0 0 1 6 24z";
const GLYPHS = {
  taco: [
    "M5 36a19 19 0 0 1 38 0z",
    "M9 25c-1-6 4-9 7-7 2-6 9-7 12-3 4-2 9 0 9 5 3 1 4 4 3 7",
    "M17 30h.01M25 26h.01M31 31h.01",
  ],
  burrito: [
    "M9 29 27 11a8 8 0 0 1 11 11L20 40A8 8 0 0 1 9 29z",
    "M16 22c1 6 5 10 11 11M12 32c1 2 3 4 5 5",
  ],
  dumpling: [
    "M5 32c2-12 10-19 19-19s17 7 19 19c-6 5-32 5-38 0z",
    "M15 18l3 6M24 14v7M33 18l-3 6",
  ],
  noodles: [
    BOWL,
    "M12 24c0-5 4-6 4-12M19 24c0-5 4-6 4-12M27 24 38 5M33 24 43 9",
  ],
  pizza: [
    "M6 14c12-6 24-6 36 0L24 43z",
    "M9 20c10-4 20-4 30 0",
    "M19 26h.01M28 26h.01M24 33h.01",
  ],
  salad: [
    BOWL,
    "M13 24c-3-8 3-14 11-15 2 7-1 12-5 15M27 24c0-7 5-11 12-11 0 5-2 9-5 11",
  ],
  drink: ["M13 15h22l-3 27H16z", "M10 15h28M25 15l3-10h6M15 26h18"],
  chips: ["M6 36 17 14l11 22z", "M24 24l7-13 12 25H28", "M17 27h.01M33 25h.01"],
  rice: [BOWL, "M10 24c1-9 7-13 14-13s13 4 14 13", "M20 18h.01M27 17h.01"],
  soup: [BOWL, "M16 17c-3-3 3-5 0-9M24 17c-3-3 3-5 0-9M32 17c-3-3 3-5 0-9"],
  burger: [
    "M8 22c0-8 7-12 16-12s16 4 16 12z",
    "M7 27c3 3 6 3 8.5 0s6 3 8.5 0 6 3 8.5 0 6 3 8.5 0",
    "M8 33h32c0 4-2 7-6 7H14c-4 0-6-3-6-7z",
  ],
  sweet: ["M14 25l10 19 10-19z", "M12 25a12 12 0 1 1 24 0z"],
  plate: [
    "M24 7a17 17 0 1 0 0 34 17 17 0 0 0 0-34z",
    "M24 15a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
  ],
} as const;
type Glyph = keyof typeof GLYPHS;

/** The first match wins, so "Taco plate" is a taco. */
const WORDS: [RegExp, Glyph][] = [
  [/taco|mexican/i, "taco"],
  [/burrito|wrap|enchilada|quesadilla/i, "burrito"],
  [/noodle|ramen|pho\b|pasta|spaghetti|pad thai|lo mein|thai/i, "noodles"],
  [/dumpling|gyoza|bao\b|wonton|empanada|momo/i, "dumpling"],
  [/pizza|margherita|pepperoni|marinara|calzone|\bpie\b/i, "pizza"],
  [/salad|greens|kale|vegan|vegetarian/i, "salad"],
  [/fresca|juice|soda|tea\b|coffee|water|lemonade|drink|beer/i, "drink"],
  [/chips|fries|nachos/i, "chips"],
  [/soup|stew|broth/i, "soup"],
  [/rice|bowl|curry|beans|indian|chinese/i, "rice"],
  [/burger|sandwich|\bsub\b|bagel|deli|american/i, "burger"],
  [/ice cream|cake|cookie|dessert|brownie|churro|flan|bakery/i, "sweet"],
  [/plate|platter/i, "plate"],
];

/** Each kind of food keeps one tint, on every card and page it appears on. */
const TINTS: Partial<Record<Glyph, string>> = {
  taco: "bg-[#fbe4d3] text-[#9a3d12]",
  noodles: "bg-[#f9dfdb] text-[#96291c]",
  pizza: "bg-[#fbeabf] text-[#84500a]",
  salad: "bg-[#e0edce] text-[#41651a]",
  rice: "bg-[#fbeabf] text-[#84500a]",
  burger: "bg-[#fbe4d3] text-[#9a3d12]",
  sweet: "bg-[#f5dfe9] text-[#8c2a5a]",
};
const PLAIN = "bg-accent text-accent-foreground";
const OFF = "bg-muted text-muted-foreground";

function glyphFor(text: string | null | undefined) {
  return WORDS.find(([words]) => words.test(text ?? ""))?.[1];
}

export function foodTint(cuisine: string | null | undefined, off = false) {
  const glyph = glyphFor(cuisine);
  return off ? OFF : ((glyph && TINTS[glyph]) ?? PLAIN);
}

/** The drawing for some words, or their first letter when nothing matches. */
export function FoodGlyph({
  of,
  name = of,
  className,
}: {
  of: string | null | undefined;
  name?: string | null;
  className?: string;
}) {
  const glyph = glyphFor(of);
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("shrink-0", className)}
    >
      {glyph ? (
        GLYPHS[glyph].map((d) => <path key={d} d={d} />)
      ) : (
        <text
          x="24"
          y="35"
          textAnchor="middle"
          fill="currentColor"
          stroke="none"
          className="font-display text-[32px] font-bold"
        >
          {(name ?? "?").charAt(0).toUpperCase()}
        </text>
      )}
    </svg>
  );
}
