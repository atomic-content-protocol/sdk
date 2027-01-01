import { type Fact, MAX_RECEIPT_QUOTE_CHARS } from "../schema/receipt.schema.js";
import { isStatedIn, keysOf } from "./receipts.js";

// ---------------------------------------------------------------------------
// Facts as schema.org JSON-LD. Property names, the types that have them and the
// values they take are from the schema.org vocabulary (https://schema.org/docs/developers.html).
// ---------------------------------------------------------------------------

/** The supported schema.org types and their direct parents. `Thing` is implied. */
const PARENTS = {
  Organization: [],
  Place: [],
  Product: [],
  Service: [],
  Event: [],
  Person: [],
  LocalBusiness: ["Organization", "Place"],
  LodgingBusiness: ["LocalBusiness"],
  Hotel: ["LodgingBusiness"],
  Resort: ["LodgingBusiness"],
  BedAndBreakfast: ["LodgingBusiness"],
  FoodEstablishment: ["LocalBusiness"],
  Restaurant: ["FoodEstablishment"],
  Store: ["LocalBusiness"],
  RealEstateAgent: ["LocalBusiness"],
  ProfessionalService: ["LocalBusiness"],
  CivicStructure: ["Place"],
  EventVenue: ["CivicStructure"],
  Museum: ["CivicStructure"],
  TouristAttraction: ["Place"],
} as const satisfies Record<string, readonly string[]>;

/** A schema.org type `factsToJsonLd` knows the properties of. */
export type JsonLdEntityType = keyof typeof PARENTS;

/** What the facts are about. */
export interface JsonLdEntity {
  type: JsonLdEntityType;
  name: string;
  /** The entity's own page, an absolute URL. */
  url?: string;
}

export type JsonLd = {
  "@context": "https://schema.org";
  "@type": JsonLdEntityType;
  name: string;
  url?: string;
} & Record<string, unknown>;

/** Which types schema.org defines each property on. `null`: on every type. */
const DOMAINS = {
  description: null,
  address: ["Organization", "Person", "Place"],
  openingHours: ["CivicStructure", "LocalBusiness"],
  telephone: ["Organization", "Person", "Place"],
  email: ["Organization", "Person"],
  priceRange: ["LocalBusiness"],
  offers: ["Product", "Service", "Event"],
  foundingDate: ["Organization"],
  numberOfRooms: ["LodgingBusiness"],
  maximumAttendeeCapacity: ["Event", "Place"],
} as const satisfies Record<string, readonly JsonLdEntityType[] | null>;

type Property = keyof typeof DOMAINS;

/** Whether two facts give the same value, whatever the formatting: "(555) 010-0142" is "555-010-0142". */
function sameValue(property: Property, a: unknown, b: unknown): boolean {
  const key = (value: unknown) => {
    const text = JSON.stringify(value).toLowerCase();
    return property === "telephone" ? text.replace(/\D/g, "") : text;
  };
  return key(a) === key(b);
}

function isA(type: JsonLdEntityType, ancestor: JsonLdEntityType): boolean {
  return type === ancestor || (PARENTS[type] as readonly JsonLdEntityType[]).some((parent) => isA(parent, ancestor));
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

// --- Typed values. Each parser returns null unless the whole value fits. ---

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const DAY_CODES = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const DAY =
  "(?:mon(?:days?)?|tue(?:s|sdays?)?|wed(?:nesdays?)?|thu(?:rs?|rsdays?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?)";
const TO = "\\s*(?:to|until|till|through|thru|-|\\u2013)\\s*";
const TIME = "(?:\\d{1,2}(?::\\d{2})?\\s*[ap]\\.?m\\.?|\\d{1,2}:\\d{2}|noon|midnight)";
const DAY_SET = `(?:daily|every day|(?:7|seven) days a week|${DAY}${TO}${DAY}|${DAY}(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)${DAY})*)`;
const TIME_RANGE = `(?:from\\s+)?(${TIME})${TO}(${TIME})`;
const DAYS_FIRST = new RegExp(`^(?:open\\s+)?(${DAY_SET})\\s*[,:]?\\s*${TIME_RANGE}$`, "i");
const TIMES_FIRST = new RegExp(`^(?:open\\s+)?${TIME_RANGE}\\s*,?\\s*(${DAY_SET})$`, "i");

const dayIndex = (day: string) => DAYS.findIndex((d) => d.startsWith(day.toLowerCase().slice(0, 3)));

/** "Monday to Friday" as "Mo-Fr", "Sat and Sun" as "Sa,Su". */
function parseDays(text: string): string | null {
  const named = (text.match(new RegExp(DAY, "gi")) ?? []).map(dayIndex);
  if (named.length === 0) return "Mo-Su";
  const [first, last] = named as [number, number?];
  if (last !== undefined && new RegExp(`^${DAY}${TO}${DAY}$`, "i").test(text)) {
    if (first === last) return null;
    if (first < last) return `${DAY_CODES[first]}-${DAY_CODES[last]}`;
    return [...DAY_CODES.slice(first), ...DAY_CODES.slice(0, last + 1)].join(",");
  }
  return [...new Set(named)].map((day) => DAY_CODES[day]).join(",");
}

/** A time as hours and minutes. `clock` is 12 with am/pm or a word, 24 without either. */
function parseTime(text: string): { hours: number; minutes: number; clock: 12 | 24 } | null {
  const lower = text.toLowerCase();
  if (lower === "noon") return { hours: 12, minutes: 0, clock: 12 };
  if (lower === "midnight") return { hours: 0, minutes: 0, clock: 12 };
  const m = /^(\d{1,2})(?::(\d{2}))?\s*([ap])?/.exec(lower);
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2] ?? 0);
  if (minutes > 59) return null;
  if (!m[3]) return hours > 23 ? null : { hours, minutes, clock: 24 };
  if (hours < 1 || hours > 12) return null;
  return { hours: (hours % 12) + (m[3] === "p" ? 12 : 0), minutes, clock: 12 };
}

