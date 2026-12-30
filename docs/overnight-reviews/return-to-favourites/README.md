# Compare saved homes without reopening Favourites

A buyer saves two homes from a broker’s collection. They open The Parkside Collection from **Favourites**, check the price and close it to compare Thameside Collection.

Previously, closing the first home sent the buyer back to the full results. They had to find the heart icon and reopen Favourites. Now the shortlist returns with focus on the home they just viewed. The footer also says **Back to favourites** when that’s where the buyer started.

| After viewing the first home | Before | After |
| --- | --- | --- |
| Taps to close it and open the second saved home | 3 | 2 |
| Successful returns in six scripted checks | 0 | 6 |

## Before · back in the results

![After closing Parkside the buyer sees listings and has to reopen the heart icon](before.png)

## After · ready to compare

![After closing Parkside both saved homes are visible with Thameside directly below Parkside](after.png)

## What we checked

The six checks covered the close button, Escape and the footer at 390 × 844 and 1440 × 900 in Chromium. The phone used touch emulation. The images show the same step with sample homes and local links. No physical phone was tested.

An independent replay also checked the standard portfolio with active filters, keyboard navigation, broker links and removing saved homes. Removing the current home moves focus to the first remaining one or the empty shortlist. Closing a home opened directly from results or a direct link still leaves Favourites closed.

The build, 194 repository tests and seven local browser journeys passed. All data was synthetic. No enquiries were sent.

**Trade-off** · Buyers who start in Favourites and want the full results now close the shortlist as a separate step.

**Hypothesis** · An easier return to the shortlist may encourage buyers to compare more saved homes. We have yet to measure that behaviour.
