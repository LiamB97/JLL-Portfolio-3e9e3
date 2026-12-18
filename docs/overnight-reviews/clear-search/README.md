# Search another area after clearing

A buyer comparing neighbourhoods searches for Battersea first, then clears the field to find homes in Canary Wharf. The change puts focus back in the search field so the buyer can type the next area immediately.

## Replay the journey

1. In List view, type `Battersea`.
2. Tab to **Clear search** and press Enter.
3. Type `Canary Wharf` without moving focus.

| Before | Candidate |
| --- | --- |
| Focus moves to the page. The typed query leaves the field blank and all six sample listings visible. The buyer has to refocus search. | Focus returns to the field. The next query appears as typed and shows the single matching sample, Thameside Collection. |
| ![Blank search field and six sample developments after typing the next query](before.png) | ![Focused Canary Wharf search field and its one matching sample development](after.png) |

## Verification

The same keyboard sequence was replayed in Chromium at 390 × 844 and 1440 × 900. Tapping **Clear search** also restored focus in phone emulation. A separate replay used Space to clear and confirmed the next search worked with an existing budget filter. The production build, 194 repository tests and four wider browser journeys passed. All screenshots use the same synthetic listings.
