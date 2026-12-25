# Hamody — Combined Dashboard API Requirements

**Document for Hamody developer only**  
**hamody.com · 25 December 2026 · Read only**

Hamody orders and products for one combined dashboard that also shows Store1920. This document is only for Hamody.

| Item | Value |
|------|--------|
| Website | https://www.hamody.com |
| Seller dashboard | https://www.hamody.com/store |
| Login | https://www.hamody.com/store/login |

Please send Hamody production access so the combined dashboard can view Hamody orders and products. First version is view only.

---

## 1. Purpose

Build one dashboard that shows orders and products from Hamody and Store1920. Access needed now is read only: view, search, and filter Hamody orders and products.

## 2. What already works on Hamody

Checked on production on 25 December 2026.

| Item | Status |
|------|--------|
| Website live | Yes |
| Public products API | Yes — shop catalog only. `GET /api/products?limit=1` returns **200** |
| Seller orders / products API | Login required. `GET /api/store/product` without a seller token returns **401** |
| Warehouse orders API | Key required. Without key: **401** `Unauthorized` |
| ERP API | **404** — not live. `GET /api/erp/products?limit=1` returns the site 404 page |

Public products are not enough for dashboard products or orders.

## 3. What Hamody developer must send

### 3.1 Production keys

| Item | Required |
|------|----------|
| `WAREHOUSE_SCANNER_API_KEY` | Yes |
| `WAREHOUSE_STORE_ID` | Yes |
| Enabled on production | Yes |

```http
x-warehouse-key: <WAREHOUSE_SCANNER_API_KEY>
```

Warehouse order routes also accept a seller Firebase ID token:

```http
Authorization: Bearer <Firebase ID token>
```

If warehouse keys cannot be shared, send a new read-only dashboard API key, or a dedicated Hamody seller account. Do not send customer passwords.

`GET /api/store/product?manage=true` needs a seller Bearer token. A warehouse key alone does not open that route. Send a dedicated seller account with view access to products, or confirm another read-only product path.

### 3.2 Live endpoints that must work

| Method | Full URL | Use | Production now |
|--------|----------|-----|----------------|
| `GET` | `https://www.hamody.com/api/warehouse/orders?page=1&limit=50` | Order list | Live. **401** without key |
| `GET` | `https://www.hamody.com/api/warehouse/orders?q=SEARCH` | Search | Same route. `q` matches order number, name, phone, email, city, and tracking |
| `GET` | `https://www.hamody.com/api/warehouse/tracking/[orderId]` | Order detail | Live. `orderId` must be the Mongo `_id`. Key or seller token required |
| `GET` | `https://www.hamody.com/api/store/product?page=1&limit=50&manage=true` | Dashboard products | Live. Seller login required |
| `GET` | `https://www.hamody.com/api/store/product?productId=PRODUCT_ID` | Product detail | Live. Seller login required |

`GET /api/warehouse/tracking/[orderId]` accepts only the 24-character Mongo `_id`. To open an order by short order number or AWB, use:

```http
GET https://www.hamody.com/api/warehouse/tracking?q=ORDER_OR_AWB
x-warehouse-key: <WAREHOUSE_SCANNER_API_KEY>
```

Search on products uses `search`, not `q`:

```http
GET https://www.hamody.com/api/store/product?page=1&limit=50&manage=true&search=SEARCH
Authorization: Bearer <seller Firebase ID token>
```

### 3.3 ERP status on Hamody

```http
GET https://www.hamody.com/api/erp/products?limit=1
```

→ **404 Not Found** on production on 25 December 2026.

The ERP routes are documented in the Hamody project file `docs/ERP_INTEGRATION_API.md`, and they are not deployed on production. Please either deploy ERP on production and send `ERP_API_KEY`, or confirm warehouse + seller APIs only. ERP does not replace orders.

## 4. Required order fields

Order ID, order number, created date, status, payment method, paid flag, total, customer name, phone, email, city/address, tracking/AWB, and line items (name, SKU, quantity, price).

