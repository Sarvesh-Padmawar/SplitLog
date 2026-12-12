import {
  CarFront,
  CircleHelp,
  Clapperboard,
  House,
  ShoppingBag,
  Utensils,
} from "lucide-react";

export const CATEGORY_CONFIG = {
  food: { label: "Food", color: "#56B4E9", icon: Utensils },
  travel: { label: "Travel", color: "#E69F00", icon: CarFront },
  rent: { label: "Rent", color: "#009E73", icon: House },
  shopping: { label: "Shopping", color: "#CC79A7", icon: ShoppingBag },
  entertainment: { label: "Entertainment", color: "#D55E00", icon: Clapperboard },
  other: { label: "Other", color: "#0072B2", icon: CircleHelp },
};

export const getCategoryConfig = (category) =>
  CATEGORY_CONFIG[String(category ?? "").toLowerCase()] ?? CATEGORY_CONFIG.other;

export const PERIOD_OPTIONS = [
  { value: "thisMonth", label: "This month" },
  { value: "lastMonth", label: "Last month" },
  { value: "last3Months", label: "Last 3 months" },
  { value: "thisYear", label: "This year" },
  { value: "custom", label: "Custom range" },
];

export const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
