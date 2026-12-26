# Open the map from a buyer shortlist

A buyer narrowed their broker’s collection to two homes under £700,000. After reading the guide they chose **Back to the map** to compare locations. The portfolio reopened the list. They had to switch to Map a second time.

The fix opens the map in one action and keeps both matching homes, the price ceiling and the broker’s picks. We reproduced the same issue through both guide links, the main menu and empty Favourites. Across four entry points and two screen sizes, the map appeared in zero of eight baseline checks and all eight checks with the fix. The existing direct Map switch worked in both builds.

| Before on phone | After on phone |
|---|---|
| ![List visible after choosing Back to the map](phone-before.png) | ![Map visible with the same filters](phone-after.png) |

[Desktop before](desktop-before.png) · [Desktop after](desktop-after.png)

Screenshots use synthetic listings and offline map backgrounds. Tests ran in Chromium on a 1440 × 900 desktop viewport and a 390 × 844 emulated phone. Physical-device testing remains outstanding. We expect fewer buyers to abandon a location comparison after reading the guide. That impact would need live measurement.