/** "Monday to Friday, 9:00 am to 5:00 pm" as "Mo-Fr 09:00-17:00". Needs days, and times that are not ambiguous. */
function parseOpeningHours(value: string): string | null {
  const daysFirst = DAYS_FIRST.exec(value);
  const timesFirst = daysFirst ? null : TIMES_FIRST.exec(value);
  const [dayText, openText, closeText] = daysFirst
    ? [daysFirst[1], daysFirst[2], daysFirst[3]]
    : [timesFirst?.[3], timesFirst?.[1], timesFirst?.[2]];
  if (!dayText || !openText || !closeText) return null;
  const days = parseDays(dayText);
  const open = parseTime(openText);
  const close = parseTime(closeText);
  if (!days || !open || !close || open.clock !== close.clock) return null;
  // "9:00 to 5:00" may mean 17:00; an hour past 12 shows the 24-hour clock.
  if (open.clock === 24 && open.hours < 13 && close.hours < 13) return null;
  const [from, to] = [open, close].map(
    (t) => `${String(t.hours).padStart(2, "0")}:${String(t.minutes).padStart(2, "0")}`
  );
  return from === to ? null : `${days} ${from}-${to}`;
}

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const MONTH = `(${MONTHS.join("|")})`;
const YEAR = "([12]\\d{3})";

