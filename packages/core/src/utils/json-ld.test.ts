import { describe, expect, it } from "vitest";
import type { Fact } from "../schema/receipt.schema.js";
import { factsToJsonLd, type JsonLd, type JsonLdEntity, type JsonLdEntityType } from "./json-ld.js";

const fact = (type: string, value: string, quote = value): Fact => ({
  type,
  value,
  receipt: {
    quote,
    start: 0,
    end: quote.length,
    url: "https://example.com/",
    read_at: "2026-12-23T08:00:00Z",
    extractor: "acp-core-extract/2",
    content_hash: `sha256:${"a".repeat(64)}`,
  },
});

// An invented business.
const entity = (type: JsonLdEntityType): JsonLdEntity => ({ type, name: "Harbor Lodge" });
const map = (type: JsonLdEntityType, ...facts: Fact[]) => {
  const { "@context": _context, "@type": _type, name: _name, ...rest } = factsToJsonLd(facts, entity(type));
  return rest;
};

/**
 * What schema.org itself says, copied from its published vocabulary
 * (schemaorg-current-https.jsonld, read 2027-01-01): `domainIncludes`, `rangeIncludes`
 * and `subClassOf`, limited to the terms used here. Kept apart from the
 * implementation's own tables, so a mistake there fails the test.
 */
const VOCABULARY: Record<string, { domain: string[]; range: string[] }> = {
  name: { domain: ["Thing"], range: ["Text"] },
  url: { domain: ["Thing"], range: ["URL"] },
  description: { domain: ["Thing"], range: ["Text", "TextObject"] },
  address: {
    domain: ["GeoCoordinates", "GeoShape", "Organization", "Person", "Place"],
    range: ["PostalAddress", "Text"],
  },
  openingHours: { domain: ["CivicStructure", "LocalBusiness"], range: ["Text"] },
  telephone: { domain: ["ContactPoint", "Organization", "Person", "Place"], range: ["Text"] },
  email: { domain: ["ContactPoint", "Organization", "Person"], range: ["Text"] },
  priceRange: { domain: ["LocalBusiness"], range: ["Text"] },
  offers: {
    domain: [
      "AggregateOffer",
      "CreativeWork",
      "EducationalOccupationalProgram",
      "Event",
      "MenuItem",
      "Product",
      "Service",
      "Trip",
    ],
    range: ["Demand", "Offer"],
  },
  price: { domain: ["DonateAction", "Offer", "PriceSpecification", "TradeAction"], range: ["Number", "Text"] },
  priceCurrency: {
    domain: ["DonateAction", "Offer", "PriceSpecification", "Reservation", "Ticket", "TradeAction"],
    range: ["Text"],
  },
  foundingDate: { domain: ["Organization"], range: ["Date"] },
  numberOfRooms: {
    domain: ["Accommodation", "Apartment", "FloorPlan", "House", "LodgingBusiness", "SingleFamilyResidence", "Suite"],
    range: ["Number", "QuantitativeValue"],
  },
  maximumAttendeeCapacity: { domain: ["Event", "Place"], range: ["Integer"] },
};
const SUBCLASS_OF: Record<string, string[]> = {
  Organization: ["Thing"],
  Place: ["Thing"],
  Product: ["Thing"],
  Event: ["Thing"],
  Person: ["Thing"],
  Intangible: ["Thing"],
  Service: ["Intangible"],
  Offer: ["Intangible"],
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
};
const ancestors = (type: string): string[] => [type, ...(SUBCLASS_OF[type] ?? []).flatMap(ancestors)];

const inRange = (value: unknown, range: string): boolean => {
  if (range === "Text") return typeof value === "string" && value.length > 0;
  if (range === "URL") return typeof value === "string" && URL.canParse(value);
  if (range === "Number") return typeof value === "number" && Number.isFinite(value);
  if (range === "Integer") return Number.isInteger(value);
  if (range === "Date") return typeof value === "string" && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(value);
  return typeof value === "object" && value !== null && ancestors(String(Reflect.get(value, "@type"))).includes(range);
};

