# Removing a favourite with the keyboard

A buyer shortlisted two featured homes priced up to £700,000. With **Your favourites** open, they pressed Enter on **Remove Thameside Collection from favourites**. Each screenshot shows where keyboard focus landed before the buyer pressed another key.

| Viewport | Before | After |
| --- | --- | --- |
| Desktop, 1440 × 900 | ![Peninsula remains in the dialog after Thameside is removed](desktop-before.png) | ![The remove button beside Peninsula has a keyboard focus outline](desktop-after.png) |
| Emulated phone, 390 × 844 | ![The remaining home has no focused control after removal](phone-before.png) | ![The remaining home's remove button has a keyboard focus outline](phone-after.png) |

Previously, removing either home placed focus on the page body. In the updated dialog, removing Thameside focused **Remove Peninsula Collection from favourites**. Removing Peninsula then focused **Explore the map** in the empty shortlist. Tab wrapped to **Close favourites**, and Escape returned focus to **Favourites, 0 saved** in the header.

The December 30 comparison used local Chromium, six synthetic developments and the same filtered broker collection on both viewports. After closing the dialog, the buyer returned to the original two listings, budget, featured filter and sort order. Both runs finished without a page error or horizontal overflow.