/** A year, month or day as an ISO 8601 date. All-number dates other than ISO are ambiguous, so they are skipped. */
function parseDate(value: string): string | null {
  const text = value.replace(/^(?:founded|established|since)\s+(?:(?:in|on)\s+)?/i, "");
  const match = (pattern: string) => new RegExp(`^${pattern}$`, "i").exec(text);
  const monthOf = (name = "") => String(MONTHS.indexOf(name.toLowerCase()) + 1).padStart(2, "0");

  if (match(YEAR)) return text;
  const monthYear = match(`${MONTH} ${YEAR}`);
  if (monthYear) return `${monthYear[2]}-${monthOf(monthYear[1])}`;
  const monthFirst = match(`${MONTH} (\\d{1,2}),? ${YEAR}`);
  const dayFirst = match(`(\\d{1,2}) ${MONTH} ${YEAR}`);
  const iso = monthFirst
    ? `${monthFirst[3]}-${monthOf(monthFirst[1])}-${monthFirst[2]?.padStart(2, "0")}`
    : dayFirst
      ? `${dayFirst[3]}-${monthOf(dayFirst[2])}-${dayFirst[1]?.padStart(2, "0")}`
      : text;
  if (!/^[12]\d{3}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  // Date rolls 31 April over to 1 May; a real date comes back as it went in.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : null;
}

const AMOUNT = "(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{2})?|\\d+(?:\\.\\d{2})?)";
const CURRENCIES: ReadonlySet<string> = new Set(Intl.supportedValuesOf("currency"));

/** A price with a currency that names one currency: "$40" could be US, Canadian or Australian dollars. */
function parsePrice(value: string): { price: string; priceCurrency: string } | null {
  const before = new RegExp(`^(US\\$|\\u20ac|[A-Z]{3})\\s?${AMOUNT}$`).exec(value);
  const after = before ? null : new RegExp(`^${AMOUNT}\\s?(\\u20ac|[A-Z]{3})$`).exec(value);
  const unit = before?.[1] ?? after?.[2];
  const amount = before?.[2] ?? after?.[1];
  if (!unit || !amount) return null;
  const priceCurrency = unit === "US$" ? "USD" : unit === "\u20ac" ? "EUR" : unit;
  return CURRENCIES.has(priceCurrency) ? { price: amount.replace(/,/g, ""), priceCurrency } : null;
}

const PRICE_RANGE = new RegExp(`^(US\\$|[$\\u20ac\\u00a3])${AMOUNT}\\s*(?:to|-|\\u2013)\\s*\\1${AMOUNT}$`);
const ROOMS = /^(\d{1,3}(?:,\d{3})+|\d+) (?:guest ?|hotel )?rooms$/i;
const PEOPLE = /^(\d{1,3}(?:,\d{3})+|\d+) (?:people|guests|attendees)$/i;
const EMAIL = /[^\s@<>()[\],;:"]+@[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,}/gi;
const PHONE = /\+?\(?\d[\d\s().-]{5,}\d/g;

function parseCount(value: string, pattern: RegExp): number | null {
  const m = pattern.exec(value);
  return m?.[1] ? Number(m[1].replace(/,/g, "")) : null;
}

const fits = (value: string, pattern: RegExp) => value.match(pattern)?.[0] === value;

function isPhone(value: string): boolean {
  const digits = value.replace(/\D/g, "").length;
  return fits(value, PHONE) && digits >= 7 && digits <= 15 && !/^\d{4}-\d{2}-\d{2}$/.test(value);
}

// --- Is the passage about the entity itself? ---

const words = (text: string) => text.split(" ");
/** Words a passage may hold around the value and still say only that the entity has it. */
const COMMON = words("the our we is are was has have it its");
const AROUND = {
  address: words("address located find visit us at on"),
  openingHours: words("open opening hours business from"),
  contact: words("call phone telephone tel email contact reach us at or on by please number address"),
  foundingDate: words("founded established since in on were"),
  numberOfRooms: words("there with offers a an of total"),
  maximumAttendeeCapacity: words("capacity of for up to a maximum seats holds hosts accommodates"),
  offers: words("price costs cost ticket tickets admission for"),
  priceRange: words("price prices range from"),
};

/**
 * Whether the passage says the value of the entity itself and nothing else.
 * "Breakfast is served daily from 7 am to 10 am" is a true hours fact and a wrong
 * `openingHours`; "we are not open" holds the same value too. So any word that is
 * not the value, the entity's name or type, or in `around` is a reason to skip.
 */
function isAboutEntity(quote: string, value: string, entity: JsonLdEntity, around: readonly string[]): boolean {
  const passage = collapse(quote);
  const at = passage.toLowerCase().indexOf(value.toLowerCase());
  if (at === -1) return false;
  const known = new Set([
    ...COMMON,
    ...around,
    ...keysOf(entity.name),
    ...keysOf(entity.type.replace(/([a-z])([A-Z])/g, "$1 $2")),
  ]);
  return keysOf(`${passage.slice(0, at)} ${passage.slice(at + value.length)}`).every((word) => known.has(word));
}

/**
 * Whether the passage opens with the entity's name. A description cannot be held to
 * `isAboutEntity`, since any word may be in one, but its subject can: on a hotel's site
 * "Lake Cottage is a three-bedroom house" describes the cottage, not the hotel.
 */
function startsWithName(quote: string, name: string): boolean {
  const withoutThe = (text: string) => keysOf(text).join(" ").replace(/^the /, "");
  const subject = withoutThe(name);
  return subject !== "" && `${withoutThe(quote)} `.startsWith(`${subject} `);
}

// --- Fact types to properties ---

/** The properties one fact gives, before the entity type's own properties are applied. */
function propertiesOf(fact: Fact, entity: JsonLdEntity): Partial<Record<Property, unknown>> {
  const value = collapse(fact.value);
  const { quote } = fact.receipt;
  const about = (around: readonly string[], passage = quote) => isAboutEntity(passage, value, entity, around);

  switch (fact.type.trim().toLowerCase()) {
    case "what_it_is":
    case "description":
      return startsWithName(quote, entity.name) ? { description: value } : {};
    case "address":
      return about(AROUND.address) ? { address: value } : {};
    case "hours":
    case "opening_hours": {
      const openingHours = parseOpeningHours(value);
      return openingHours && about(AROUND.openingHours) ? { openingHours } : {};
    }
    case "contact":
    case "phone":
    case "telephone":
    case "email": {
      const property = fits(value, EMAIL) ? "email" : isPhone(value) ? "telephone" : null;
      if (!property) return {};
      // "Call 555-0142 or email desk@example.com": the other contact detail says nothing against this one.
      const passage = collapse(quote).replace(property === "email" ? PHONE : EMAIL, " ");
      return about(AROUND.contact, passage) ? { [property]: value } : {};
    }
    case "founded":
    case "date": {
      // A bare `date` fact can be any date, so its passage must say it is the founding.
      if (fact.type.trim().toLowerCase() === "date" && !/\b(?:founded|established)\b/i.test(quote)) return {};
      const foundingDate = parseDate(value);
      return foundingDate && about(AROUND.foundingDate) ? { foundingDate } : {};
    }
    case "capacity":
    case "number": {
      const rooms = parseCount(value, ROOMS);
      if (rooms !== null) return about(AROUND.numberOfRooms) ? { numberOfRooms: rooms } : {};
      // People who can stay at a hotel are not people who can attend it.
      const people = isA(entity.type, "LodgingBusiness") ? null : parseCount(value, PEOPLE);
      return people !== null && fact.type.trim().toLowerCase() === "capacity" && about(AROUND.maximumAttendeeCapacity)
        ? { maximumAttendeeCapacity: people }
        : {};
    }
    case "price": {
      if (PRICE_RANGE.test(value)) return about(AROUND.priceRange) ? { priceRange: value } : {};
      const price = parsePrice(value);
      return price && about(AROUND.offers) ? { offers: { "@type": "Offer", ...price } } : {};
    }
    default:
      return {};
  }
}

/**
 * Facts as a schema.org JSON-LD object about `entity`, for the types in
 * `JsonLdEntityType` (any other type throws a `RangeError`).
 *
 * Nothing is guessed. A fact is left out when:
 *
 * - its type is not one of those below, or schema.org does not define the property
 *   on the entity's type;
 * - its receipt's quote does not state its value (`isStatedIn`);
 * - the property takes a typed value (any but `description` and `address`) and the
 *   fact's does not parse as one ("after 4 PM", "9 to 5", "$40");
 * - its passage says anything besides the value and the entity ("Breakfast is served
 *   daily from 7 am to 10 am"), or, for a description, does not open with the entity's
 *   name;
 * - another fact gives a different value for the same property: then neither is used.
 *   Only `openingHours` may have several. Phone numbers are compared by their digits,
 *   and emails and text without regard to case.
 *
 * | Fact type | Property |
 * |---|---|
 * | `what_it_is`, `description` | `description`, as stated |
 * | `address` | `address`, as stated |
 * | `hours`, `opening_hours` | `openingHours`, e.g. `Mo-Fr 09:00-17:00` |
 * | `contact`, `phone`, `telephone`, `email` | `telephone` or `email` |
 * | `founded`, `date` | `foundingDate`, ISO 8601 |
 * | `capacity`, `number` | `numberOfRooms` ("27 guest rooms"); `capacity` also `maximumAttendeeCapacity` ("200 people") |
 * | `price` | `offers` (a price in a named currency) or `priceRange` ("$40 to $120") |
 *
 * `location` facts are left out: a page names many places (a trail, a nearby town, a
 * venue), and nothing in the fact says which one is the entity's own. Use `address`.
 *
 * It reads the facts as given: pass facts about `entity`, with receipts you checked.
 *
 * **Escape it before you put it in a page.** Values are text from someone's web page,
 * and `JSON.stringify` does not escape `<`, so a value holding `</script>` would end
 * the script element:
 *
 * ```ts
 * const json = JSON.stringify(factsToJsonLd(facts, entity)).replace(/</g, "\\u003c");
 * const html = `<script type="application/ld+json">${json}</script>`;
 * ```
 */
export function factsToJsonLd(facts: readonly Fact[], entity: JsonLdEntity): JsonLd {
  if (!Object.hasOwn(PARENTS, entity.type)) throw new RangeError(`unsupported schema.org type: ${entity.type}`);

  const found = new Map<Property, unknown[]>();
  for (const fact of facts) {
    // A value longer than any quote cannot be stated by one.
    if (fact.value.length > MAX_RECEIPT_QUOTE_CHARS || !isStatedIn(fact.value, fact.receipt.quote)) continue;
    for (const [key, value] of Object.entries(propertiesOf(fact, entity))) {
      const property = key as Property;
      const domain: readonly JsonLdEntityType[] | null = DOMAINS[property];
      if (domain && !domain.some((type) => isA(entity.type, type))) continue;
      const values = found.get(property) ?? [];
      if (!values.some((v) => sameValue(property, v, value))) values.push(value);
      found.set(property, values);
    }
  }

  const out: JsonLd = {
    "@context": "https://schema.org",
    "@type": entity.type,
    name: entity.name,
    ...(entity.url !== undefined ? { url: entity.url } : {}),
  };
  for (const [property, values] of found) {
    if (values.length === 1) out[property] = values[0];
    else if (property === "openingHours") out[property] = values;
  }
  return out;
}
