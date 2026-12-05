const fs = require('fs');
let content = fs.readFileSync('server/index.js', 'utf8');

// Replace \r\n with \n for searching
const search = '  res.status(201).json({ product: productOut(row) });\n});\n';
const replaceWith = `  res.status(201).json({ product: productOut(row) });\n});\n\n  // Fetch buyer orders endpoint\n  app.get("/api/orders", requireAuth, requireCsrf, async (req, res) => {\n    // Only buyers can view their order history\n    if (req.company.role !== "buyer") {\n      return res.status(403).json({ error: "Buyer orders only" });\n    }\n    try {\n      const orders = await q.all(\n        "SELECT o.id, o.total, o.created_at, o.status\n         FROM orders o\n         WHERE o.buyer_id = $1\n         ORDER BY o.created_at DESC",\n        [req.company.id]\n      );\n      // Get items for each order\n      const ordersWithItems = await Promise.all(\n        orders.map(async (order) => {\n          const items = await q.all(\n            "SELECT oi.product_id, oi.qty, oi.unit_price, p.name, p.image,\n                     c.name AS seller_name\n             FROM order_items oi\n             JOIN products p ON p.id = oi.product_id\n             JOIN companies c ON c.id = oi.seller_id\n             WHERE oi.order_id = $1",\n            [order.id]\n          );\n          return {\n            ...order,\n            items: items.map((it) => ({\n              productId: it.product_id,\n              name: it.name,\n              qty: it.qty,\n              unitPrice: it.unit_price / 100,\n              unitPriceDisplay: "₹" + (it.unit_price / 100).toLocaleString("en-IN"),\n              sellerName: it.seller_name,\n              image: it.image || "/favicon.svg",\n            })),\n          };\n        })\n      );\n      res.json({ orders: ordersWithItems });\n    } catch (err) {\n      console.error("Fetch orders failed:", err.message);\n      res.status(500).json({ error: "Could not fetch orders" });\n    }\n  });\n`;

// Replace \r\n with \n for the search and replace
const contentNorm = content.replace(/\r\n/g, '\n');
if (contentNorm.includes(search)) {
  const newContent = contentNorm.replace(search, replaceWith);
  // Preserve original line endings
  const finalContent = newContent.replace(/\n/g, '\r\n');
  fs.writeFileSync('server/index.js', finalContent);
  console.log('Endpoint added successfully');
} else {
  console.log('Search string not found');
  // Debug: show what we have around line 1040
  const lines = contentNorm.split('\n');
  for (let i = 1038; i <= 1045; i++) {
    console.log(i + ':', JSON.stringify(lines[i-1]));
  }
}