/**
 * Request header middleware sets for pages that render without the site's
 * header, footer, banner and analytics (app/layout.tsx). Only /a/* (the
 * hosted agent chat, which may be embedded in another site) uses it.
 */
export const BARE_PAGE_HEADER = "x-saiflow-bare";
