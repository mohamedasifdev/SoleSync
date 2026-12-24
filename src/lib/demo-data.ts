/**
 * Demonstration data for the landing-page dashboard preview.
 * Not connected to any store. Every surface that renders it is labelled "Demo data".
 */

export type RangeKey = "7d" | "30d";

export type RevenuePoint = { label: string; value: number };

export const revenueByRange: Record<RangeKey, RevenuePoint[]> = {
  "7d": [
    { label: "Mon", value: 38400 },
    { label: "Tue", value: 42150 },
    { label: "Wed", value: 36900 },
    { label: "Thu", value: 47800 },
    { label: "Fri", value: 55200 },
    { label: "Sat", value: 71650 },
    { label: "Sun", value: 64300 },
  ],
  "30d": [
    { label: "Wk 1", value: 286400 },
    { label: "Wk 2", value: 301900 },
    { label: "Wk 3", value: 274300 },
    { label: "Wk 4", value: 338750 },
  ],
};

export type Kpi = { label: string; value: string; change: string; positive: boolean };

export const kpisByRange: Record<RangeKey, Kpi[]> = {
  "7d": [
    { label: "Revenue", value: "₹3.56L", change: "+12.4%", positive: true },
    { label: "Pairs sold", value: "214", change: "+8.1%", positive: true },
    { label: "Avg. bill", value: "₹1,665", change: "+3.9%", positive: true },
    { label: "Gross margin", value: "38.2%", change: "-0.6%", positive: false },
  ],
  "30d": [
    { label: "Revenue", value: "₹12.0L", change: "+9.7%", positive: true },
    { label: "Pairs sold", value: "742", change: "+6.3%", positive: true },
    { label: "Avg. bill", value: "₹1,618", change: "+2.2%", positive: true },
    { label: "Gross margin", value: "38.9%", change: "+0.4%", positive: true },
  ],
};

export type SizeStock = { size: string; units: number };

export type InventoryProduct = {
  id: string;
  name: string;
  category: string;
  sizes: SizeStock[];
};

/** Units at or below this level are flagged as low stock. */
export const LOW_STOCK_THRESHOLD = 4;

export const inventoryProducts: InventoryProduct[] = [
  {
    id: "velocity",
    name: "Velocity Boost 2.0",
    category: "Men's Running",
    sizes: [
      { size: "6", units: 9 },
      { size: "7", units: 14 },
      { size: "8", units: 6 },
      { size: "8.5", units: 2 },
      { size: "9", units: 3 },
      { size: "10", units: 11 },
      { size: "11", units: 7 },
    ],
  },
  {
    id: "aero",
    name: "Aero Stride",
    category: "Women's Running",
    sizes: [
      { size: "4", units: 8 },
      { size: "5", units: 4 },
      { size: "6", units: 12 },
      { size: "7", units: 10 },
      { size: "8", units: 1 },
    ],
  },
  {
    id: "trail",
    name: "Ridge Trail X",
    category: "Trail",
    sizes: [
      { size: "7", units: 5 },
      { size: "8", units: 7 },
      { size: "9", units: 6 },
      { size: "10", units: 3 },
      { size: "11", units: 8 },
    ],
  },
];

export type LowStockAlert = { product: string; size: string; units: number; branch: string };

export const lowStockAlerts: LowStockAlert[] = [
  { product: "Velocity Boost 2.0", size: "UK 8.5", units: 2, branch: "MG Road" },
  { product: "Aero Stride", size: "UK 8", units: 1, branch: "Indiranagar" },
  { product: "Ridge Trail X", size: "UK 10", units: 3, branch: "MG Road" },
];

export type TopProduct = { name: string; pairs: number; revenue: string };

export const topProducts: TopProduct[] = [
  { name: "Velocity Boost 2.0", pairs: 58, revenue: "₹86,942" },
  { name: "Aero Stride", pairs: 41, revenue: "₹57,359" },
  { name: "City Walk Loafer", pairs: 33, revenue: "₹39,567" },
  { name: "Ridge Trail X", pairs: 24, revenue: "₹43,176" },
];

export type RestockSuggestion = {
  product: string;
  size: string;
  quantity: number;
  reason: string;
};

export const restockSuggestions: RestockSuggestion[] = [
  {
    product: "Velocity Boost 2.0",
    size: "UK 8.5",
    quantity: 12,
    reason: "Sells 3.1 pairs/week; stock lasts under 5 days.",
  },
  {
    product: "Aero Stride",
    size: "UK 8",
    quantity: 8,
    reason: "Weekend demand spike expected from last 4 weeks.",
  },
];
