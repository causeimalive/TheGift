# Project rules

After completing updates, unless explicitly told not to, deploy the web build and install the mobile build on a phone.

When a request involves Flutter, always ask whether it is for phone, web, windows, or another platform before proceeding.

## Bible version licensing notes

- YouVersion Platform API gates content per license. As of 2026-11-16 the account owner reports all licenses accepted (PD/CC ~360, Wycliffe ~1037, Biblica ~69, Lockman ~5, SIL ~8, plus small ones — ~1,475 bibles, matching the `language_ranges[]=*` total_size of 1,484). Verified live: TPT (1849) and PEV (2530) now return passage content and were moved into `WORKING_VERSION_IDS`; TCENT (3427) remains in `EXCLUDED_VERSION_IDS` — it's in the catalog but `/passages/GEN.1` still 404s (no published content).
- The licensed English catalog (`language_ranges[]=en`) is exactly 20 bibles — that's the complete YouVersion English offering for this key; bigger names like ESV/CSB/NKJV are not licensed through the Platform API at all. Local fallbacks KJV (-1) and NLT (-2) are synthetic entries layered on top.
- `/bibles` requires the `language_ranges[]` bracket param (a bare `language_ranges` value returns 422 "Request validation failed") and paginates via `next_page_token` with `page_size` capped at 99.
- API.Bible entitlements for AMP, TPT, NASB, and EASY are no longer the current bottleneck for the English probe; AMP, NASB 1995/2020, and EASY are already working.
