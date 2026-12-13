# From a buyer collection to a brochure

A broker has shortlisted three homes for a buyer and wants to turn the shortlist into a PDF. The broker already has six saved brochure drafts. On a phone, the next thing they need to see is the new brochure and the three homes it contains.

| Before | Proposed |
| --- | --- |
| The screen lands at the top of the brochure workspace. The populated editor starts 1,988 CSS pixels below the top of the viewport. | The screen opens at the editor, 16 CSS pixels from the top. Keyboard focus lands on the heading, and all three picks and the collection title carry over. |
| ![The brochure workspace opens above the saved drafts, with the editor out of view](before.png) | ![The populated editor opens with the collection name and its three selected homes visible](after.png) |

## Why it helps

The broker can verify the shortlist and start personalising the brochure immediately. The example removes the need to scroll past the saved drafts to see whether the new brochure opened.

## Verification

Both **Create brochure** in Buyer collections and **Use collection** in PDF brochures open the populated editor. The browser replay used the same 390 × 664 viewport, sample data and delayed draft response before and after. The buyer map-to-list and development enquiry checks also passed. The production build and all 194 existing tests passed on the candidate. Mobile screenshots were captured in Chromium using phone emulation.