/** Everything in a node the vocabulary does not allow. */
function problems(node: Record<string, unknown>): string[] {
  const type = String(node["@type"]);
  if (!(type in SUBCLASS_OF)) return [`unknown type ${type}`];
  return Object.entries(node).flatMap(([property, value]) => {
    if (property === "@context" || property === "@type") return [];
    const term = VOCABULARY[property];
    if (!term) return [`unknown property ${property}`];
    if (!ancestors(type).some((t) => term.domain.includes(t))) return [`${property} is not defined on ${type}`];
    return (Array.isArray(value) ? value : [value]).flatMap((v) => [
      ...(term.range.some((range) => inRange(v, range)) ? [] : [`${property}: ${JSON.stringify(v)} is out of range`]),
      ...(typeof v === "object" && v !== null ? problems(v as Record<string, unknown>) : []),
    ]);
  });
}

/** One fact for every mapping, each of which parses. */
const ALL = [
  fact("what_it_is", "a small hotel", "Harbor Lodge is a small hotel on the shore"),
  fact("address", "1 Shore Road, Arden"),
  fact("hours", "Monday to Friday, 9:00 am to 5:00 pm"),
  fact("contact", "555-010-0142", "Call us at 555-010-0142"),
  fact("email", "desk@example.com", "Email: desk@example.com"),
  fact("founded", "1998", "Founded in 1998"),
  fact("capacity", "27 guest rooms", "Harbor Lodge has 27 guest rooms."),
  fact("capacity", "200 people", "Capacity of 200 people"),
  fact("price", "US$40", "The price is US$40"),
  fact("price", "$40 to $120", "Prices from $40 to $120"),
];

const TYPES = Object.keys(SUBCLASS_OF).filter((t) => t !== "Intangible" && t !== "Offer") as JsonLdEntityType[];

describe("factsToJsonLd against the schema.org vocabulary", () => {
  it.each(TYPES)("is valid for %s, with exactly the mapped properties schema.org defines on it", (type) => {
    const out = factsToJsonLd(ALL, { ...entity(type), url: "https://example.com/" });
    expect(out["@context"]).toBe("https://schema.org");
    expect(problems(out)).toEqual([]);

    const mapped = Object.keys(VOCABULARY).filter((p) => p !== "price" && p !== "priceCurrency");
    const defined = mapped.filter((p) => ancestors(type).some((t) => VOCABULARY[p]!.domain.includes(t)));
    // Guests who can stay are not attendees, so a lodging never gets the attendee count.
    const lodging = ancestors(type).includes("LodgingBusiness");
    const expected = defined.filter((p) => !(lodging && p === "maximumAttendeeCapacity"));
    expect(
      Object.keys(out)
        .filter((k) => !k.startsWith("@"))
        .sort()
    ).toEqual(expected.sort());
  });

  it("the check itself finds a wrong property, a wrong type and a wrong value", () => {
    const base = { "@context": "https://schema.org", "@type": "Product", name: "x" } as JsonLd;
    expect(problems({ ...base, openingHours: "Mo 09:00-17:00" })).toEqual(["openingHours is not defined on Product"]);
    expect(problems({ ...base, "@type": "Organization", foundingDate: "last year" })).toHaveLength(1);
    expect(problems({ ...base, hours: "9" })).toEqual(["unknown property hours"]);
  });
});

