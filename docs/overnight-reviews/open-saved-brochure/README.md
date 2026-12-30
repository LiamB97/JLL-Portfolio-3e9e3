# Opening a saved brochure after searching another collection

A broker searches for Battersea while editing a buyer collection, then opens the saved **East London tour**. The draft contains two East London homes. Previously the search still said “Battersea” and the editor showed one unchecked result. The broker had to clear the search to see the saved picks.

## Desktop editor

Both screenshots show the editor heading at the top of a 1440 × 900 viewport. The saved brochure now opens with the search empty, both of its homes checked and its own collection selected in the picker.

| Before | After |
| --- | --- |
| ![East London draft with the Battersea search and one unchecked result](desktop-before.png) | ![East London draft with a clear search and the two saved homes checked](desktop-after.png) |

## Phone immediately after opening

Both screenshots show the first view after tapping **Open brochure** in Chrome phone emulation at 390 × 844. The editor heading previously sat 1,946 CSS pixels below the top of this viewport. It now receives focus 16 pixels from the top.

| Before | After |
| --- | --- |
| ![Saved brochure list still in view after tapping Open brochure](phone-before.png) | ![The editor opens with the East London collection name and development choices](phone-after.png) |

## Verification

Three switches on each device covered East London, the reverse switch to Battersea and a standalone draft. All six previously retained the old search and picker and showed zero checked homes. All six now show the correct two checked homes and preserve their saved order and note. Linked drafts identify their collection. The standalone draft clears the picker and the source line. Opening the brochures sent zero write requests to the brochure or collection endpoints.

The local test used six synthetic developments, two collections and eight saved drafts. Both direct **Use collection** controls also opened the correct homes and focused the heading.
