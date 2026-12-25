# Store1920 — Combined Dashboard API Requirements

**Document for Store1920 developer only**  
**store1920.com · 25 December 2026 · Read only**

Store1920 orders and products for one combined dashboard that also shows Hamody. This document is only for Store1920.

| Item | Value |
|------|--------|
| Website | https://www.store1920.com |
| Seller dashboard | https://www.store1920.com/store |
| Login | https://www.store1920.com/store/login |

Please send Store1920 production access so the combined dashboard can view Store1920 orders and products. First version is view only.

---

## 1. Purpose

Build one dashboard that shows orders and products from Store1920 and Hamody. Access needed now is read only: view, search, filter, and compare Store1920 orders and products.

## 2. What already works on Store1920

Checked on production on 25 December 2026.

| Item | Status |
|------|--------|
| Website live | Yes |
| Public products API | Yes — shop catalog only. `GET /api/products?limit=1` returns **200** |
| Seller orders / products API | Login required. `GET /api/store/product` without a seller token returns **401** |
| Warehouse orders API | Key required. Without key: **401** `Unauthorized` |
| ERP API | Live. `GET /api/erp/products?limit=1` returns **401** without `x-erp-key` |

Public products are not enough for dashboard products or orders.

## 3. What Store1920 developer must send

### 3.1 Production keys

| Item | Required |
|------|----------|
| `WAREHOUSE_SCANNER_API_KEY` | Yes |
| `WAREHOUSE_STORE_ID` | Yes |
| `ERP_API_KEY` | Yes |
| Enabled on production | Yes |

Warehouse / orders header:

```http
x-warehouse-key: <WAREHOUSE_SCANNER_API_KEY>
```

ERP header:

```http
x-erp-key: <ERP_API_KEY>
```

Warehouse order routes also accept a seller Firebase ID token:

```http
Authorization: Bearer <Firebase ID token>
```

If warehouse keys cannot be shared, send a new read-only dashboard API key, or a dedicated Store1920 seller account. Do not send customer passwords.

`GET /api/store/product?manage=true` needs a seller Bearer token. A warehouse key or ERP key alone does not open that route. Send a dedicated seller account with view access to products, or confirm another read-only product path that returns price, stock, SKU, and published status.

### 3.2 Live endpoints that must work

| Method | Full URL | Use | Production now |
|--------|----------|-----|----------------|
| `GET` | `https://www.store1920.com/api/warehouse/orders?page=1&limit=50` | Order list | Live. **401** without key |
| `GET` | `https://www.store1920.com/api/warehouse/orders?q=SEARCH` | Search | Same route. `q` matches order number, name, phone, email, city, and tracking |
| `GET` | `https://www.store1920.com/api/warehouse/tracking/[orderId]` | Order detail | Live. `orderId` must be the Mongo `_id`. Key or seller token required |
| `GET` | `https://www.store1920.com/api/store/product?page=1&limit=50&manage=true` | Dashboard products | Live. Seller login required |
| `GET` | `https://www.store1920.com/api/store/product?productId=PRODUCT_ID` | Product detail | Live. Seller login required |
| `GET` | `https://www.store1920.com/api/erp/products?limit=100` | ERP catalog | Live. **401** without ERP key |
| `GET` | `https://www.store1920.com/api/erp/stock?limit=100` | ERP stock | Live. ERP key required |

`GET /api/warehouse/tracking/[orderId]` accepts only the 24-character Mongo `_id`. To open an order by short order number or AWB, use:

```http
GET https://www.store1920.com/api/warehouse/tracking?q=ORDER_OR_AWB
x-warehouse-key: <WAREHOUSE_SCANNER_API_KEY>
```

Search on products uses `search`, not `q`:

```http
GET https://www.store1920.com/api/store/product?page=1&limit=50&manage=true&search=SEARCH
Authorization: Bearer <seller Firebase ID token>
```

ERP product search:

```http
GET https://www.store1920.com/api/erp/products?q=SEARCH&limit=100
x-erp-key: <ERP_API_KEY>
```

### 3.3 ERP status on Store1920

```http
GET https://www.store1920.com/api/erp/products?limit=1
```

→ **401 Unauthorized** on production on 25 December 2026 without a key. The route is live.

ERP is useful for catalog and stock. **ERP does not replace orders.** ERP product rows currently return `sku`, `productName`, `category`, `active`, and `imageUrl`. They do **not** return price. Stock is a separate call: `GET /api/erp/stock`.

Please send production `ERP_API_KEY` and confirm both `/api/erp/products` and `/api/erp/stock`.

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

