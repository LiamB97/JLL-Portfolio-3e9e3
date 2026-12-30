# Keep the first two developments when adding a third

A broker has arranged Saturday viewings at Thameside and Parkside. They add Peninsula to the buyer’s collection and matching brochure, then save and reopen both.

**On a slow connection, only Peninsula survived.** The workspace loaded the saved records before the list of developments. Both editors compared the saved picks with an empty list. Saving then overwrote the original selection and dropped a brochure note.

| After saving and reopening | Before | With this change |
| --- | --- | --- |
| Collection | 1 of 3 | 3 of 3 |
| Brochure | 1 of 3 | 3 of 3 |
| Original brochure note | Lost | Kept |

## Before the fix

![The reopened collection has only Peninsula selected](collection-before.png)

## With the fix

![Thameside, Parkside and Peninsula are all still selected after reopening](collection-after.png)

Compare the same step in the brochure editor [before](brochure-before.png) and [after](brochure-after.png).

## When a development is unavailable

Brokers can still see saved work while listings load. **Edit & share** and **Open brochure** wait for the list. If the request fails, **Retry** fetches it again without saving anything.

If the list loads with a development missing, the editor now warns the broker and asks for confirmation before dropping it. Cancelling keeps the saved record and its PDF. Confirming the change clears an outdated PDF unless the broker generates a replacement.

[See the original screen](unavailable-before.png) and [the new warning](unavailable-after.png).

## How we checked

1. In a local sample workspace, delay the development list during sign-in. Try opening the saved collection and brochure as soon as their rows appear.
2. Release the list. Open each editor as soon as it becomes available, add Peninsula, save and reload. Compare the selected homes, order, link and brochure note.
3. Repeat with one saved development absent. Cancel each prompt for saving, replacing a password and generating a PDF. All four cancellations produced zero writes. Confirm the removal separately and check that the previous PDF is no longer offered.

All four slow-load cases retained the three homes, up from zero successful cases across two editors and two screen sizes. The production build, 194 repository tests and 11 local browser journeys passed. An independent review also tested failed saves, retries, changing accounts and ordinary deselection. PDF generation used a local sample map style.

The screenshots use synthetic data at 390 × 844. Tests ran in Chromium with phone touch emulation and on desktop at 1440 × 900. No physical phone or live customer account was used.

**Trade-off** · A slow first load can delay editing. The protection applies to future saves and cannot recover previously overwritten selections.

**Hypothesis** · This should reduce the time brokers spend rebuilding shortlists. We have no production measurements of how often the issue occurs.
