# Keep bedroom prices when switching reviews

A development consultant enters new one- and two-bedroom prices for Wren Wharf, checks Harbour Point and returns to Wren Wharf. Both developments are synthetic examples.

| Wren Wharf after reopening the editor | One bedroom | Two bedrooms |
| --- | ---: | ---: |
| Current behaviour restores the saved prices | £550,000 | £735,000 |
| Candidate restores the consultant’s draft | £615,000 | £825,000 |

Both prices are ready when the consultant resumes the draft. A row with pending changes shows **Unsaved bedroom changes** and **Resume bedroom changes**. **Save bedroom changes** publishes that row’s edits. **Cancel** discards that row’s draft.

## Before

![Reopened Wren Wharf editor shows the old prices, £550,000 and £735,000](before.png)

## After

![Reopened Wren Wharf editor restores both draft prices, £615,000 and £825,000](after.png)

## Verification

- Replayed the same sequence in Chromium at 390 × 844 with touch emulation and at 1440 × 900. The test observed two lost inputs before and zero after, with zero saves on switching.
- Checked that adding, removing or clearing a bedroom price survives a switch, and that reverting edits clears the draft indicator. Independent tests exercised Save, Cancel and a conflicting price update. The draft stayed visible when a save was rejected.
- The production build, 194 repository tests and five browser journeys passed with isolated data. Buyer collection ordering, broker enquiry links and both routes from a collection to the brochure editor passed separate checks.

Drafts are kept while **Development reviews** is open. Leaving or reloading the screen clears them. The existing **Refresh list** action closes the active editor and keeps drafts on other rows.
