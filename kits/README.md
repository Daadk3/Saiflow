# Agent kits

These folders are the prompt kits for `/agents`. The folders themselves are not a store listing.

Each folder has `kit.md` and `kit.docx` with the same text: Arabic instructions, a blank business sheet, a short setup guide, then the same three parts in English. A person pastes them into the AI tool they use (for example ChatGPT, Claude, or Gemini). Nothing here runs on SaiFlow.

## Sold as eight products in Sahab Store

The eight kits are sold as eight separate products in the founder's own shop, Sahab Store (shop slug `sahab-store`). The price is whatever is entered on each product record; the code states no price. Each product's slug comes from the English part of its name, and the code looks for exactly these:

| Agent | Product name (English part) | Product slug |
| --- | --- | --- |
| `customer-service` | Agent Kit Customer Service | `agent-kit-customer-service` |
| `content-writer` | Agent Kit Content Writer | `agent-kit-content-writer` |
| `sales` | Agent Kit Sales | `agent-kit-sales` |
| `bookkeeping` | Agent Kit Bookkeeping | `agent-kit-bookkeeping` |
| `social-media` | Agent Kit Social Media | `agent-kit-social-media` |
| `appointments` | Agent Kit Appointments | `agent-kit-appointments` |
| `research` | Agent Kit Research | `agent-kit-research` |
| `personal-assistant` | Agent Kit Personal Assistant | `agent-kit-personal-assistant` |

The full product name is `<English part> | حزمة <Arabic name>`. The Arabic letters drop out when the slug is made, so only the English part decides the slug. The slug is set when the product is created and does not change afterwards, so a typo in the English part means a product the code never sees. The map lives in `lib/agents/kit-products.ts`, and `tests/agent-kit-products.test.ts` checks it against these titles.

## When a kit shows as available

`/agents` and `/agents/<id>` read the database when they render (refreshed at most a minute later). A kit shows "متاح الآن · Available now" and a link to its product page only when its product is sellable: in the shop whose id is `KIT_LAUNCH_SHOP_ID` and whose slug is `sahab-store`, active, approved, the shop active, sales turned on for the shop, and its file passed the safety check. If any of that is missing, or `KIT_LAUNCH_SHOP_ID` is not set, or the database cannot be read, the kit stays "Planned" (or "First") with the "Notify me" form, as before.

## The launch email

When one of these products is approved for the first time, the people on that agent's own "Notify me" list get one email each, linking to that product's public page. Nobody on another agent's list is emailed. It is sent only when all of these hold:

- the product has one of the eight slugs and sits in the shop with slug `sahab-store` and id `KIT_LAUNCH_SHOP_ID` (unset or blank: nothing is sent);
- sales are on for that shop;
- the shop is active, and the product is approved, active, and its file passed the safety check;
- this is the product's first approval (an earlier approval in its history means nothing is sent);
- the site is running in production (elsewhere it only logs what it would send).

Turn sales on before approving a kit. The email is tied to the first approval: if sales are off at that moment, the email is skipped, and approving the product again later will not send it.

The email attaches no file from this folder and states no price, discount, or date. This code does not create the products and does not send mail by itself.