### Current warehouse payload

`GET /api/warehouse/orders` and `GET /api/warehouse/tracking/[orderId]` return these fields today:

| Required field | Warehouse field now | Present |
|----------------|---------------------|---------|
| Order ID | `orderId` | Yes |
| Order number | `shortOrderNumber` | Yes |
| Created date | `createdAt` | Yes |
| Status | `status` | Yes |
| Payment method | `paymentMethod` | Yes |
| Paid flag | — | **No.** Stored as `isPaid` / `paymentStatus` on the order. Not returned by the warehouse serializer |
| Total | `total`, `currency` | Yes |
| Customer name | `customer.name` | Yes |
| Phone | `customer.phone` | Yes |
| Email | `customer.email` | Yes |
| City / address | `shippingAddress` | Yes |
| Tracking / AWB | `trackingNumber`, `emxTrackingNumber`, `waslahTrackingNumber` | Yes for EMX / Waslah. Next Drop AWB is stored, and the warehouse payload does not expose it as `trackingNumber` |
| Line name | `items[].name` | Yes |
| Line SKU | `items[].sku` | Yes |
| Line quantity | `items[].quantity` | Yes |
| Line price | — | **No.** Line items return name, SKU, quantity, product id, image, and variant options |

Please either add `isPaid` / `paymentStatus` and line `price` to the warehouse payload, or confirm the seller orders API as the order source for the combined dashboard.

Seller orders live at `GET /api/store/orders` and require a seller login. That response returns the full order, including `isPaid`, `paymentStatus`, and `orderItems` with line prices.

## 5. Required product fields

Product ID, name, SKU, slug, price, compare-at price, stock quantity, in stock, published, image URL, brand, updated date.

### Current manage-list payload

`GET /api/store/product?page=1&limit=50&manage=true` returns dashboard products today.

| Required field | Hamody field now | Present on manage list |
|----------------|------------------|------------------------|
| Product ID | `_id` | Yes |
| Name | `name` | Yes |
| SKU | `sku` | Yes |
| Slug | `slug` | Yes |
| Price | `price` or `AED`. Variant products may show `minVariantPrice` because base price can be `0` | Yes |
| Compare-at price | `mrp` | Yes |
| Stock quantity | `stockQuantity` | Yes |
| In stock | `inStock` | Yes |
| Published | `published` | Yes |
| Image URL | `images[0]`, or `externalImages[0]` | Yes |
| Brand | `brand` | Yes |
| Updated date | — | **No** on the manage list. Product detail returns the full product, including `updatedAt` |

Product images can be private S3 URLs on `hamody-uploads`. Those URLs return **403** in a browser. The seller dashboard loads them through `/api/media`. Confirm whether the combined dashboard should receive a readable image URL.

## 6. Also send

- Pagination, search, and filters confirmation
- Sample JSON for 1 order list item, 1 order detail, and 1 dashboard product
- Server-to-server HTTPS access confirmation

### Pagination, search, and filters

| API | Pagination | Search | Filters available now |
|-----|------------|--------|------------------------|
| `/api/warehouse/orders` | `page`, `limit` (default 50, max 100). Response includes `page`, `limit`, `total`, `totalPages` | `q` | `status`, `fromDate`, `toDate`, `shipment`, `live` |
| `/api/store/product?manage=true` | `page`, `limit` (max 500). Response includes `pagination` | `search` | `inStock`, `category`, `brand` / `brands`, `skuStatus`, `minStock`, `priceAbove`, `sort` |
| `/api/warehouse/tracking?q=` | Single lookup | Order number, Mongo id, or AWB | Optional `live=true` |

Please confirm these work on production with the access you send.

### Sample JSON shapes

Samples below use placeholder values. Send one real sanitized order list item, one real sanitized order detail, and one real dashboard product. Remove customer phone, email, and street address from anything shared outside a private channel.

