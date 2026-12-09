# Machines Malaysia Shopify Product Scraper

A Node.js scraper for publicly accessible product data on `machines.com.my`.

## What it collects

- Product title, handle, product URL and product JSON URL
- Vendor, product type, tags and description
- Price fields, availability and variants
- Variant SKU, barcode, options and availability
- Product images and timestamps

## Product JSON reference (schema v1.1)

A concrete reference endpoint is:

`https://www.machines.com.my/products/iphone-18-pro-mjrr4x-a.js`

The scraper requests the same endpoint pattern for every discovered handle:

`GET https://www.machines.com.my/products/{handle}.js`

Each saved product file contains normalized fields for catalog use (identity, title, handle, URLs, vendor, product type, tags, description, timestamps, availability, prices, options, variants, images, and selling-plan fields). Variant records retain identifiers, title, SKU, barcode, price, compare-at price, option values, availability, weight, and shipping/tax flags when supplied by the endpoint.

For lossless compatibility, schema v1.1 also stores the complete original Ajax response in the `shopify` object. This means fields added or returned by the storefront are retained even when they are not yet mapped to top-level normalized fields. The top-level `currency` is the configured store currency hint; it is not proof that every returned price was converted to that currency.

## Data source and limitations

The scraper discovers product handles from the public Shopify sitemap and retrieves each product through the Shopify Ajax Product endpoint:

`GET /products/{product-handle}.js`

This endpoint returns a product JSON object. Monetary values may depend on the visitor's presentment currency. The project defaults to MYR; verify market/currency behavior before using values for financial reporting.

If the sitemap cannot provide handles, the scraper tries `/products.json?limit=250&page=N` as a fallback. This is an observed storefront convention, not a guaranteed Shopify API contract. It may be disabled, limited, or behave differently. The scraper does not bypass authentication, CAPTCHAs, access controls, or rate limits.

Use only public product information and follow the store's terms and reasonable request pacing.

## Setup

Requires Node.js 20+.

```bash
npm install
npm run scrape
```

Edit `config/store.json` to change request pacing, locale, or maximum product count.

## Output

```text
data/
├── categories/
├── products/
│   └── all.json
└── scrape-report.json
```

Individual product JSON files are written under the category inferred from product type, tags, title and handle. Update `config/categories.json` to tune category mapping.

## GitHub Actions

- Run manually from **Actions → Scrape Machines Malaysia catalog → Run workflow**.
- Scheduled daily at 02:23 UTC (10:23 Malaysia time).
- The workflow commits changed files in `data/`.

The workflow needs repository `contents: write` permission. Confirm **Settings → Actions → General → Workflow permissions → Read and write permissions** if pushes are denied.

## Important

This is a public storefront data collector, not an authenticated Shopify Admin API integration. It cannot access private inventory quantities, customer data, orders, unpublished products, or merchant-only fields.