| Required field | Store1920 field now | Present on manage list |
|----------------|---------------------|------------------------|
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
| Brand | `brand` | **No** on the current manage-list field set. Product detail returns the full product, including `brand` |
| Updated date | — | **No** on the manage list. Product detail returns the full product, including `updatedAt` |

Public Store1920 product images on `store1920-images.s3.ap-south-1.amazonaws.com` loaded successfully on 25 December 2026. Please confirm dashboard product images are also readable by the combined dashboard.

ERP `/api/erp/products` is not enough for product compare, because it does not return price.

## 6. Also send

- Pagination, search, and filters confirmation
- Sample JSON for 1 order list item, 1 order detail, and 1 dashboard product
- Server-to-server HTTPS access confirmation
- Production `ERP_API_KEY`

### Pagination, search, and filters

| API | Pagination | Search | Filters available now |
|-----|------------|--------|------------------------|
| `/api/warehouse/orders` | `page`, `limit` (default 50, max 100). Response includes `page`, `limit`, `total`, `totalPages` | `q` | `status`, `fromDate`, `toDate`, `shipment`, `live` |
| `/api/store/product?manage=true` | `page`, `limit` (max 500). Response includes `pagination` | `search` | `inStock`, `category`, `brand` / `brands`, `skuStatus`, `minStock`, `priceAbove`, `sort` |
| `/api/warehouse/tracking?q=` | Single lookup | Order number, Mongo id, or AWB | Optional `live=true` |
| `/api/erp/products` | `limit` (default 100, max 500), `cursor` | `q`, exact `sku` | `active`, `updatedSince` |
| `/api/erp/stock` | `limit`, `cursor` | exact `sku` | `locationCode`, `below`, `updatedSince` |

Please confirm these work on production with the access you send.

### Sample JSON shapes

Samples below use placeholder values. Send one real sanitized order list item, one real sanitized order detail, and one real dashboard product. Remove customer phone, email, and street address from anything shared outside a private channel.

**Order list item / order detail** — same warehouse serializer today:

```json
{
  "orderId": "64f0aaaaaaaaaaaaaaaaaaaa",
  "shortOrderNumber": "192000",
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
      "image": "https://store1920-images.s3.ap-south-1.amazonaws.com/products/example.webp"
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
  "images": ["https://store1920-images.s3.ap-south-1.amazonaws.com/products/example.webp"],
  "createdAt": "2026-12-01T00:00:00.000Z"
}
```

`brand` and `updatedAt` are available on product detail, not on this manage-list shape.

### Server-to-server HTTPS

The combined dashboard will call Store1920 from a server, over HTTPS, against `https://www.store1920.com`. Please confirm production accepts those server requests with the key or seller token you send.

## 7. Access level

| Action | Needed now? |
|--------|-------------|
| View Store1920 orders and products | Yes |
| Search, filter, and compare | Yes |
| Edit, pack, ship, delete | No |

Warehouse pack, status change, return collect, and product create / edit / delete are out of scope for this version.

## 8. What not to send

- Customer login passwords
- Full database dump, unless API access is refused
- Payment secret keys
- Write / admin keys

## 9. Store1920 reply checklist

| Check | Yes / No | Notes |
|-------|----------|-------|
| Warehouse key sent | | |
| Warehouse store ID sent | | |
| ERP key sent | | |
| `/api/warehouse/orders` works on production | | Production returns 401 without a key on 25 December 2026 |
| `/api/store/product?manage=true` can be used | | Needs seller Bearer token |
| `/api/erp/products` works on production | | Production returns 401 without ERP key |
| `/api/erp/stock` works on production | | |
| Sample order JSON sent | | |
| Sample product JSON sent | | |
| Read-only access confirmed | | |
| Paid flag and line price confirmed | | Missing from current warehouse order payload |
| Brand and updated date confirmed | | Missing from current manage-list payload |

**Store1920 contact name:**  
**Date sent:**

## 10. Copy-paste message for Store1920 developer

Store1920 team: please send production read-only access for the combined dashboard.

Need:

- `WAREHOUSE_SCANNER_API_KEY`
- `WAREHOUSE_STORE_ID`
- `ERP_API_KEY`
- Confirm `/api/warehouse/orders`, `/api/store/product?manage=true`, `/api/erp/products`, and `/api/erp/stock`
- Sample JSON for 1 order and 1 product

Also confirm:

- Paid flag and line price, because the current warehouse order payload does not return them
- Brand and updated date, because the current manage-list payload does not return them
- Seller product access, because `manage=true` needs a seller login and the warehouse key or ERP key alone is not enough

Access needed: view Store1920 orders and products only.  
Please send keys privately.
