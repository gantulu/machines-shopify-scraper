import fs from "node:fs/promises";
import path from "node:path";
import { XMLParser } from "fast-xml-parser";

const config = JSON.parse(await fs.readFile(new URL("../config/store.json", import.meta.url), "utf8"));
const categoryConfig = JSON.parse(await fs.readFile(new URL("../config/categories.json", import.meta.url), "utf8"));
const BASE = config.store_domain.replace(/\/+$/, "");
const OUT = path.resolve(config.output_dir || "data");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const parser = new XMLParser({ ignoreAttributes: false });
const headers = {
  "User-Agent": "Mozilla/5.0 (compatible; MachinesCatalogResearch/1.0)",
  "Accept": "application/json,application/xml,text/xml,*/*"
};

async function fetchText(url) {
  const response = await fetch(url, { headers, redirect: "follow" });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.text();
}
async function fetchJson(url) {
  const response = await fetch(url, { headers, redirect: "follow" });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.json();
}
function asArray(value) { return value == null ? [] : Array.isArray(value) ? value : [value]; }
function safeName(value) {
  return String(value || "uncategorized").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "uncategorized";
}
function categoryFor(product) {
  // Do not classify from vendor: the store name itself can contain category keywords.
  const haystack = [product.product_type, ...(product.tags || []), product.handle, product.title]
    .filter(Boolean).join(" ").toLowerCase();
  for (const category of categoryConfig.categories) {
    if (category.collections.some(term => haystack.includes(term.replace(/-/g, " ")) || haystack.includes(term))) return category.name;
  }
  return product.product_type || "Other";
}
async function sitemapProductHandles() {
  const sitemap = parser.parse(await fetchText(`${BASE}/sitemap.xml`));
  const indexes = asArray(sitemap?.sitemapindex?.sitemap).map(x => x.loc).filter(Boolean);
  const urls = indexes.length ? indexes : [`${BASE}/sitemap_products_1.xml?from=0&to=9999999999999`];
  const handles = new Set();
  for (const url of urls) {
    try {
      const xml = parser.parse(await fetchText(url));
      const entries = asArray(xml?.urlset?.url);
      for (const entry of entries) {
        const loc = entry.loc || "";
        const match = loc.match(/\/products\/([^/?#]+)/);
        if (match) handles.add(match[1]);
      }
      await delay(config.request_delay_ms);
    } catch (error) {
      console.warn(`Sitemap skipped: ${url} (${error.message})`);
    }
  }
  return [...handles];
}
async function fallbackProductHandles() {
  // Observed storefront convention; not a guaranteed or documented catalog API.
  const handles = new Set();
  for (let page = 1; page <= 100; page++) {
    const url = `${BASE}/products.json?limit=250&page=${page}`;
    try {
      const payload = await fetchJson(url);
      const products = asArray(payload.products);
      if (!products.length) break;
      for (const product of products) if (product.handle) handles.add(product.handle);
      console.log(`Fallback catalog page ${page}: ${products.length} products`);
      await delay(config.request_delay_ms);
    } catch (error) {
      console.warn(`Catalog fallback stopped at page ${page}: ${error.message}`);
      break;
    }
  }
  return [...handles];
}
function normalize(product) {
  // Keep a normalized, stable schema while preserving the complete Ajax payload
  // so newly exposed Shopify fields are not silently discarded.
  return {
    schema_version: "1.1",
    source: "machines.com.my",
    id: product.id ?? null,
    title: product.title ?? null,
    handle: product.handle ?? null,
    url: `${BASE}/products/${product.handle}`,
    api_url: `${BASE}/products/${product.handle}.js`,
    vendor: product.vendor ?? null,
    product_type: product.type ?? product.product_type ?? null,
    tags: product.tags ?? [],
    description: product.description ?? product.body_html ?? null,
    published_at: product.published_at ?? null,
    created_at: product.created_at ?? null,
    updated_at: product.updated_at ?? null,
    available: product.available ?? null,
    price: product.price ?? null,
    price_min: product.price_min ?? null,
    price_max: product.price_max ?? null,
    price_varies: product.price_varies ?? null,
    compare_at_price: product.compare_at_price ?? null,
    compare_at_price_min: product.compare_at_price_min ?? null,
    compare_at_price_max: product.compare_at_price_max ?? null,
    compare_at_price_varies: product.compare_at_price_varies ?? null,
    currency: config.currency || null,
    options: product.options ?? [],
    variants: (product.variants ?? []).map(v => ({
      id: v.id ?? null,
      title: v.title ?? null,
      public_title: v.public_title ?? null,
      sku: v.sku ?? null,
      price: v.price ?? null,
      compare_at_price: v.compare_at_price ?? null,
      available: v.available ?? null,
      barcode: v.barcode ?? null,
      option1: v.option1 ?? null,
      option2: v.option2 ?? null,
      option3: v.option3 ?? null,
      weight: v.weight ?? null,
      weight_unit: v.weight_unit ?? null,
      grams: v.grams ?? null,
      taxable: v.taxable ?? null,
      requires_shipping: v.requires_shipping ?? null,
      featured_image: v.featured_image ?? null
    })),
    images: (product.images ?? []).map(image => typeof image === "string" ? image : image.src).filter(Boolean),
    featured_image: product.featured_image ?? null,
    requires_selling_plan: product.requires_selling_plan ?? null,
    selling_plan_groups: product.selling_plan_groups ?? [],
    // Exact source response from /products/{handle}.js for lossless downstream use.
    shopify: product,
    scraped_at: new Date().toISOString()
  };
}

await fs.mkdir(OUT, { recursive: true });
let handles = await sitemapProductHandles();
console.log(`Sitemap discovered ${handles.length} product handles.`);
if (!handles.length) {
  handles = await fallbackProductHandles();
  console.log(`Fallback discovered ${handles.length} product handles.`);
}
if (config.max_products > 0) handles = handles.slice(0, config.max_products);
if (!handles.length) throw new Error("No product handles discovered. Check store access and sitemap availability.");

const products = [];
const failures = [];
for (let i = 0; i < handles.length; i++) {
  const handle = handles[i];
  try {
    const localePrefix = config.locale ? `/${config.locale.replace(/^\/|\/$/g, "")}` : "";
    const product = await fetchJson(`${BASE}${localePrefix}/products/${encodeURIComponent(handle)}.js`);
    const normalized = normalize(product);
    products.push(normalized);
    const category = safeName(categoryFor(product));
    const productDir = path.join(OUT, "categories", category);
    await fs.mkdir(productDir, { recursive: true });
    await fs.writeFile(path.join(productDir, `${safeName(handle)}.json`), JSON.stringify(normalized, null, 2) + "\n");
    if (i % 20 === 0) console.log(`[${i + 1}/${handles.length}] ${product.title}`);
  } catch (error) {
    failures.push({ handle, error: error.message });
    console.warn(`Failed ${handle}: ${error.message}`);
  }
  await delay(config.request_delay_ms);
}
await fs.mkdir(path.join(OUT, "products"), { recursive: true });
await fs.writeFile(path.join(OUT, "products", "all.json"), JSON.stringify({
  schema_version: "1.0", source: BASE, scraped_at: new Date().toISOString(),
  total: products.length, products
}, null, 2) + "\n");
await fs.writeFile(path.join(OUT, "scrape-report.json"), JSON.stringify({
  source: BASE, finished_at: new Date().toISOString(),
  discovered: handles.length, scraped: products.length, failed: failures.length, failures
}, null, 2) + "\n");
console.log(`Done. Scraped ${products.length}/${handles.length}; failures: ${failures.length}.`);
if (!products.length) process.exitCode = 1;
