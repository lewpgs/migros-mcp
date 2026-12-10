import {
  searchProducts as apiSearchProducts,
  getProductDetails as apiGetProductDetails,
  getStock as apiGetStock,
  getCategories as apiGetCategories,
  searchStores as apiSearchStores,
  getPromotions as apiGetPromotions,
  searchRecipes as apiSearchRecipes,
  getRecipeDetails as apiGetRecipeDetails,
  getRecipe as apiGetRecipe,
  getOnlineProductCards as apiGetOnlineProductCards,
  isMigrosIdList,
} from "./migros.js";
import { uidsNeedingOnlinePrice } from "./online.js";
import { imageUrl, productIdsFromRecipe, recipeLanguage } from "./recipes.js";

/**
 * Size for product images on image.migros.ch: a 480×360 JPEG of about 10 KB.
 * The width-only size Migusto uses for recipes answers 404 there.
 */
const PRODUCT_IMAGE_STACK = "mo-boxed/v-w-480-h-360";

/**
 * Only image.migros.ch knows that size. Online-only products (e.g. "Partner")
 * keep their pictures on another image service, which answers 400 for it.
 */
const PRODUCT_IMAGE_HOST = "https://image.migros.ch/";

export async function searchProducts(
  query: string,
  language: string
): Promise<string> {
  const result = await apiSearchProducts(query, language);

  if (result.productIds.length === 0) {
    return JSON.stringify({
      message: `No products found for "${query}"`,
      numberOfProducts: 0,
      productIds: [],
    });
  }

  const hint =
    "Use get_product_details with these product IDs to get full product info including nutrition, price, and ingredients.";
  if (!result.onlineOnlyProductIds?.length) {
    return JSON.stringify(
      {
        numberOfProducts: result.numberOfProducts,
        productIds: result.productIds,
        hint,
      },
      null,
      2
    );
  }

  return JSON.stringify(
    {
      numberOfProducts: result.numberOfProducts,
      productIds: result.productIds,
      onlineOnlyProductIds: result.onlineOnlyProductIds,
      hint:
        hint +
        " onlineOnlyProductIds (also in productIds) were found only by the Migros Online shop search, " +
        "for example 'Partner' products. They can be delivered and added to the basket, but stores don't sell them, so get_stock won't find them.",
    },
    null,
    2
  );
}

function formatNutrition(product: Record<string, unknown>): string | null {
  const productInfo = product.productInformation as Record<string, unknown> | undefined;
  const nutrients = (productInfo?.nutrientsInformation ?? product.nutrientsInformation) as
    | { nutrientsTable?: { headers?: unknown[]; rows?: unknown[] } }
    | undefined;

  if (!nutrients?.nutrientsTable?.rows) return null;

  const table = nutrients.nutrientsTable;
  const headers = (table.headers as Array<{ label?: string; unit?: string }>) ?? [];
  const rows = (table.rows as Array<{ label?: string; values?: string[] }>) ?? [];

  if (rows.length === 0) return null;

  // Headers can be strings or objects with label/unit
  const headerLabels = headers.map((h) => {
    if (typeof h === "string") return h;
    return `${h.label ?? ""}${h.unit ? ` (${h.unit})` : ""}`;
  });

  const lines: string[] = [];
  lines.push(`| Nutrient | ${headerLabels.join(" | ")} |`);
  lines.push(`| --- | ${headerLabels.map(() => "---").join(" | ")} |`);

  for (const row of rows) {
    const values = (row.values ?? []).join(" | ");
    lines.push(`| ${row.label ?? ""} | ${values} |`);
  }

  return lines.join("\n");
}

