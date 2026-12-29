# Import from Claude — block format

The user sends a dealer quote, an invoice or an inventory count (photo of a handwritten sheet, PDF, email, spreadsheet).
Claude reads it and replies with one block the user pastes into **Inputs → Registry → 🤖 Import from Claude**
(quotes) or **Inputs → Purchases → 🤖 Import from Claude** (invoices) or **Inputs → Inventory → 🤖 Import from Claude** (counts). Any box takes any kind.
The site shows a preview; nothing is saved until the user presses Apply.

The block is the line `FPM-IMPORT` followed by one JSON object, or a JSON array of them (several dealers at once).
Put it in a fenced code block so it copies cleanly.

## Quote

```
FPM-IMPORT
{
  "kind": "quote",
  "vendor": "Muff Ag Services",
  "date": "2026-12-10",
  "programsIncluded": true,
  "prepayPct": 0,
  "earlyPayPct": 0,
  "lines": [
    {"product": "Veltyma", "type": "CHEM FUNG", "price": 290.00, "unit": "GAL", "container": 2.5, "containerUnit": "GAL"},
    {"product": "Authority MTZ DF", "type": "CHEM HERB", "price": 9.85, "unit": "LB", "container": 10, "containerUnit": "LB",
     "check": "price written over — 9.85 or 9.65?"}
  ]
}
```

- `price` is **per unit** (per gal or per lb). If the sheet gives a price per jug or case, divide by the container size.
- `unit`: GAL, QT, LB, OZ, TON, BAG, UNIT. Dry products (DF, WG, WDG, SG, "dry") are per LB.
- `type`: CHEM HERB, CHEM FUNG, CHEM INSECT, GLYPHOSATE, ADJUVANT, N FERTILIZER, FERTILIZER NON-N, N STAB, SEED, OTHER.
- `programsIncluded: true` when the dealer's number is their best price with programs already in it (the usual case
  for this user). The site then doesn't take rebates off again. A line can override the quote-level value.
- Only give `prepayPct` / `earlyPayPct` when the sheet shows a discount **not** already in the price.
- `check`: anything Claude isn't sure of (hard-to-read digit, unit guessed, product name unclear). Shown in the preview.
- Use the product name as written; the site matches it to existing names (spelling, ® marks, word order).
  If the user's Registry calls it something else and Claude knows, use the Registry's name.

## Invoice or return

```
FPM-IMPORT
{
  "kind": "invoice",
  "vendor": "Muff Ag Services",
  "num": "A10034",
  "date": "2026-12-10",
  "total": 18045.00,
  "lines": [
    {"product": "Atrazine 4L", "type": "CHEM HERB", "qty": 200, "unit": "GAL", "amount": 3000.00, "where": "dealer"},
    {"product": "Veltyma", "type": "CHEM FUNG", "qty": 50, "unit": "GAL", "amount": 15000.00, "where": "shed"},
    {"product": "Freight", "type": "OTHER", "amount": 45.00}
  ]
}
```

- `kind`: `invoice`, or `return` for a credit memo (amount = the credit, as a positive number).
- `amount` is the line's extended $ (what the invoice charges for that line, prepay discount already off).
- `qty` and `unit` are the total quantity (4 × 2.5 gal jugs = 10 GAL).
- `where`: `dealer` (prepaid, still at the dealer) or `shed` (picked up). Ask the user if it isn't on the invoice; default dealer.
- Freight, tax, service charges: one line each with type OTHER, so the lines add up to `total`.
- `total` is the invoice total as printed; the preview checks the lines against it.

## Inventory (on-hand count)

```
FPM-IMPORT
{
  "kind": "inventory",
  "date": "2026-12-28",
  "lines": [
    {"product": "Atrazine 4L", "type": "CHEM HERB", "qty": 37.5, "unit": "GAL", "price": 15.00, "where": "shed"},
    {"product": "Metribuzin 75DF", "type": "CHEM HERB", "qty": 12, "unit": "LB", "where": "dealer",
     "check": "one bag is open, weight guessed"}
  ]
}
```

- Counts load as **carry-in for the crop year that's open on the site**. Tell the user to switch to the right year first.
- `qty` and `unit` are the total counted (3 × 2.5 gal jugs = 7.5 GAL). Dry products in LB. Zero clears the product's carry-in.
- `price` is what the user **paid per unit**. Leave it out if unknown: the site keeps the cost already entered, or uses this year's quote.
- `where`: `shed` (default) or `dealer`. If a product is in both places, give one line for each.
- A count replaces the carry-in already listed for that product. Products not in the block are left alone.
- If the product was also bought or applied this year, the preview asks whether the count is only last year's leftover
  or everything on hand today. Mention it to the user.

## Claude's checklist before handing over a block
1. Every price and amount read twice; anything uncertain goes in `check` and is mentioned in the reply.
2. Lines add up to the printed total (invoices).
3. Tell the user in one or two lines what was in the sheet (dealer, date, how many products) and what to double-check.