**Order list item / order detail** — same warehouse serializer today:

```json
{
  "orderId": "64f0aaaaaaaaaaaaaaaaaaaa",
  "shortOrderNumber": "612000",
  "status": "PROCESSING",
  "courier": "EMX",
  "trackingNumber": "10000000000000",
  "emxTrackingNumber": "10000000000000",
  "customer": {
    "name": "Sample Customer",
    "phone": "0500000000",
    "email": "customer@example.com"
  },
  "shippingAddress": {
    "city": "Dubai",
    "state": "Dubai",
    "country": "AE"
  },
  "paymentMethod": "COD",
  "total": 120,
  "currency": "AED",
  "items": [
    {
      "itemIndex": 0,
      "productId": "64f0bbbbbbbbbbbbbbbbbbbb",
      "name": "Sample product",
      "quantity": 1,
      "sku": "SKU-001",
      "image": "https://www.hamody.com/api/media/example.webp"
    }
  ],
  "createdAt": "2026-12-25T00:00:00.000Z",
  "updatedAt": "2026-12-25T00:00:00.000Z"
}
```

Paid flag and line price are missing from this payload. See section 4.

**Dashboard product** — manage list:

```json
{
  "_id": "64f0bbbbbbbbbbbbbbbbbbbb",
  "name": "Sample product",
  "slug": "sample-product",
  "sku": "SKU-001",
  "price": 120,
  "AED": 120,
  "mrp": 150,
  "stockQuantity": 8,
  "inStock": true,
  "published": true,
  "brand": "Sample Brand",
  "images": ["https://www.hamody.com/api/media/example.webp"],
  "createdAt": "2026-12-01T00:00:00.000Z"
}
```

`updatedAt` is available on product detail, not on this manage-list shape.

### Server-to-server HTTPS

The combined dashboard will call Hamody from a server, over HTTPS, against `https://www.hamody.com`. Please confirm production accepts those server requests with the key or seller token you send.

## 7. Access level

| Action | Needed now? |
|--------|-------------|
| View Hamody orders and products | Yes |
| Search and filter | Yes |
| Edit, pack, ship, delete | No |

Warehouse pack, status change, return collect, and product create / edit / delete are out of scope for this version.

## 8. What not to send

- Customer login passwords
- Full database dump, unless API access is refused
- Payment secret keys
- Write / admin keys

## 9. Hamody reply checklist

| Check | Yes / No | Notes |
|-------|----------|-------|
| Warehouse key sent | | |
| Warehouse store ID sent | | |
| `/api/warehouse/orders` works on production | | Production returns 401 without a key on 25 December 2026 |
| `/api/store/product?manage=true` can be used | | Needs seller Bearer token |
| ERP deployed on production | No | `GET /api/erp/products?limit=1` returns 404 |
| ERP key sent, if ERP is live | | ERP is not live |
| Sample order JSON sent | | |
| Sample product JSON sent | | |
| Read-only access confirmed | | |
| Paid flag and line price confirmed | | Missing from current warehouse order payload |
| Readable product image URL confirmed | | Private S3 image URLs return 403 |

**Hamody contact name:**  
**Date sent:**

## 10. Copy-paste message for Hamody developer

Hamody team: please send production read-only access for the combined dashboard.

Need:

- `WAREHOUSE_SCANNER_API_KEY`
- `WAREHOUSE_STORE_ID`
- Confirm `/api/warehouse/orders` and `/api/store/product?manage=true`
- Sample JSON for 1 order and 1 product
- ERP: `https://www.hamody.com/api/erp/products` currently returns 404. Please deploy it and send `ERP_API_KEY`, or confirm warehouse/seller APIs instead.

Also confirm:

- Paid flag and line price, because the current warehouse order payload does not return them
- A readable product image URL, because private S3 image URLs return 403
- Seller product access, because `manage=true` needs a seller login and the warehouse key alone is not enough

Access needed: view Hamody orders and products only.  
Please send keys privately.
