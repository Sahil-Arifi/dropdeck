import { productType as classify } from "@/server/products.mjs";

export function productType(title: string, kind?: string): string {
  return classify(title, kind);
}