function formatProduct(product: Record<string, unknown>): Record<string, unknown> {
  const p = product as Record<string, unknown>;
  const productInfo = p.productInformation as Record<string, unknown> | undefined;
  const mainInfo = productInfo?.mainInformation as Record<string, unknown> | undefined;

  // Brand can be top-level or nested in mainInformation
  const brandInfo = mainInfo?.brand as Record<string, unknown> | undefined;
  const brand = p.brand ?? brandInfo?.name;

  const formatted: Record<string, unknown> = {
    uid: p.uid,
    migrosId: p.migrosId,
    name: p.name ?? p.title,
    brand: brand,
    versioning: p.versioning,
    description: p.description,
  };

  const image = imageUrl((p.images as unknown[] | undefined)?.[0] ?? p.imageTransparent, PRODUCT_IMAGE_STACK);
  if (image?.startsWith(PRODUCT_IMAGE_HOST)) formatted.image = image;

  // Price info (under offer.price)
  const offer = p.offer as Record<string, unknown> | undefined;
  const offerPrice = offer?.price as Record<string, unknown> | undefined;
  // Some products come without a price (e.g. out of season): leave it out
  // rather than showing "CHF undefined".
  if (offerPrice && offerPrice.advertisedDisplayValue != null) {
    formatted.price = `CHF ${offerPrice.advertisedDisplayValue}`;
    const unitPrice = offerPrice.unitPrice as Record<string, unknown> | undefined;
    if (unitPrice && unitPrice.value != null) {
      formatted.unitPrice = `CHF ${unitPrice.value}/${unitPrice.unit}`;
    }
  }
  // Promotional price
  const promoPrice = offer?.promotionPrice as Record<string, unknown> | undefined;
  if (promoPrice?.advertisedDisplayValue) {
    formatted.promoPrice = `CHF ${promoPrice.advertisedDisplayValue}`;
  }
  if (offer?.quantity) {
    formatted.quantity = offer.quantity;
  }

  // Ratings
  const rating = mainInfo?.rating as Record<string, unknown> | undefined;
  const ratings = (rating ?? p.ratings) as Record<string, unknown> | undefined;
  if (ratings) {
    formatted.ratings = {
      average: ratings.nbStars ?? ratings.average,
      count: ratings.nbReviews ?? ratings.count,
    };
  }

  // Ingredients
  const ingredients = mainInfo?.ingredients ?? p.ingredients;
  if (ingredients) {
    // Strip HTML tags
    formatted.ingredients = (ingredients as string).replace(/<[^>]*>/g, "");
  }

  // Allergens
  const allergens = mainInfo?.allergens ?? mainInfo?.allergenIndication ?? p.allergenText;
  if (allergens) {
    formatted.allergens = allergens;
  }

  // Nutrition table (formatted as markdown)
  const nutritionTable = formatNutrition(product);
  if (nutritionTable) {
    formatted.nutrition = nutritionTable;
  }

  // Categories
  const categories = p.categories as Array<Record<string, unknown>> | undefined;
  if (categories && categories.length > 0) {
    formatted.categories = categories.map((c) => c.name ?? c.code).filter(Boolean);
  }

  // GTINs
  if (p.gtins) {
    formatted.gtins = p.gtins;
  }

  // Availability
  const availability = p.productAvailability as Record<string, unknown> | undefined;
  if (availability) {
    formatted.isAvailable = availability.isAvailable;
  }

  return formatted;
}

/**
 * What an online shop product card adds for an online-only product: its
 * online price, the Partner badge, availability and the website link.
 */
function onlineOffer(card: Record<string, unknown>): Record<string, unknown> {
  const fromCard = formatProduct(card);
  const out: Record<string, unknown> = {};
  for (const key of ["price", "unitPrice", "promoPrice", "quantity"]) {
    if (fromCard[key] !== undefined) out[key] = fromCard[key];
  }

  const offer = card.offer as Record<string, unknown> | undefined;
  const badges = (offer?.badges as Array<Record<string, unknown>> | undefined) ?? [];
  if (badges.some((b) => b?.type === "PARTNER")) {
    out.partner = true;
  }

  if (typeof card.productAvailability === "string") {
    out.availability = card.productAvailability;
  }

  const moId = card.migrosOnlineId;
  if (typeof moId === "string" || typeof moId === "number") {
    out.migrosOnlineId = String(moId);
    if (/^\d+$/.test(String(moId))) {
      out.url = `https://www.migros.ch/de/product/mo/${moId}`;
    }
  }
  return out;
}

/**
 * Add the online shop's price and badges to a product the in-store details
 * returned without a price. In-store availability doesn't apply to it.
 */
export function withOnlineOffer(
  formatted: Record<string, unknown>,
  card: Record<string, unknown>
): Record<string, unknown> {
  const out = { ...formatted, ...onlineOffer(card) };
  if (out.availability !== undefined) delete out.isAvailable;
  return out;
}

/**
 * Shape a product card from the online shop like formatProduct does, for a
 * product the in-store details don't know at all. Cards carry no nutrition
 * or ingredients.
 */
export function formatOnlineCard(card: Record<string, unknown>): Record<string, unknown> {
  const formatted = withOnlineOffer(formatProduct(card), card);

  const breadcrumb = card.breadcrumb as Array<Record<string, unknown>> | undefined;
  if (!formatted.categories && breadcrumb?.length) {
    formatted.categories = breadcrumb.map((c) => c.name).filter(Boolean);
  }

  formatted.source = "Migros Online shop (no nutrition or ingredients for this product)";
  return formatted;
}

export async function getProductDetails(
  productIds: string[]
): Promise<string> {
  const products = ((await apiGetProductDetails(productIds)) ?? []) as Record<string, unknown>[];

  // Online-only products (e.g. "Partner") have no in-store price, or aren't
  // in the in-store details at all. Ask the online shop's product cards for
  // those. Products with an in-store price make no extra call.
  const needOnline = isMigrosIdList(productIds) ? [] : uidsNeedingOnlinePrice(productIds, products);
  const cards = (await apiGetOnlineProductCards(needOnline)) as Record<string, unknown>[];
  const cardByUid = new Map(cards.map((c) => [String(c.uid), c]));

  const formatted = products.map((p) => {
    const card = cardByUid.get(String(p.uid));
    if (!card) return formatProduct(p);
    cardByUid.delete(String(p.uid));
    return withOnlineOffer(formatProduct(p), card);
  });
  formatted.push(...[...cardByUid.values()].map(formatOnlineCard));

  if (formatted.length === 0) {
    return JSON.stringify({
      message: "No product details found for the given IDs",
      productIds,
    });
  }

  return JSON.stringify(formatted, null, 2);
}

