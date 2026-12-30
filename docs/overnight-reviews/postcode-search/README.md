# Find a home with or without the postcode space

A buyer opens a broker’s three-home shortlist, sets a £700,000 limit and types `E145AB`. The £625,000 Canary Wharf development is listed as `E14 5AB`.

Previously, the buyer saw **No homes found** and a prompt to reset filters. With this change, the buyer can open the right development straight away. The budget and shortlist filters stay on. A broker can select the same development for a collection or brochure without retyping the postcode.

## Buyer shortlist

| [Before](buyer-before.png) | [After](buyer-after.png) |
| --- | --- |
| ![No results for E145AB](buyer-before.png) | ![Thameside Collection matches with both filters active](buyer-after.png) |

## Broker collection editor

| [Before](broker-before.png) | [After](broker-after.png) |
| --- | --- |
| ![No developments match the search](broker-before.png) | ![The broker can select Thameside Collection](broker-after.png) |

## Results

We searched for each of the 72 developments in the bundled sample by its own postcode. The sample has 69 distinct postcodes.

| Postcode format | Before | After |
| --- | ---: | ---: |
| As displayed | 72 | 72 |
| No space | 0 | 72 |
| Repeated spaces | 0 | 72 |
| Non-breaking space | 0 | 72 |

All four formats returned the expected sets with no extra records. For partial postcodes, `E14` still means the district. To find `E1 4AA`, type `E1 4` or the full `E14AA`. Development names and areas still support text fragments.

We used isolated sample data in desktop Chromium at 1440 × 900 and touch emulation at 390 × 844. No physical phone was tested.

**Hypothesis**

Fewer buyers may give up or clear their filters unnecessarily. The tests measured search results only.
