# Keep the commute visible after a visit to the guide

A buyer is comparing three homes their broker picked for under £800,000. They choose a 30-minute cycle to the British Museum, arriving by 08:15. Two homes match. They read **How it works**, go back and reopen **Find homes by commute**.

**Before**

The two homes still showed 18 and 26 minutes, but the form showed a blank destination, public transport and 45 minutes. The buyer had lost the option to clear just the commute.

**After**

The original journey and both results are visible. Tapping **Clear commute filter** brings back the third home. The price limit and broker’s picks stay in place.

| [Before on mobile](phone-before.png) | [After on mobile](phone-after.png) |
| --- | --- |
| ![Blank destination with no option to clear the applied journey](phone-before.png) | ![British Museum, cycling, 30 minutes, two results and the clear action](phone-after.png) |

[Desktop before](desktop-before.png) · [Desktop after](desktop-after.png)

## What we checked

- Both screenshots in each pair show the same step, using sample listings and simulated journey times.
- The five journey fields, results and clear action returned on desktop Chromium at 1440 × 900 and in touch emulation at 390 × 844. We did not test a physical phone.
- Returning to the portfolio made no additional route requests. The applied journey stays in memory. A full reload or leaving with an unfinished search still starts fresh.

## Hypothesis

Buyers who consult the guide will be less likely to miss a suitable home because of a hidden filter. The test measured behaviour in the interface only.