export async function getStock(
  productId: string,
  storeId: string
): Promise<string> {
  const result = await apiGetStock(productId, storeId);

  if (result.stock === null) {
    return JSON.stringify({
      productId,
      storeId,
      inStock: false,
      message: "Product not available at this store or stock data unavailable.",
    });
  }

  return JSON.stringify({
    productId,
    storeId,
    inStock: result.stock > 0,
    stock: result.stock,
    note: "Stock is updated once a day and is approximate.",
  });
}

export async function getCategories(): Promise<string> {
  const categories = await apiGetCategories();
  return JSON.stringify(categories, null, 2);
}

export async function searchStores(query: string): Promise<string> {
  const stores = await apiSearchStores(query);

  if (!stores || stores.length === 0) {
    return JSON.stringify({
      message: `No stores found for "${query}"`,
    });
  }

  return JSON.stringify(stores, null, 2);
}

export async function getPromotions(query: string): Promise<string> {
  const items = await apiGetPromotions(query);
  return JSON.stringify(items, null, 2);
}

// ---------------------------------------------------------------------------
// Recipes (Migusto)
// ---------------------------------------------------------------------------

export async function searchRecipes(args: {
  query?: string;
  ingredients?: string[];
  language?: string;
  limit?: number;
  offset?: number;
}): Promise<string> {
  // Migusto only serves German, French, and Italian — no English content.
  const lang = recipeLanguage(args.language);

  const result = await apiSearchRecipes(
    { query: args.query, ingredients: args.ingredients, limit: args.limit ?? 20, offset: args.offset ?? 0 },
    lang
  );

  const list = result.recipes;
  return JSON.stringify(
    {
      count: list.length,
      total: result.total,
      language: lang,
      recipes: list,
      hint:
        list.length > 0
          ? "Use get_recipe_details with a slug for ingredients + instructions. Use get_recipe_products with the recipe id (NOT slug) to get Migros products (uids) you can add to the basket."
          : "No recipes matched. Try different search terms. Note: Migusto only serves de/fr/it content.",
    },
    null,
    2
  );
}

export async function getRecipeDetails(args: { slug: string; language?: string }): Promise<string> {
  const result = await apiGetRecipeDetails(args.slug, recipeLanguage(args.language));
  return JSON.stringify(result, null, 2);
}

/**
 * Product details for recipe product ids. Recipes name products by migrosId
 * (12 digits); the basket wants the uid, which the product details carry.
 * Returns [] instead of failing, so the ids still come back.
 */
async function recipeProductDetails(ids: string[]): Promise<Record<string, unknown>[]> {
  const migrosIds = ids.filter((id) => isMigrosIdList([id]));
  const uids = ids.filter((id) => !isMigrosIdList([id]));
  const lists = await Promise.all(
    [migrosIds, uids]
      .filter((group) => group.length > 0)
      .map((group) => apiGetProductDetails(group).catch(() => [] as unknown[]))
  );
  return lists.flat() as Record<string, unknown>[];
}

/** One recipe product, matched to its product details if there are any. */
export function recipeProduct(id: string, details: Record<string, unknown>[]): Record<string, unknown> {
  const match = details.find((d) => String(d.migrosId) === id || String(d.uid) === id);
  if (!match) return isMigrosIdList([id]) ? { migrosId: id } : { uid: id };
  const f = formatProduct(match);
  const out: Record<string, unknown> = {
    uid: f.uid !== undefined ? String(f.uid) : undefined,
    migrosId: f.migrosId !== undefined ? String(f.migrosId) : undefined,
    name: f.name,
    brand: f.brand,
    versioning: f.versioning,
    price: f.price,
    promoPrice: f.promoPrice,
    quantity: f.quantity,
    image: f.image,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

export async function getRecipeProducts(args: {
  recipeId: string;
  language?: string;
  limit?: number;
  offset?: number;
}): Promise<string> {
  const lang = recipeLanguage(args.language);
  const recipe = await apiGetRecipe(args.recipeId, lang);
  const all = productIdsFromRecipe(recipe);
  const offset = args.offset ?? 0;
  const page = all.slice(offset, offset + (args.limit ?? 50));

  const details = page.length > 0 ? await recipeProductDetails(page) : [];
  const products = page.map((id) => recipeProduct(id, details));
  const productIds = products.map((p) => p.uid).filter((uid): uid is string => typeof uid === "string");

  return JSON.stringify(
    {
      recipeId: String(recipe.id ?? args.recipeId),
      title: recipe.title,
      language: lang,
      count: products.length,
      total: all.length,
      products,
      productIds,
      hint:
        all.length > 0
          ? "productIds are uids for add_to_basket. These are the products Migusto suggests for the recipe; for other ingredients use search_products."
          : "Migusto suggests no products for this recipe. Use get_recipe_details for the ingredient list and search_products for each ingredient.",
    },
    null,
    2
  );
}
