# UnderstandBtr diagram format (input to `save_architecture`)

```json
{
  "workspaceId": "my-shop",
  "nodes": [
    {
      "id": "storefront-ui",
      "label": "Storefront UI",
      "level": 1,
      "kind": "ui",
      "summary": "React app customers use to browse products and check out.",
      "anchors": [
        { "filePath": "web/src/App.tsx", "startLine": 1, "endLine": 60, "symbolName": "App", "note": "Root component and routes" }
      ]
    },
    {
      "id": "orders-api",
      "label": "Orders API",
      "level": 1,
      "kind": "api",
      "summary": "Express service exposing cart and order endpoints.",
      "anchors": [
        { "filePath": "api/src/server.ts", "startLine": 1, "endLine": 40, "note": "Server setup and route mounting" }
      ]
    },
    {
      "id": "checkout-page",
      "label": "Checkout page",
      "level": 2,
      "parentId": "storefront-ui",
      "kind": "ui",
      "summary": "Collects address and payment, then submits the order.",
      "anchors": [
        { "filePath": "web/src/pages/Checkout.tsx", "startLine": 12, "endLine": 140, "symbolName": "CheckoutPage", "note": "Form and submit handler" }
      ]
    },
    {
      "id": "cart-store",
      "label": "Cart store",
      "level": 2,
      "parentId": "storefront-ui",
      "kind": "shared",
      "summary": "Client-side cart state.",
      "anchors": [
        { "filePath": "web/src/state/cart.ts", "startLine": 1, "endLine": 55, "note": "Zustand store" }
      ]
    }
  ],
  "edges": [
    {
      "source": "storefront-ui",
      "target": "orders-api",
      "label": "POST /orders on checkout",
      "flowType": "request",
      "anchors": [
        { "filePath": "web/src/pages/Checkout.tsx", "startLine": 98, "endLine": 104, "note": "fetch('/api/orders')" }
      ]
    },
    {
      "source": "checkout-page",
      "target": "cart-store",
      "label": "reads and clears cart",
      "flowType": "data"
    }
  ]
}
```

## Rules `save_architecture` checks

| Field | Rule |
|---|---|
| `id` | Unique, kebab-case: lowercase letters, digits, single hyphens |
| `level` | `1` = subsystem, `2` = component |
| `parentId` | Required on level 2 and must be a level-1 id. Not allowed on level 1. |
| `kind` | `ui`, `api`, `service`, `data`, `infra`, `shared` |
| `flowType` | `request`, `data`, `event`, `import` |
| Edges | Level 1 ↔ level 1, or level 2 ↔ level 2 **with the same parent**. No self-loops. Ends must be existing ids. |
| Anchors | Workspace-relative paths of files that exist; 1-indexed lines. Ranges past the end of a file are clamped; missing files are dropped and reported. |
| Counts | 4–8 subsystems and 2–5 components each is typical. Other counts give a warning, not an error. |

You don't need to send `version`, `generatedAt`, `gitCommitSha` or `status`: the tool fills them in.