describe("factsToJsonLd", () => {
  it("skips unknown types, and location, which may be the place of anything on the page", () => {
    const facts = [
      fact("location", "north shore of Lake Arden"),
      fact("offering", "boat tours"),
      fact("person", "A. Keeper"),
      fact("other", "1998"),
      fact("x", "y"),
    ];
    expect(factsToJsonLd(facts, entity("Hotel"))).toEqual({
      "@context": "https://schema.org",
      "@type": "Hotel",
      name: "Harbor Lodge",
    });
  });

  it("throws for an entity type it does not know", () => {
    for (const type of ["Spaceship", "constructor"]) {
      expect(() => factsToJsonLd([], { type: type as "Hotel", name: "x" })).toThrow(RangeError);
    }
  });

  it("skips a fact its own quote does not state", () => {
    expect(map("Hotel", fact("address", "2 Other Road", "We are at 1 Shore Road"))).toEqual({});
  });

  it.each([
    ["Monday to Friday, 9:00 am to 5:00 pm", "Mo-Fr 09:00-17:00"],
    ["Mon-Fri 9am-5pm", "Mo-Fr 09:00-17:00"],
    ["9 a.m. to 5 p.m. Monday through Saturday", "Mo-Sa 09:00-17:00"],
    ["Saturday and Sunday 10:00 am to 2:30 pm", "Sa,Su 10:00-14:30"],
    ["Mon, Wed & Fri 9am to noon", "Mo,We,Fr 09:00-12:00"],
    ["daily from 7:00 to 22:00", "Mo-Su 07:00-22:00"],
    ["open daily 12 pm to 12 am", "Mo-Su 12:00-00:00"],
    ["Friday to Monday 9am to 5pm", "Fr,Sa,Su,Mo 09:00-17:00"],
  ])("reads the hours %j", (value, expected) => {
    expect(map("Restaurant", fact("hours", value))).toEqual({ openingHours: expected });
  });

  it.each([
    "4 PM",
    "after 4:00 pm",
    "9 am to 5 pm",
    "Monday to Friday",
    "Monday to Friday 9 to 5",
    "Monday to Friday 9:00 to 5:00",
    "Monday to Friday 9 to 5 pm",
    "daily 25:00 to 26:00",
    "daily 13 pm to 15 pm",
    "Monday to Friday 9am to 5pm except holidays",
  ])("skips the hours %j", (value) => {
    expect(map("Restaurant", fact("hours", value))).toEqual({});
  });

  it("skips hours that are not the entity's own opening hours", () => {
    const value = "daily from 7:00 am to 10:00 am";
    expect(map("Hotel", fact("hours", value, `We are open ${value}`))).toEqual({ openingHours: "Mo-Su 07:00-10:00" });
    for (const quote of [
      `Breakfast is served ${value}`,
      `The pool is open ${value}`,
      `We are not open ${value}`,
      `Open ${value} in summer`,
      `Open ${value}, Sunday 8 am to 9 am`,
    ]) {
      expect(map("Hotel", fact("hours", value, quote)), quote).toEqual({});
    }
  });

  it("skips hours whose words are in the quote in another order", () => {
    expect(map("Store", fact("hours", "daily 9 am to 5 pm", "Open daily 5 am to 9 pm"))).toEqual({});
  });

  it.each([
    ["1998", "1998"],
    ["March 1998", "1998-03"],
    ["March 3, 1998", "1998-03-03"],
    ["3 March 1998", "1998-03-03"],
    ["1998-03-03", "1998-03-03"],
    ["since 1998", "1998"],
  ])("reads the founding date %j", (value, expected) => {
    expect(map("Organization", fact("founded", value))).toEqual({ foundingDate: expected });
  });

  it("skips dates that are ambiguous, impossible or not the founding", () => {
    for (const value of ["3/4/1998", "31 April 1998", "the 1990s", "about 1998", "98"]) {
      expect(map("Organization", fact("founded", value)), value).toEqual({});
    }
    expect(map("Organization", fact("date", "1998", "We were founded in 1998"))).toEqual({ foundingDate: "1998" });
    expect(map("Organization", fact("date", "1998", "We were open in 1998"))).toEqual({});
    expect(map("Organization", fact("founded", "1998", "The chapel was founded in 1998"))).toEqual({});
  });

  it("reads a price only with a currency that names one currency", () => {
    const offer = (price: string, priceCurrency: string) => ({ offers: { "@type": "Offer", price, priceCurrency } });
    expect(map("Product", fact("price", "US$1,200.50"))).toEqual(offer("1200.50", "USD"));
    expect(map("Product", fact("price", "\u20ac40"))).toEqual(offer("40", "EUR"));
    expect(map("Product", fact("price", "40 CAD"))).toEqual(offer("40", "CAD"));
    for (const value of ["$40", "\u00a340", "40", "40 PER", "1.200 EUR", "\u20ac40 per night", "from \u20ac40"]) {
      expect(map("Product", fact("price", value)), value).toEqual({});
    }
    expect(map("Product", fact("price", "\u20ac40", "Shipping is \u20ac40"))).toEqual({});
    expect(map("Product", fact("price", "\u20ac40", "The price is $40"))).toEqual({});
  });

  it("reads counts of rooms and of attendees, and only of the entity itself", () => {
    const rooms = fact("number", "27 guest rooms", "The hotel has 27 guest rooms");
    expect(map("Hotel", rooms)).toEqual({ numberOfRooms: 27 });
    expect(map("Hotel", fact("number", "27 guest rooms", "The annex has 27 guest rooms"))).toEqual({});
    expect(map("Hotel", fact("number", "27 guest rooms", "More than 27 guest rooms"))).toEqual({});
    expect(map("EventVenue", fact("capacity", "1,200 guests"))).toEqual({ maximumAttendeeCapacity: 1200 });
    expect(map("EventVenue", fact("number", "1,200 guests"))).toEqual({});
  });

  it("reads a phone number and an email from one passage, and nothing from another department's", () => {
    const quote = "Call 555-010-0142 or email desk@example.com";
    expect(map("Hotel", fact("contact", "555-010-0142", quote), fact("contact", "desk@example.com", quote))).toEqual({
      telephone: "555-010-0142",
      email: "desk@example.com",
    });
    expect(map("Hotel", fact("contact", "555-010-0142", "Fax: 555-010-0142"))).toEqual({});
    expect(map("Hotel", fact("contact", "555-010-0142", "Call the spa at 555-010-0142"))).toEqual({});
    expect(map("Hotel", fact("contact", "the front desk"))).toEqual({});
  });

  it("lists distinct values, and drops a property with one true value when two facts disagree", () => {
    expect(
      map("Store", fact("hours", "Mon-Fri 9am-5pm"), fact("hours", "Mon-Fri 9am-5pm"), fact("hours", "Sat 9am-1pm"))
    ).toEqual({ openingHours: ["Mo-Fr 09:00-17:00", "Sa 09:00-13:00"] });
    expect(map("Hotel", fact("number", "27 rooms"), fact("number", "28 rooms"))).toEqual({});
  });

  it("takes one address, description, phone and email, and none when facts disagree", () => {
    for (const [type, property, a, b] of [
      ["address", "address", "1 Shore Road", "2 Other Road"],
      ["what_it_is", "description", "Harbor Lodge is a small hotel", "Harbor Lodge is a lake resort"],
      ["contact", "telephone", "555-010-0142", "555-010-0143"],
      ["contact", "email", "desk@example.com", "spa@example.com"],
    ] as const) {
      expect(map("Hotel", fact(type, a), fact(type, b)), type).toEqual({});
      expect(map("Hotel", fact(type, a), fact(type, a.toUpperCase())), type).toEqual({ [property]: a });
    }
    expect(map("Hotel", fact("contact", "555-010-0142"), fact("contact", "(555) 010-0142"))).toEqual({
      telephone: "555-010-0142",
    });
  });

  it("takes a description or an address only from a passage about the entity", () => {
    const named = fact("what_it_is", "a small hotel", "The Harbor Lodge is a small hotel");
    expect(map("Hotel", named)).toEqual({ description: "a small hotel" });
    for (const quote of ["Lake Cottage is a small hotel", "a small hotel", "Harbor Lodges is a small hotel"]) {
      expect(map("Hotel", fact("what_it_is", "a small hotel", quote)), quote).toEqual({});
    }
    expect(map("Hotel", fact("address", "1 Shore Road", "Find us at 1 Shore Road"))).toEqual({
      address: "1 Shore Road",
    });
    expect(map("Hotel", fact("address", "1 Shore Road", "The chapel is at 1 Shore Road"))).toEqual({});
  });

  it("returns text as stated, which the documented escape makes safe in a script element", () => {
    const value = "</script><script>alert(1)</script>";
    const out = factsToJsonLd([fact("description", value, `Harbor Lodge is ${value}`)], entity("Hotel"));
    expect(out["description"]).toBe(value);
    const json = JSON.stringify(out).replace(/</g, "\\u003c");
    expect(json).not.toContain("<");
    expect(JSON.parse(json)).toEqual(out);
  });
});
